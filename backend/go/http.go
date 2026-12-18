package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
)

// Domain failures unwind the current GORM transaction before the HTTP boundary.
type failure struct {
	status  int
	message string
}

func fail(status int, message string) { panic(failure{status, message}) }

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func require(ok bool, message string) {
	if !ok {
		fail(400, message)
	}
}

func conflict(ok bool, message string) {
	if !ok {
		fail(409, message)
	}
}

func apiError(c *gin.Context, v any) {
	id := uuid()
	f, ok := v.(failure)
	if !ok {
		f = failure{500, "服务内部错误"}
		var pg *pgconn.PgError
		if err, isErr := v.(error); isErr && errors.As(err, &pg) {
			switch pg.Code {
			case "23505":
				f = failure{409, "编码已存在"}
			case "23503":
				f = failure{409, "关联记录冲突"}
			case "40P01", "40001":
				f = failure{409, "并发修改冲突，请刷新"}
			}
		}
		if f.status == 500 {
			slog.Error("请求失败", "requestId", id, "type", fmt.Sprintf("%T", v), "path", c.FullPath())
			if pg != nil {
				slog.Error("PostgreSQL", "requestId", id, "code", pg.Code, "message", pg.Message)
			}
		}
	}
	code := strings.ToUpper(strings.ReplaceAll(http.StatusText(f.status), " ", "_"))
	if f.status == 413 {
		code = "PAYLOAD_TOO_LARGE"
	}
	c.AbortWithStatusJSON(f.status, M{"code": code, "message": f.message, "requestId": id})
}

type M = map[string]any

func str(v any) string { s, _ := v.(string); return s }

func num(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	}
	return 0
}

func obj(v any) M { m, _ := v.(M); return m }

func array(v any) []any {
	a, _ := v.([]any)
	if a == nil {
		return []any{}
	}
	return a
}

func objects(v any) []M {
	items := []M{}
	for _, x := range array(v) {
		items = append(items, obj(x))
	}
	return items
}

func texts(v any) []string {
	items := []string{}
	for _, x := range array(v) {
		items = append(items, str(x))
	}
	return items
}

func encode(v any) string { b, e := json.Marshal(v); check(e); return string(b) }

func pick(row M, keys ...string) M {
	m := M{}
	for _, k := range keys {
		m[k] = row[k]
	}
	return m
}

func iso(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

func parseDate(v any) time.Time {
	t, err := time.Parse(time.RFC3339Nano, str(v))
	require(err == nil, "时间无效")
	return t
}

func nextTime(row M) time.Time {
	n := time.Now().UTC().Truncate(time.Millisecond)
	prev := parseDate(row["updatedAt"])
	if !n.After(prev) {
		return prev.Add(time.Millisecond)
	}
	return n
}

// Return only the selected columns. PostgreSQL stores Prisma DateTime as UTC timestamp(3).
func rows(db *gorm.DB, query string, args ...any) []M {
	result, err := db.Raw("SELECT row_to_json(record) FROM ("+query+") record", args...).Rows()
	check(err)
	defer result.Close()
	out := []M{}
	for result.Next() {
		var data []byte
		check(result.Scan(&data))
		var m M
		check(json.Unmarshal(data, &m))
		for k, v := range m {
			if strings.HasSuffix(k, "At") || strings.HasSuffix(k, "Time") {
				if t, e := time.Parse("2006-01-02T15:04:05", str(v)); e == nil {
					m[k] = iso(t)
				}
			}
		}
		out = append(out, m)
	}
	check(result.Err())
	return out
}

func find(db *gorm.DB, q string, args ...any) M {
	a := rows(db, q, args...)
	if len(a) == 0 {
		return nil
	}
	return a[0]
}

func must(row M, msg string) M {
	if row == nil {
		fail(404, msg)
	}
	return row
}

func one(db *gorm.DB, q string, args ...any) M { return must(find(db, q, args...), "记录不存在") }

func exec(db *gorm.DB, q string, args ...any) int64 {
	r := db.Exec(q, args...)
	check(r.Error)
	return r.RowsAffected
}

func total(db *gorm.DB, q string, args ...any) int {
	var n int
	check(db.Raw("SELECT count(*) "+q, args...).Row().Scan(&n))
	return n
}

func transaction(db *gorm.DB, read bool, work func(*gorm.DB) any) any {
	var value any
	opts := &sql.TxOptions{}
	if read {
		opts.Isolation = sql.LevelRepeatableRead
		opts.ReadOnly = true
	}
	check(db.Transaction(func(tx *gorm.DB) error { value = work(tx); return nil }, opts))
	return value
}

type request struct {
	*gin.Context
	*app
	tx                   *gorm.DB
	user                 M
	uid, id, pendingFile string
}
type action func(*request) any

func (a *app) handle(r *gin.Engine, method, path, access string, fn action) {
	r.Handle(method, "/api/v1/"+path, func(c *gin.Context) {
		q := &request{Context: c, app: a, id: c.Param("id")}
		db := a.db.WithContext(c.Request.Context())
		defer func() {
			if q.pendingFile != "" {
				if err := os.Remove(q.pendingFile); err != nil {
					slog.Error("上传回滚失败", "error", err)
				}
			}
		}()
		value := transaction(db, method == "GET", func(tx *gorm.DB) any {
			q.tx = tx
			if access != "" {
				q.authenticate(access)
			}
			return fn(q)
		})
		q.pendingFile = ""
		if !c.Writer.Written() {
			status := 200
			if method == "POST" {
				status = 201
			}
			c.JSON(status, value)
		}
	})
}

func (q *request) query(allowed ...string) M {
	out := M{}
	for key, values := range q.Request.URL.Query() {
		require(slices.Contains(allowed, key) && len(values) == 1, "查询参数无效")
		out[key] = values[0]
	}
	return out
}

func number(v any, defaultValue, lo, hi int) int {
	if v == nil {
		return defaultValue
	}
	value := strings.TrimSpace(str(v))
	if value == "" {
		value = "0"
	}
	x, e := strconv.ParseFloat(value, 64)
	require(e == nil && math.Trunc(x) == x && x >= float64(lo) && x <= float64(hi), "参数超出范围")
	return int(x)
}

type page struct{ index, size, offset int }

func pagination(m M, size int) page {
	limit := maxInt
	if size != 20 {
		limit = 9007199254740991
	}
	i := number(m["page"], 1, 1, limit)
	n := number(m["pageSize"], size, 1, 100)
	require((i-1)*n <= 9007199254740991, "分页参数超出安全整数范围")
	return page{i, n, (i - 1) * n}
}

func (p page) result(items []M, count int) M {
	return M{"page": p.index, "pageSize": p.size, "items": items, "total": count}
}

func (p page) selectRows(db *gorm.DB, fields, from, order string, args ...any) M {
	n := total(db, from, args...)
	items := []M{}
	if p.offset < n {
		items = rows(db, "SELECT "+fields+" "+from+" ORDER BY "+order+" LIMIT ? OFFSET ?", append(args, p.size, p.offset)...)
	}
	return p.result(items, n)
}

var publicPath = regexp.MustCompile(`^/(assets/mock/[\w.-]+\.png|uploads/(catalog|comment|avatar/[a-f0-9-]+)/[a-f0-9-]+\.(png|jpeg|webp))$`)

func (a *app) static(c *gin.Context) {
	path := c.Request.URL.Path
	if !publicPath.MatchString(path) {
		fail(404, "图片不存在")
	}
	root := a.uploads
	name := strings.TrimPrefix(path, "/uploads/")
	days := 0
	switch {
	case strings.HasPrefix(path, "/assets/mock/"):
		root = a.mock
		name = filepath.Base(path)
		if v := c.Request.URL.Query()["v"]; len(v) == 1 && v[0] == a.version {
			days = 30
			if strings.HasPrefix(name, "avatar-") {
				days = 7
			}
		}
	case strings.HasPrefix(name, "avatar/"):
		days = 7
	case strings.HasPrefix(name, "catalog/"):
		days = 30
	}
	f, e := os.OpenInRoot(root, name)
	if os.IsNotExist(e) {
		fail(404, "图片不存在")
	}
	check(e)
	defer f.Close()
	info, e := f.Stat()
	check(e)
	if !info.Mode().IsRegular() {
		fail(404, "图片不存在")
	}
	cache := fmt.Sprintf("public, max-age=%d", days*86400)
	if days > 0 {
		cache += ", immutable"
	}
	c.Header("Cache-Control", cache)
	c.Header("ETag", fmt.Sprintf(`W/"%x-%x"`, info.Size(), info.ModTime().UnixNano()))
	http.ServeContent(c.Writer, c.Request, name, info.ModTime(), f)
}

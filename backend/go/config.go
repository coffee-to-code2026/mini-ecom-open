package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

const maxInt = 2147483647

var isolated = regexp.MustCompile(`^(catalog|shop)_[0-9a-f]{32}$`)
var digits = regexp.MustCompile(`^[0-9]+$`)

type config struct {
	dev                                                           bool
	host, tenant, secret, uploads, mock, schema, appID, appSecret string
	port, shipping, threshold                                     int
	pg                                                            *pgx.ConnConfig
}

func projectPath(s string) string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "../..", s)
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok {
		return v
	}
	return fallback
}

func loadConfig() (config, error) {
	mode := os.Getenv("NODE_ENV")
	c := config{
		dev:       mode == "development" || mode == "test",
		host:      env("HOST", "127.0.0.1"),
		tenant:    strings.TrimSpace(os.Getenv("TENANT_ID")),
		secret:    os.Getenv("JWT_SECRET"),
		uploads:   os.Getenv("UPLOAD_DIR"),
		mock:      env("MOCK_DIR", projectPath("miniprogram/assets/mock")),
		appID:     os.Getenv("WECHAT_APP_ID"),
		appSecret: os.Getenv("WECHAT_APP_SECRET"),
	}
	socket := projectPath(".local/project-resources/dev")
	if c.dev {
		if c.tenant == "" {
			c.tenant = "local"
		}
		if c.uploads == "" {
			c.uploads = filepath.Join(socket, "uploads")
		}
		c.secret = hex.EncodeToString(randomBytes(32))
	}
	if c.tenant == "" || len(strings.TrimSpace(c.secret)) < 32 || !filepath.IsAbs(c.uploads) || !filepath.IsAbs(c.mock) {
		return c, errors.New("请检查 TENANT_ID、JWT_SECRET、UPLOAD_DIR 和 MOCK_DIR")
	}
	for _, field := range []struct {
		name, fallback string
		min, max       int
		dest           *int
	}{{"PORT", "3102", 1, 65535, &c.port}, {"SHIPPING_FEE_CENTS", "1000", 0, maxInt, &c.shipping}, {"FREE_SHIPPING_THRESHOLD_CENTS", "9900", 0, maxInt, &c.threshold}} {
		s := env(field.name, field.fallback)
		n, err := strconv.Atoi(s)
		if err != nil || !digits.MatchString(s) || n < field.min || n > field.max {
			return c, fmt.Errorf("%s 范围应为 %d 至 %d", field.name, field.min, field.max)
		}
		*field.dest = n
	}
	invalid := errors.New("DATABASE_URL 或数据库 schema 无效")
	u, err := url.Parse(os.Getenv("DATABASE_URL"))
	if err != nil || u.Host == "" || (u.Scheme != "postgresql" && u.Scheme != "postgres") {
		return c, invalid
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return c, invalid
	}
	for k, v := range q {
		switch strings.ToLower(k) {
		case "options", "search_path":
			return c, invalid
		case "schema":
			if k != "schema" || len(v) != 1 {
				return c, invalid
			}
		}
	}
	c.schema = "public"
	if q.Has("schema") {
		c.schema = q.Get("schema")
		q.Del("schema")
	}
	if c.schema != "public" && !isolated.MatchString(c.schema) {
		return c, invalid
	}
	if c.dev {
		expected := "/mini_ecom_dev"
		if mode == "test" {
			expected = "/mini_ecom_test"
		}
		local := u.Host == "localhost:55432" && len(q) == 1 && len(q["host"]) == 1 && q.Get("host") == socket
		compose := u.Host == "db:5432" && len(q) == 0
		if (!local && !compose) || u.Path != expected || (mode == "test") != (c.schema != "public") {
			return c, invalid
		}
	}
	u.RawQuery = q.Encode()
	c.pg, err = pgx.ParseConfig(u.String())
	if err != nil {
		return c, invalid
	}
	c.pg.RuntimeParams["search_path"] = pgx.Identifier{c.schema}.Sanitize()
	c.pg.RuntimeParams["timezone"] = "UTC"
	c.pg.ConnectTimeout = 5 * time.Second
	return c, nil
}

func randomBytes(size int) []byte { b := make([]byte, size); rand.Read(b); return b }

func uuid() string {
	b := randomBytes(16)
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func connect(c config) (*gorm.DB, error) {
	pool := stdlib.OpenDB(*c.pg)
	pool.SetMaxOpenConns(16)
	pool.SetMaxIdleConns(4)
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: pool}), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		pool.Close()
		return nil, errors.New("PostgreSQL 连接失败")
	}
	tables := strings.Fields("category1 category2 goods_spu goods_sku goods_spec comments home_config store user_info address cart order order_item transfer_code manual_transfer payment trade_notification after_sale after_sale_item after_sale_event refund trade_image")
	var count int
	err = db.Raw(`SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_schema=? AND table_name IN ? AND table_type='BASE TABLE'`, c.schema, tables).Row().Scan(&count)
	if err != nil || count != len(tables) {
		pool.Close()
		return nil, errors.New("PostgreSQL schema 或迁移不完整")
	}
	return db, nil
}

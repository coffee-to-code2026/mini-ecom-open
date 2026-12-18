package main

import (
	"encoding/json"
	"io"
	"math"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"gorm.io/gorm"
)

// Use the embedded DTO field lists and nested types for both docs and validation.
var schemas = func() M {
	var doc M
	check(json.Unmarshal(spec, &doc))
	return obj(obj(doc["components"])["schemas"])
}()
var uuid4 = regexp.MustCompile(`(?i)^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)
var applicationID = regexp.MustCompile(`(?i)^([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$`)
var mobile = regexp.MustCompile(`^1[0-9]{10}$`)

func (q *request) body(name string) M {
	var m M
	d := json.NewDecoder(q.Request.Body)
	err := d.Decode(&m)
	if err == io.EOF {
		m = M{}
	} else {
		require(err == nil && d.Decode(new(any)) == io.EOF, "请求格式错误")
	}
	validate(name, m)
	return m
}

func validate(name string, m M) {
	schema := obj(schemas[name])
	require(m != nil && schema != nil, "请求对象无效")
	props := obj(schema["properties"])
	for _, k := range texts(schema["required"]) {
		require(m[k] != nil, "缺少 "+k)
	}
	for k, v := range m {
		field := obj(props[k])
		require(field != nil, "未知字段 "+k)
		if v == nil && (name == "Slide" || name == "CategoryBody") {
			continue
		}
		require(v != nil, k+" 无效")
		if values := array(field["enum"]); len(values) > 0 {
			require(slices.Contains(values, v), k+" 无效")
		}
		if ref := str(field["$ref"]); ref != "" {
			validate(strings.TrimPrefix(ref, "#/components/schemas/"), obj(v))
			continue
		}
		typ := str(field["type"])
		if typ == "object" || typ == "" {
			if k == "poi" {
				validate("Place", obj(v))
				continue
			}
			typ = "string"
			if k == "isAnonymity" {
				typ = "boolean"
			}
		}
		switch typ {
		case "string":
			s, ok := v.(string)
			require(ok, k+" 应为字符串")
			switch k {
			case "address", "searchPlaceholder", "remark", "desc", "orderRemark", "commentContent", "avatarUrl", "provinceCode", "cityCode", "districtCode", "addressTag", "image", "buyerPhone", "buyerTaxNo", "spuId":
			case "reason":
				if name == "Claim" {
					require(strings.TrimSpace(s) != "", "请填写原因")
				}
				if name == "Review" {
					require(utf8.RuneCountInString(s) <= 500, "原因过长")
				}
			case "submissionId":
				require(s != "" && utf8.RuneCountInString(s) <= 128 && strings.IndexFunc(s, unicode.IsSpace) < 0, "提交标识无效")
			case "pickupPhone":
				require(mobile.MatchString(s), "手机号无效")
			case "imageId":
				require(uuid4.MatchString(s), "图片标识无效")
			case "applicationId":
				require(applicationID.MatchString(s), "申请标识无效")
			default:
				require(strings.TrimSpace(s) != "", k+" 不能为空")
			}
		case "boolean":
			_, ok := v.(bool)
			require(ok, k+" 应为布尔值")
		case "number", "integer":
			n, ok := v.(float64)
			require(ok, k+" 应为数字")
			low, high := 0, maxInt
			switch k {
			case "latitude":
				require(math.Abs(n) <= 90, "纬度无效")
				continue
			case "longitude":
				require(math.Abs(n) <= 180, "经度无效")
				continue
			case "gender":
				high = 3
			case "commentScore", "serviceScore", "logisticsScore":
				low = 1
				high = 5
			case "quantity", "amount", "applyAmountCents", "approvedAmountCents", "amountCents":
				low = 1
			}
			require(math.Trunc(n) == n && int(n) >= low && int(n) <= high, k+" 超出范围")
		case "array":
			list, ok := v.([]any)
			require(ok, k+" 应为数组")
			if k == "skus" || k == "values" || k == "items" && name != "ReceiveReturn" {
				require(len(list) > 0, k+" 不能为空")
			}
			ref := str(obj(field["items"])["$ref"])
			seen := map[string]bool{}
			for _, item := range list {
				if ref != "" {
					validate(strings.TrimPrefix(ref, "#/components/schemas/"), obj(item))
					continue
				}
				s, ok := item.(string)
				require(ok, k+" 格式错误")
				if k == "spuIds" {
					require(strings.TrimSpace(s) != "", "商品标识为空")
				}
				if name == "Claim" && k == "images" {
					require(uuid4.MatchString(s) && !seen[s], "凭证无效")
					seen[s] = true
				}
			}
		default:
			fail(400, "参数类型无效")
		}
	}
}

// Only validated columns are passed here. Let PostgreSQL decode JSON, arrays and timestamps using the existing table types.
func write(db *gorm.DB, table string, data M, where string, args ...any) {
	names := []string{}
	for key := range data {
		names = append(names, pgx.Identifier{key}.Sanitize())
	}
	slices.Sort(names)
	cols := strings.Join(names, ",")
	table = pgx.Identifier{table}.Sanitize()
	source := "SELECT " + cols + " FROM jsonb_populate_record(NULL::" + table + ",?::jsonb)"
	if where == "" {
		exec(db, "INSERT INTO "+table+" ("+cols+") "+source, encode(data))
		return
	}
	if exec(db, "UPDATE "+table+" SET ("+cols+")=("+source+") WHERE "+where, append([]any{encode(data)}, args...)...) == 0 {
		fail(404, "记录不存在")
	}
}

func insert(db *gorm.DB, table string, data M) { write(db, table, data, "") }

func update(db *gorm.DB, table string, data M, id any) { write(db, table, data, "id=?", id) }

func defaults(m M, values M) {
	for k, v := range values {
		if _, ok := m[k]; !ok {
			m[k] = v
		}
	}
}

package main

import (
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func (a *app) admin(r *gin.Engine) {
	route := func(method, path string, fn action) { a.handle(r, method, "admin/"+path, "admin", fn) }
	route("GET", "categories/:level", category)
	route("POST", "categories/:level", category)
	route("PUT", "categories/:level/:id", category)
	route("DELETE", "categories/:level/:id", category)
	route("GET", "goods", adminList)
	route("GET", "stock", adminList)
	route("GET", "goods/brief", func(q *request) any {
		ids := q.Request.URL.Query()["ids"]
		require(len(ids) == 1, "请提供商品 ID")
		return rows(q.tx, `SELECT id,title,"primaryImage" FROM goods_spu WHERE id IN ?`, strings.Split(ids[0], ","))
	})
	route("GET", "goods/:id", editor)
	route("POST", "goods", saveProduct)
	route("PUT", "goods/:id", saveProduct)
	route("DELETE", "goods/:id", deleteProduct)
	route("POST", "stock/:skuId", addStock)
	route("GET", "home", home)
	route("PUT", "home", saveHome)
}

func category(q *request) any {
	level := q.Param("level")
	require(level == "1" || level == "2", "分类层级应为 1 或 2")
	table := "category" + level
	switch q.Request.Method {
	case "GET":
		query := "SELECT * FROM " + table
		args := []any{}
		if level == "2" {
			require(len(q.Request.URL.Query()["parentId"]) <= 1, "无效的一级分类")
			if id := q.Query("parentId"); id != "" {
				query += ` WHERE "parentId"=?`
				args = append(args, id)
			}
		}
		return rows(q.tx, query+` ORDER BY "updatedAt" DESC,id`, args...)
	case "DELETE":
		if exec(q.tx, "DELETE FROM "+table+" WHERE id=?", q.id) == 0 {
			fail(404, "记录不存在")
		}
		return M{"count": 1}
	}
	m := q.body("CategoryBody")
	q.checkImage(str(m["thumbnail"]), "")
	if level == "1" {
		require(m["parentId"] == nil, "一级分类没有上级")
		delete(m, "parentId")
	} else {
		require(m["parentId"] != nil, "请选择所属一级分类")
	}
	m["updatedAt"] = time.Now().UTC()
	if q.id == "" {
		q.id = uuid()
		m["id"] = q.id
		m["code"] = uuid()
		m["createdAt"] = m["updatedAt"]
		insert(q.tx, table, m)
	} else {
		update(q.tx, table, m, q.id)
	}
	return one(q.tx, "SELECT * FROM "+table+" WHERE id=?", q.id)
}

func adminList(q *request) any {
	m := q.query("category1Id", "category2Id", "keyword", "page", "pageSize")
	from := "FROM goods_spu WHERE true"
	args := []any{}
	if id := str(m["category2Id"]); id != "" {
		from += ` AND "categoryId"=?`
		args = append(args, id)
	} else if id := str(m["category1Id"]); id != "" {
		from += ` AND "categoryId" IN (SELECT id FROM category2 WHERE "parentId"=?)`
		args = append(args, id)
	}
	if keyword := str(m["keyword"]); keyword != "" {
		from += " AND title ILIKE ?"
		args = append(args, like(keyword))
	}
	out := pagination(m, 20).selectRows(q.tx, "*", from, `"updatedAt" DESC,id`, args...)
	items := out["items"].([]M)
	relations(q.tx, items, true)
	for _, g := range items {
		skus := g["skus"].([]M)
		slices.SortFunc(skus, func(a, b M) int { return strings.Compare(str(a["skuId"]), str(b["skuId"])) })
		for i, s := range skus {
			skus[i] = pick(s, "skuId", "priceCents", "stock")
			skus[i]["specInfo"] = specValues(s, g["specs"].([]M))
		}
		delete(g, "defaultSku")
		delete(g, "specs")
	}
	return out
}

func editor(q *request) any {
	m := one(q.tx, `SELECT id,title,"categoryId","primaryImage",images,"desc",tags,"maxLinePriceCents","isPutOnSale","updatedAt" FROM goods_spu WHERE id=?`, q.id)
	m["specs"] = rows(q.tx, `SELECT "specId",title,"values" FROM goods_spec WHERE "spuId"=? ORDER BY "sortOrder"`, q.id)
	m["skus"] = rows(q.tx, `SELECT "skuId","priceCents",stock,image,"isDefault","specValues" FROM goods_sku WHERE "spuId"=? ORDER BY "skuId"`, q.id)
	return m
}

func lockProduct(tx *gorm.DB, id string) M {
	return must(find(tx, "SELECT * FROM goods_spu WHERE id=? FOR UPDATE", id), "商品不存在")
}

func validateVariants(specs, skus []M) {
	allowed := map[any]map[any]bool{}
	for _, s := range specs {
		id := s["specId"]
		require(allowed[id] == nil, "规格重复")
		allowed[id] = map[any]bool{}
		for _, v := range objects(s["values"]) {
			require(!allowed[id][v["valueId"]], "规格值重复")
			allowed[id][v["valueId"]] = true
		}
	}
	ids := map[any]bool{}
	seen := map[string]bool{}
	hasDefault := false
	for _, s := range skus {
		if s["isDefault"] == true {
			require(!hasDefault, "只能设置一个默认 SKU")
			hasDefault = true
		}
		conflict(!ids[s["skuId"]], "SKU 编码重复")
		ids[s["skuId"]] = true
		choices := M{}
		for _, v := range objects(s["specValues"]) {
			k := str(v["specId"])
			require(choices[k] == nil && allowed[k][v["specValueId"]], "SKU 规格与商品定义不一致")
			choices[k] = v["specValueId"]
		}
		require(len(choices) == len(specs), "SKU 规格与商品定义不一致")
		key := encode(choices)
		require(!seen[key], "SKU 规格组合重复")
		seen[key] = true
	}
}

func saveProduct(q *request) any {
	name := "ProductInput"
	if q.id != "" {
		name = "ProductUpdate"
	}
	m := q.body(name)
	specs, skus := objects(m["specs"]), objects(m["skus"])
	validateVariants(specs, skus)
	delete(m, "specs")
	delete(m, "skus")
	defaults(m, M{"images": []string{}, "desc": []string{}, "tags": []string{}, "maxLinePriceCents": 0})
	primary := str(m["primaryImage"])
	q.checkImage(primary, "")
	for _, path := range append(texts(m["images"]), texts(m["desc"])...) {
		q.checkImage(path, "")
	}
	stock, price := 0, maxInt
	for _, s := range skus {
		if str(s["image"]) == "" {
			s["image"] = primary
		} else {
			q.checkImage(str(s["image"]), "")
		}
		defaults(s, M{"isDefault": false})
		stock += num(s["stock"])
		price = min(price, num(s["priceCents"]))
	}
	require(stock <= maxInt, "总库存超出上限")
	m["spuStockQuantity"] = stock
	m["minSalePriceCents"] = price
	now := time.Now().UTC()
	if q.id == "" {
		q.id = uuid()
		m["id"] = q.id
		m["spuCode"] = uuid()
		m["soldNum"] = 0
		m["createdAt"] = now
		m["updatedAt"] = now
		insert(q.tx, "goods_spu", m)
	} else {
		old := lockProduct(q.tx, q.id)
		conflict(parseDate(old["updatedAt"]).Equal(parseDate(m["updatedAt"])), "商品已被修改，请刷新")
		now = nextTime(old)
		m["updatedAt"] = now
		update(q.tx, "goods_spu", m, q.id)
	}
	for i, s := range specs {
		s["sortOrder"] = i
	}
	saveVariants(q, "goods_spec", "specId", specs, now)
	saveVariants(q, "goods_sku", "skuId", skus, now)
	return editor(q)
}

func saveVariants(q *request, table, key string, items []M, now time.Time) {
	existing := map[any]any{}
	for _, row := range rows(q.tx, `SELECT * FROM `+table+` WHERE "spuId"=?`, q.id) {
		existing[row[key]] = row["id"]
	}
	for _, s := range items {
		s["updatedAt"] = now
		if id := existing[s[key]]; id != nil {
			update(q.tx, table, s, id)
			delete(existing, s[key])
		} else {
			s["id"] = uuid()
			s["spuId"] = q.id
			s["createdAt"] = now
			if table == "goods_sku" {
				s["soldQuantity"] = 0
			}
			insert(q.tx, table, s)
		}
	}
	for code, id := range existing {
		if table == "goods_sku" {
			conflict(total(q.tx, `FROM comments WHERE "skuId"=?`, code) == 0, "该 SKU 已有评价")
		}
		exec(q.tx, "DELETE FROM "+table+" WHERE id=?", id)
	}
}

func addStock(q *request) any {
	amount := num(q.body("StockChange")["amount"])
	sku := q.Param("skuId")
	id := str(one(q.tx, `SELECT "spuId" FROM goods_sku WHERE "skuId"=?`, sku)["spuId"])
	g := lockProduct(q.tx, id)
	n := num(g["spuStockQuantity"]) + amount
	conflict(n <= maxInt, "总库存超出上限")
	now := nextTime(g)
	if exec(q.tx, `UPDATE goods_sku SET stock=stock+?,"updatedAt"=? WHERE "spuId"=? AND "skuId"=?`, amount, now, id, sku) == 0 {
		fail(404, "记录不存在")
	}
	update(q.tx, "goods_spu", M{"spuStockQuantity": n, "updatedAt": now}, id)
	return one(q.tx, `SELECT "skuId",stock,"updatedAt",?::int AS "spuStockQuantity" FROM goods_sku WHERE "skuId"=?`, n, sku)
}

const lockHome = "LOCK TABLE home_config IN SHARE ROW EXCLUSIVE MODE"

func deleteProduct(q *request) any {
	exec(q.tx, lockHome)
	lockProduct(q.tx, q.id)
	conflict(total(q.tx, `FROM home_config WHERE swiper @> ?::jsonb OR "tabList" @> ?::jsonb`, encode([]M{{"spuId": q.id}}), encode([]M{{"spuIds": []string{q.id}}})) == 0, "首页仍引用该商品")
	conflict(total(q.tx, `FROM comments WHERE "spuId"=?`, q.id) == 0, "商品已有评价")
	exec(q.tx, `DELETE FROM goods_sku WHERE "spuId"=?`, q.id)
	exec(q.tx, `DELETE FROM goods_spec WHERE "spuId"=?`, q.id)
	exec(q.tx, "DELETE FROM goods_spu WHERE id=?", q.id)
	return M{"count": 1}
}

func saveHome(q *request) any {
	m := q.body("HomeInput")
	ids := []string{}
	for _, t := range objects(m["tabList"]) {
		ids = append(ids, texts(t["spuIds"])...)
	}
	for _, s := range objects(m["swiper"]) {
		q.checkImage(str(s["image"]), "")
		if s["linkType"] == "poi" {
			require(s["poi"] != nil, "请提供地点信息")
			s["spuId"] = ""
		} else {
			require(str(s["spuId"]) != "", "请选择轮播商品")
			ids = append(ids, str(s["spuId"]))
			s["poi"] = nil
		}
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	exec(q.tx, lockHome)
	conflict(total(q.tx, "FROM goods_spu WHERE id IN ?", ids) == len(ids), "首页引用的商品不存在")
	old := find(q.tx, `SELECT * FROM home_config ORDER BY "updatedAt" DESC,id LIMIT 1`)
	if old == nil {
		m["id"] = uuid()
		m["updatedAt"] = time.Now().UTC()
		m["createdAt"] = m["updatedAt"]
		insert(q.tx, "home_config", m)
	} else {
		m["updatedAt"] = nextTime(old)
		update(q.tx, "home_config", m, old["id"])
	}
	return home(q)
}

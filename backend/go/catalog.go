package main

import (
	"math"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func (a *app) catalog(r *gin.Engine) {
	get := func(path string, fn action) { a.handle(r, "GET", path, "", fn) }
	get("home", home)
	get("categories", categories)
	get("goods", goods)
	get("goods/:id", func(q *request) any { return product(q.tx, q.id) })
	get("goods/:id/comments", comments)
	get("goods/:id/comments/summary", summary)
	get("stores", func(q *request) any {
		ss := rows(q.tx, "SELECT * FROM store WHERE status=1 ORDER BY id")
		for _, s := range ss {
			storeAddress(s)
		}
		return ss
	})
}

func home(q *request) any {
	h := must(find(q.tx, `SELECT * FROM home_config ORDER BY "updatedAt" DESC,id LIMIT 1`), "首页配置不存在")
	h["swiper"] = array(h["swiper"])
	h["tabList"] = array(h["tabList"])
	return h
}

func storeAddress(s M) {
	loc := obj(s["geoLoc"])
	s["geoLoc"] = loc
	if strings.TrimSpace(str(loc["address"])) != "" {
		s["address"] = loc["address"]
	}
}

func categories(q *request) any {
	parents := rows(q.tx, "SELECT id,name,thumbnail FROM category1 ORDER BY id")
	children := rows(q.tx, `SELECT id,name,thumbnail,"parentId" FROM category2 ORDER BY id`)
	for _, p := range parents {
		items := []M{}
		for _, c := range children {
			if c["parentId"] == p["id"] {
				items = append(items, pick(c, "id", "name", "thumbnail"))
			}
		}
		p["children"] = items
	}
	return parents
}

func like(keyword string) string {
	return "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(keyword) + "%"
}

func goods(q *request) any {
	m := q.query("ids", "categoryId", "keyword", "minPriceCents", "maxPriceCents", "sort", "page", "pageSize")
	p := pagination(m, 30)
	order := `"updatedAt" DESC,id`
	switch m["sort"] {
	case nil, "updated":
	case "priceAsc":
		order = `"minSalePriceCents",id`
	case "priceDesc":
		order = `"minSalePriceCents" DESC,id`
	default:
		fail(400, "排序无效")
	}
	low := number(m["minPriceCents"], 0, 0, maxInt)
	high := number(m["maxPriceCents"], maxInt, 0, maxInt)
	from := `FROM goods_spu WHERE "isPutOnSale" AND "spuStockQuantity">0`
	if m["ids"] != nil {
		ids := []string{}
		for _, s := range strings.Split(str(m["ids"]), ",") {
			if v := strings.TrimSpace(s); v != "" {
				ids = append(ids, v)
			}
		}
		n := len(ids)
		items := []M{}
		if p.offset < n {
			ids = ids[p.offset:min(n, p.offset+p.size)]
			byID := map[string]M{}
			for _, g := range rows(q.tx, "SELECT * "+from+" AND id IN ?", ids) {
				byID[str(g["id"])] = g
			}
			for _, id := range ids {
				if g := byID[id]; g != nil {
					items = append(items, g)
				}
			}
			relations(q.tx, items, false)
		}
		return p.result(items, n)
	}
	args := []any{low, high}
	from += ` AND "minSalePriceCents" BETWEEN ? AND ?`
	if id := str(m["categoryId"]); id != "" {
		from += ` AND "categoryId"=?`
		args = append(args, id)
	}
	if keyword := str(m["keyword"]); keyword != "" {
		from += " AND title ILIKE ?"
		args = append(args, like(keyword))
	}
	out := p.selectRows(q.tx, "*", from, order, args...)
	relations(q.tx, out["items"].([]M), false)
	return out
}

func product(db *gorm.DB, id string) M {
	g := must(find(db, "SELECT * FROM goods_spu WHERE id=?", id), "商品不存在")
	relations(db, []M{g}, true)
	return g
}

func relations(db *gorm.DB, goods []M, detail bool) {
	if len(goods) == 0 {
		return
	}
	ids := []string{}
	for _, g := range goods {
		ids = append(ids, str(g["id"]))
	}
	specs, skus := map[string][]M{}, map[string][]M{}
	for _, s := range rows(db, `SELECT * FROM goods_spec WHERE "spuId" IN ? ORDER BY "sortOrder",id`, ids) {
		id := str(s["spuId"])
		s["values"] = array(s["values"])
		specs[id] = append(specs[id], s)
	}
	for _, s := range rows(db, `SELECT * FROM goods_sku WHERE "spuId" IN ? ORDER BY "priceCents",id`, ids) {
		id := str(s["spuId"])
		s["specValues"] = array(s["specValues"])
		skus[id] = append(skus[id], s)
	}
	for _, g := range goods {
		id := str(g["id"])
		var chosen M
		for _, s := range skus[id] {
			if s["isDefault"] == true {
				chosen = s
				break
			}
			if chosen == nil && num(s["stock"]) > 0 {
				chosen = s
			}
		}
		g["defaultSku"] = nil
		if chosen != nil {
			copy := M{}
			for k, v := range chosen {
				copy[k] = v
			}
			copy["specValues"] = specValues(chosen, specs[id])
			g["defaultSku"] = copy
		}
		if detail {
			g["specs"] = append([]M{}, specs[id]...)
			g["skus"] = append([]M{}, skus[id]...)
		}
	}
}

func specValues(sku M, specs []M) []M {
	out := []M{}
	for _, entry := range objects(sku["specValues"]) {
		sid := entry["specId"]
		vid := entry["specValueId"]
		if str(vid) == "" {
			vid = entry["valueId"]
		}
		choice := M{"specId": sid, "specValueId": vid, "specTitle": "", "specValue": ""}
		for _, s := range specs {
			if s["specId"] != sid && s["id"] != sid {
				continue
			}
			choice["specTitle"] = s["title"]
			for _, v := range objects(s["values"]) {
				if v["valueId"] == vid || v["specValueId"] == vid {
					choice["specValue"] = v["value"]
					break
				}
			}
			break
		}
		out = append(out, choice)
	}
	return out
}

func (q *request) checkGoods() {
	must(find(q.tx, "SELECT id FROM goods_spu WHERE id=?", q.id), "商品不存在")
}

func comments(q *request) any {
	m := q.query("page", "pageSize", "queryType")
	p := pagination(m, 10)
	kind := str(m["queryType"])
	require(m["queryType"] == nil || slices.Contains([]string{"all", "good", "middle", "bad", "image"}, kind), "评价筛选无效")
	q.checkGoods()
	filters := map[string]string{"good": ` AND "commentScore" BETWEEN 4 AND 5`, "middle": ` AND "commentScore"=3`, "bad": ` AND "commentScore" BETWEEN 1 AND 2`, "image": ` AND "commentResources" @> '[{"type":"image"}]'::jsonb`}
	out := p.selectRows(q.tx, "*", `FROM comments WHERE "spuId"=?`+filters[kind], `"createdAt" DESC,id`, q.id)
	for _, c := range out["items"].([]M) {
		delete(c, "uid")
		delete(c, "orderId")
		c["commentResources"] = array(c["commentResources"])
		if obj(c["goods"]) == nil {
			c["goods"] = M{}
		}
	}
	return out
}

func summary(q *request) any {
	q.checkGoods()
	m := one(q.tx, `SELECT count(*) "commentCount",count(*) FILTER(WHERE "commentScore" BETWEEN 4 AND 5) "goodCount",count(*) FILTER(WHERE "commentScore"=3) "middleCount",count(*) FILTER(WHERE "commentScore" BETWEEN 1 AND 2) "badCount",count(*) FILTER(WHERE "commentResources" @> '[{"type":"image"}]'::jsonb) "hasImageCount",count(DISTINCT NULLIF(uid,'')) "uidCount" FROM comments WHERE "spuId"=?`, q.id)
	m["goodRate"] = math.Round(float64(num(m["goodCount"])*1000)/float64(max(1, num(m["commentCount"])))) / 10
	return m
}

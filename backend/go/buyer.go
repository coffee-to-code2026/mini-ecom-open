package main

import (
	"time"

	"github.com/gin-gonic/gin"
)

func (a *app) buyer(r *gin.Engine) {
	route := func(method, path string, fn action) { a.handle(r, method, path, "user", fn) }
	route("GET", "users/me", func(q *request) any { return q.user })
	route("PUT", "users/me", func(q *request) any {
		m := q.body("ProfileUpdate")
		if path := str(m["avatarUrl"]); path != "" {
			q.checkImage(path, q.uid)
		}
		m["updatedAt"] = time.Now().UTC()
		update(q.tx, "user_info", m, q.uid)
		return one(q.tx, "SELECT "+profile+" FROM user_info WHERE id=?", q.uid)
	})
	route("GET", "addresses", func(q *request) any {
		return rows(q.tx, `SELECT * FROM address WHERE "userId"=? AND "isValid" ORDER BY "isDefault" DESC,"updatedAt" DESC,id`, q.uid)
	})
	route("GET", "addresses/:id", address)
	route("POST", "addresses", saveAddress)
	route("PUT", "addresses/:id", saveAddress)
	route("PUT", "addresses/:id/default", saveAddress)
	route("DELETE", "addresses/:id", saveAddress)
	route("GET", "cart", func(q *request) any { return q.cart("") })
	route("POST", "cart", changeItem)
	route("PUT", "cart/items/:skuId", changeItem)
	route("DELETE", "cart/items/:skuId", func(q *request) any {
		q.lockUser()
		if exec(q.tx, `DELETE FROM cart WHERE "userId"=? AND "skuId"=?`, q.uid, q.Param("skuId")) == 0 {
			fail(404, "记录不存在")
		}
		return M{"count": 1}
	})
	route("PUT", "cart/selection", func(q *request) any {
		m := q.body("Selection")
		q.lockUser()
		return M{"count": exec(q.tx, `UPDATE cart SET "isSelected"=?,"updatedAt"=now() WHERE "userId"=?`, m["isSelected"], q.uid)}
	})
	route("DELETE", "cart/invalid", func(q *request) any {
		q.lockUser()
		return M{"count": exec(q.tx, `DELETE FROM cart c USING goods_sku k,goods_spu p WHERE c."userId"=? AND c."skuId"=k."skuId" AND k."spuId"=p.id AND (k.stock<=0 OR NOT p."isPutOnSale")`, q.uid)}
	})
}

func address(q *request) any {
	return one(q.tx, `SELECT * FROM address WHERE id=? AND "userId"=? AND "isValid"`, q.id, q.uid)
}

func saveAddress(q *request) any {
	q.lockUser()
	where := `id=? AND "userId"=? AND "isValid"`
	if q.Request.Method == "DELETE" {
		write(q.tx, "address", M{"isValid": false, "isDefault": false, "updatedAt": time.Now().UTC()}, where, q.id, q.uid)
		return M{"count": 1}
	}
	m := M{"isDefault": true}
	if q.FullPath() != "/api/v1/addresses/:id/default" {
		m = q.body("AddressInput")
		defaults(m, M{"provinceCode": "", "cityCode": "", "districtCode": "", "addressTag": "", "isDefault": false})
		m["fullAddress"] = str(m["provinceName"]) + str(m["cityName"]) + str(m["districtName"]) + str(m["detailAddress"])
	}
	if m["isDefault"] == true {
		exec(q.tx, `UPDATE address SET "isDefault"=false,"updatedAt"=now() WHERE "userId"=? AND "isDefault"`, q.uid)
	}
	m["updatedAt"] = time.Now().UTC()
	if q.id == "" {
		q.id = uuid()
		m["id"] = q.id
		m["userId"] = q.uid
		insert(q.tx, "address", m)
	} else {
		write(q.tx, "address", m, where, q.id, q.uid)
	}
	return address(q)
}

func (q *request) cart(sku string) []M {
	sql := `SELECT c.id,c."createdAt",c."updatedAt",c."skuId",quantity,"isSelected",k."spuId",p."isPutOnSale" AND k.stock>0 valid,p.title,coalesce(nullif(k.image,''),p."primaryImage") thumb,k."priceCents",k.stock "stockQuantity",k."specValues" FROM cart c JOIN goods_sku k ON c."skuId"=k."skuId" JOIN goods_spu p ON p.id=k."spuId" WHERE c."userId"=?`
	args := []any{q.uid}
	if sku != "" {
		sql += ` AND c."skuId"=?`
		args = append(args, sku)
	}
	items := rows(q.tx, sql+` ORDER BY c."createdAt" DESC,c.id`, args...)
	ids := []string{}
	for _, m := range items {
		ids = append(ids, str(m["spuId"]))
	}
	specs := map[any][]M{}
	for _, s := range rows(q.tx, `SELECT * FROM goods_spec WHERE "spuId" IN ?`, ids) {
		id := s["spuId"]
		specs[id] = append(specs[id], s)
	}
	for _, m := range items {
		m["specInfo"] = specValues(m, specs[m["spuId"]])
		delete(m, "specValues")
	}
	return items
}

func changeItem(q *request) any {
	add := q.Request.Method == "POST"
	sku := q.Param("skuId")
	var m M
	if add {
		m = q.body("CartAdd")
		sku = str(m["skuId"])
	} else {
		m = q.body("CartChange")
		require(len(m) > 0, "请提供数量或勾选状态")
	}
	q.lockUser()
	current := find(q.tx, `SELECT * FROM cart WHERE "userId"=? AND "skuId"=?`, q.uid, sku)
	if !add {
		must(current, "购物车中没有该商品")
	}
	if m["quantity"] != nil {
		stock := must(find(q.tx, `SELECT k.stock,p."isPutOnSale" FROM goods_sku k JOIN goods_spu p ON p.id=k."spuId" WHERE k."skuId"=? FOR SHARE OF p,k`, sku), "规格不存在")
		conflict(stock["isPutOnSale"] == true, "商品已下架")
		if add {
			m["quantity"] = num(m["quantity"]) + num(current["quantity"])
		}
		conflict(num(m["quantity"]) <= num(stock["stock"]), "库存不足")
	}
	m["updatedAt"] = time.Now().UTC()
	if current != nil {
		update(q.tx, "cart", m, current["id"])
	} else {
		m["id"] = uuid()
		m["userId"] = q.uid
		insert(q.tx, "cart", m)
	}
	return q.cart(sku)[0]
}

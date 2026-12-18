package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const orderFrom = `FROM "order" o JOIN user_info u ON u.id=o."userId" WHERE u.tenant=? AND o."deletedAt" IS NULL`

var paid = []string{"PENDING_DELIVERY", "PENDING_RECEIPT", "COMPLETE"}
var counted = []string{"PENDING_PAYMENT", "PENDING_DELIVERY", "PENDING_RECEIPT", "COMPLETE"}
var closed = []string{"PAYMENT_TIMEOUT", "CANCELED_NOT_PAYMENT", "CANCELED_PAYMENT", "CANCELED_REJECTION"}

func (a *app) orders(r *gin.Engine) {
	a.handle(r, "POST", "orders", "user", submit)
	a.handle(r, "GET", "orders/shipping", "user", func(q *request) any {
		return M{"shippingFeeCents": a.shipping, "freeShippingThresholdCents": a.threshold}
	})
	a.handle(r, "GET", "orders/counts", "user", func(q *request) any {
		counts := map[any]any{}
		for _, row := range rows(q.tx, "SELECT o.status,count(*) n "+orderFrom+` AND o."userId"=? GROUP BY o.status`, q.tenant, q.uid) {
			counts[row["status"]] = row["n"]
		}
		result := []M{}
		for _, status := range counted {
			result = append(result, M{"orderStatus": status, "orderNum": num(counts[status])})
		}
		return result
	})
	for _, admin := range []bool{false, true} {
		prefix, role := "", "user"
		if admin {
			prefix, role = "admin/", "admin"
		}
		a.handle(r, "GET", prefix+"orders", role, func(q *request) any { return q.orderPage(admin, false) })
		a.handle(r, "GET", prefix+"orders/:id", role, func(q *request) any { return q.detail(admin) })
	}
}

func submissionHash(body M) string {
	// encoding/json sorts map keys recursively. Match JSON.stringify for HTML and line separators.
	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)
	encoder.SetEscapeHTML(false)
	check(encoder.Encode(body))
	s := strings.TrimSuffix(buf.String(), "\n")
	var out strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			if strings.HasPrefix(s[i:], `\u2028`) || strings.HasPrefix(s[i:], `\u2029`) {
				out.WriteRune('\u2028' + rune(s[i+5]-'8'))
				i += 5
				continue
			}
			out.WriteByte(s[i])
			i++
		}
		out.WriteByte(s[i])
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(out.String())))
}

func receipt(o M) M {
	return M{"orderId": o["id"], "orderNo": o["orderNo"], "status": o["status"], "orderSummary": pick(o, "totalGoodsCount", "totalSalePriceCents", "deliveryFeeCents", "promotionAmountCents", "totalPayAmountCents")}
}

func serial() string { return fmt.Sprintf("%d%x", time.Now().UnixMilli(), randomBytes(6)) }

func validateOrder(m M) {
	seen := map[any]bool{}
	for _, line := range objects(m["items"]) {
		require(!seen[line["skuId"]], "同一 SKU 只能提交一行")
		seen[line["skuId"]] = true
	}
	if num(m["deliveryType"]) == 1 {
		require(m["addressId"] != nil && m["storeId"] == nil && m["pickupName"] == nil && m["pickupPhone"] == nil, "快递仅需填写收货地址")
	} else {
		require(m["addressId"] == nil && m["storeId"] != nil && m["pickupName"] != nil && m["pickupPhone"] != nil, "自提需填写门店、提货人和手机，且不能传快递地址")
	}
	inv := obj(m["invoiceData"])
	switch num(inv["titleType"]) {
	case 1:
		require(strings.TrimSpace(str(inv["buyerPhone"])) != "", "个人发票需要电话")
	case 2:
		require(strings.TrimSpace(str(inv["buyerTaxNo"])) != "", "公司发票需要税号")
	}
}

func (q *request) snapshot(m M) M {
	o := pick(m, "submissionId", "deliveryType", "invoiceData", "orderRemark")
	if num(m["deliveryType"]) == 1 {
		o["userAddress"] = one(q.tx, `SELECT id,name,phone,"provinceName","cityName","districtName","provinceCode","cityCode","districtCode","detailAddress","fullAddress","addressTag" FROM address WHERE id=? AND "userId"=? AND "isValid"`, m["addressId"], q.uid)
	} else {
		s := one(q.tx, "SELECT * FROM store WHERE id=? AND status=1", m["storeId"])
		storeAddress(s)
		o["pickupStore"] = M{"storeId": s["id"], "storeName": s["name"], "storeAddress": s["address"], "storeBusinessHours": s["businessHours"], "pickupName": m["pickupName"], "pickupPhone": m["pickupPhone"]}
	}
	if d := find(q.tx, `SELECT d.id,d."nickName" FROM user_info d JOIN user_info u ON u."referrerId"=d.id WHERE u.id=? AND d.id<>u.id AND u.tenant=d.tenant AND d.tenant=? AND upper(d."distributorStatus")='APPROVED'`, q.uid, q.tenant); d != nil {
		o["distributorId"] = d["id"]
		o["distributorNickName"] = d["nickName"]
	}
	return o
}

func lockProducts(tx *gorm.DB, lines []M) map[any]M {
	ids := []string{}
	for _, l := range lines {
		ids = append(ids, str(l["skuId"]))
	}
	goods := map[any]M{}
	for _, p := range rows(tx, `SELECT * FROM goods_spu WHERE id IN (SELECT "spuId" FROM goods_sku WHERE "skuId" IN ?) ORDER BY id FOR UPDATE`, ids) {
		goods[p["id"]] = p
	}
	return goods
}

func changeStock(tx *gorm.DB, lines []M, goods map[any]M, direction int) {
	if len(lines) == 0 {
		return
	}
	if goods == nil {
		goods = lockProducts(tx, lines)
	}
	for _, line := range lines {
		delta := direction * num(line["quantity"])
		n := exec(tx, `UPDATE goods_sku SET stock=stock+?,"updatedAt"=clock_timestamp() WHERE "skuId"=? AND stock::bigint+? BETWEEN 0 AND 2147483647`, delta, line["skuId"], delta)
		conflict(n == 1, "库存超出范围")
	}
	for id, p := range goods {
		n := num(one(tx, `SELECT sum(stock) n FROM goods_sku WHERE "spuId"=?`, id)["n"])
		conflict(n <= maxInt, "总库存超出上限")
		update(tx, "goods_spu", M{"spuStockQuantity": n, "updatedAt": nextTime(p)}, id)
	}
}

func submit(q *request) any {
	m := q.body("SubmitOrder")
	defaults(m, M{"orderRemark": ""})
	validateOrder(m)
	hash := submissionHash(m)
	q.lockUser()
	if existing := find(q.tx, `SELECT * FROM "order" WHERE "userId"=? AND "submissionId"=?`, q.uid, m["submissionId"]); existing != nil {
		if existing["deletedAt"] != nil {
			fail(404, "订单已删除")
		}
		conflict(existing["requestHash"] == hash, "提交标识已用于其他订单内容")
		return receipt(existing)
	}
	o := q.snapshot(m)
	id := uuid()
	o["id"] = id
	o["userId"] = q.uid
	o["requestHash"] = hash
	o["orderNo"] = serial()
	lines := objects(m["items"])
	cartIDs := []string{}
	for _, line := range lines {
		if cid := str(line["cartId"]); cid != "" {
			cart := must(find(q.tx, `SELECT * FROM cart WHERE id=? AND "userId"=?`, cid, q.uid), "购物车记录不存在")
			conflict(cart["skuId"] == line["skuId"] && cart["quantity"] == line["quantity"], "购物车规格或数量已变化")
			cartIDs = append(cartIDs, cid)
			delete(line, "cartId")
		}
	}
	goods := lockProducts(q.tx, lines)
	count, sum, fee := 0, 0, 0
	for i, l := range lines {
		s := must(find(q.tx, `SELECT * FROM goods_sku WHERE "skuId"=?`, l["skuId"]), "商品规格不存在")
		p := must(goods[s["spuId"]], "商品规格不存在")
		conflict(p["isPutOnSale"] == true, "商品已下架")
		n := num(l["quantity"])
		conflict(num(s["stock"]) >= n, "库存不足")
		conflict(s["priceCents"] == l["priceCents"], "商品价格已变化，请刷新")
		count += n
		sum += n * num(s["priceCents"])
		require(count <= maxInt && sum <= maxInt, "订单金额或件数超出上限")
		l["position"] = i
		l["orderId"] = id
		l["spuId"] = p["id"]
		l["title"] = p["title"]
		l["thumb"] = s["image"]
		if l["thumb"] == "" {
			l["thumb"] = p["primaryImage"]
		}
		l["specInfo"] = specValues(s, rows(q.tx, `SELECT * FROM goods_spec WHERE "spuId"=?`, p["id"]))
	}
	if num(m["deliveryType"]) == 1 && sum < q.threshold {
		fee = q.shipping
	}
	require(sum+fee <= maxInt, "订单金额或件数超出上限")
	o["totalGoodsCount"] = count
	o["totalSalePriceCents"] = sum
	o["deliveryFeeCents"] = fee
	o["totalPayAmountCents"] = sum + fee
	code := snapshotTransferCode(q.tx, q.uploads)
	conflict(q.dev || code != "", "商家尚未配置收款码，请联系商家")
	changeStock(q.tx, lines, goods, -1)
	now := time.Now().UTC()
	o["createdAt"] = now
	o["updatedAt"] = now
	o["status"] = "PENDING_PAYMENT"
	o["promotionAmountCents"] = 0
	insert(q.tx, "order", o)
	for _, line := range lines {
		insert(q.tx, "order_item", line)
	}
	if code != "" {
		insert(q.tx, "manual_transfer", M{"orderId": id, "codeHash": code})
	}
	if len(cartIDs) > 0 {
		conflict(exec(q.tx, `DELETE FROM cart WHERE "userId"=? AND id IN ?`, q.uid, cartIDs) == int64(len(cartIDs)), "购物车已变化，请刷新")
	}
	return receipt(o)
}

func (q *request) order(id string, admin, lock bool) M {
	sql := "SELECT o.* " + orderFrom + " AND o.id=?"
	args := []any{q.tenant, id}
	if !admin {
		sql += ` AND o."userId"=?`
		args = append(args, q.uid)
	}
	if lock {
		sql += " FOR UPDATE OF o"
	}
	return one(q.tx, sql, args...)
}

func orderLines(tx *gorm.DB, id any) []M {
	return rows(tx, `SELECT "spuId","skuId",title,thumb,"specInfo","priceCents",quantity,"canceledQuantity",quantity-"canceledQuantity" AS "fulfillQuantity" FROM order_item WHERE "orderId"=? ORDER BY position`, id)
}

func saleItems(tx *gorm.DB, id any) []M {
	return rows(tx, `SELECT "skuId",quantity,"resalableQuantity" FROM after_sale_item WHERE "afterSaleId"=? ORDER BY "skuId"`, id)
}

func (q *request) view(o M, admin bool) M {
	v := receipt(o)
	for _, k := range strings.Fields("createdAt updatedAt deliveryType orderRemark userAddress pickupStore payTime shippedTime receiptTime cancelTime cancelReason logistics isCommented") {
		v[k] = o[k]
	}
	if admin {
		v["distributorId"] = o["distributorId"]
		v["distributorNickName"] = o["distributorNickName"]
	}
	if t := find(q.tx, `SELECT "imageId" FROM manual_transfer WHERE "orderId"=?`, o["id"]); t != nil {
		v["manualTransfer"] = true
		v["transferImageId"] = t["imageId"]
	}
	s := find(q.tx, `SELECT id,"rightsNo",type,status,"applyAmountCents","approvedAmountCents","refundedAmountCents" FROM after_sale WHERE "orderId"=?`, o["id"])
	if s != nil {
		s["items"] = saleItems(q.tx, s["id"])
	}
	v["afterSale"] = s
	v["goodsList"] = orderLines(q.tx, o["id"])
	return v
}

func (q *request) detail(admin bool) M {
	o := q.order(q.id, admin, false)
	v := q.view(o, admin)
	v["invoiceData"] = o["invoiceData"]
	return v
}

func (q *request) orderPage(admin, distributor bool) M {
	keys := []string{"page", "pageSize"}
	if !distributor {
		keys = append(keys, "status")
		if admin {
			keys = append(keys, "keyword")
		}
	}
	m := q.query(keys...)
	from := orderFrom
	args := []any{q.tenant}
	sort := `o."createdAt" DESC,o.id`
	if distributor {
		from += ` AND o."distributorId"=? AND o.status IN ? AND o."payTime"<=now()`
		args = append(args, q.id, paid)
		sort = `o."payTime" DESC,o.id`
	} else {
		if !admin {
			from += ` AND o."userId"=?`
			args = append(args, q.uid)
		}
		status := str(m["status"])
		if m["status"] != nil && status != "ALL" {
			require(slices.Contains(counted, status) || slices.Contains(closed, status) || status == "PENDING_REVIEW", "订单状态无效")
			from += " AND o.status=?"
			args = append(args, status)
		} else if admin {
			from += " AND o.status IN ('PENDING_REVIEW','PENDING_DELIVERY','PENDING_RECEIPT')"
		}
		if kw := strings.TrimSpace(str(m["keyword"])); kw != "" {
			from += ` AND o."orderNo" ILIKE ?`
			args = append(args, like(kw))
		}
	}
	result := pagination(m, 20).selectRows(q.tx, "o.*", from, sort, args...)
	items := result["items"].([]M)
	for i, o := range items {
		items[i] = q.view(o, admin)
	}
	return result
}

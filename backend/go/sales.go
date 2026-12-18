package main

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func (a *app) sales(r *gin.Engine) {
	for _, admin := range []bool{false, true} {
		path, role := "after-sales", "user"
		if admin {
			path, role = "admin/after-sales", "admin"
		}
		a.handle(r, "GET", path, role, func(q *request) any { return q.salePage(admin) })
		a.handle(r, "GET", path+"/:id", role, func(q *request) any { return q.saleDetail(admin) })
	}
	a.handle(r, "POST", "after-sales", "user", applySale)
	for _, op := range []string{"review", "receive", "close", "revoke", "logistics", "mock-refund"} {
		if op == "mock-refund" && !a.dev {
			continue
		}
		method, role, path := "POST", "admin", "admin/after-sales/:id/"
		if op == "revoke" || op == "logistics" {
			role = "user"
			path = "after-sales/:id/"
		}
		if op == "logistics" {
			method = "PUT"
		}
		a.handle(r, method, path+op, role, func(q *request) any { return q.changeSale(op, role == "admin") })
	}
}

func (q *request) saleScope(admin bool) (string, []any) {
	from := `FROM after_sale s JOIN "order" o ON o.id=s."orderId" JOIN user_info u ON u.id=o."userId" WHERE u.tenant=? AND o."deletedAt" IS NULL`
	args := []any{q.tenant}
	if !admin {
		from += ` AND o."userId"=?`
		args = append(args, q.uid)
	}
	return from, args
}

func (q *request) saleView(s M, detail bool) M {
	s["items"] = rows(q.tx, `SELECT i."skuId",i.quantity,i."resalableQuantity",l."spuId",l.title,l.thumb,l."priceCents",l."specInfo" FROM after_sale_item i JOIN order_item l ON i."skuId"=l."skuId" AND l."orderId"=? WHERE i."afterSaleId"=? ORDER BY i."skuId"`, s["orderId"], s["id"])
	if detail {
		s["history"] = rows(q.tx, `SELECT status,action,role,"createdAt",remark,"amountCents" FROM after_sale_event WHERE "afterSaleId"=? ORDER BY id`, s["id"])
	}
	return s
}

func (q *request) saleDetail(admin bool) M {
	from, args := q.saleScope(admin)
	return q.saleView(one(q.tx, `SELECT s.*,o."orderNo" `+from+" AND s.id=?", append(args, q.id)...), true)
}

func (q *request) salePage(admin bool) M {
	m := q.query("keyword", "orderId", "page", "pageSize", "status")
	from, args := q.saleScope(admin)
	if m["orderId"] != nil {
		require(strings.TrimSpace(str(m["orderId"])) != "", "订单无效")
		from += ` AND s."orderId"=?`
		args = append(args, m["orderId"])
	}
	if m["status"] != nil && m["status"] != "ALL" {
		s := str(m["status"])
		require(slices.Contains([]string{"10", "20", "30", "40", "50", "60", "70"}, s), "状态无效")
		n, _ := strconv.Atoi(s)
		from += " AND s.status=?"
		args = append(args, n)
	}
	if kw := strings.TrimSpace(str(m["keyword"])); kw != "" {
		from += ` AND s."rightsNo" ILIKE ?`
		args = append(args, like(kw))
	}
	out := pagination(m, 20).selectRows(q.tx, `s.*,o."orderNo"`, from, `s."createdAt" DESC,s.id`, args...)
	for _, s := range out["items"].([]M) {
		q.saleView(s, false)
	}
	return out
}

type amounts struct {
	before, full             bool
	requested, maximum, paid int
}

func (p purchase) amounts(tx *gorm.DB, items []M) amounts {
	lines := map[any]M{}
	for _, l := range orderLines(tx, p.order["id"]) {
		lines[l["skuId"]] = l
	}
	subtotal, count := 0, 0
	for _, i := range items {
		l := lines[i["skuId"]]
		n := num(i["quantity"])
		require(l != nil && n <= num(l["quantity"]), "售后 SKU 或数量与原订单不符")
		delete(lines, i["skuId"])
		count += n
		subtotal += n * num(l["priceCents"])
	}
	a := amounts{before: p.order["status"] == "PENDING_DELIVERY", paid: num(p.payment["amountCents"])}
	a.full = a.before && count == num(p.order["totalGoodsCount"])
	a.requested = min(subtotal, a.paid)
	if a.full {
		a.requested = a.paid
	}
	a.maximum = a.requested
	if a.before && !a.full {
		a.maximum = min(subtotal, a.paid-1)
	}
	return a
}

func checkAmount(n, limit int, full bool) {
	if full {
		require(n > 0 && n == limit, "未发货整单须退实付全额（含运费）")
	}
	require(n > 0 && n <= limit, "退款金额超出可退范围")
}

func (q *request) event(action string, status int, remark string, amount any) {
	insert(q.tx, "after_sale_event", M{"afterSaleId": q.id, "actorId": q.uid, "role": q.user["role"], "action": action, "status": status, "remark": remark, "amountCents": amount, "createdAt": time.Now().UTC()})
}

func applySale(q *request) any {
	m := q.body("Claim")
	p := q.purchase(str(m["orderId"]), false, true)
	conflict(p.transfer == nil, "转账订单的售后请联系商家核实")
	conflict(p.sale == nil, "每单只能申请一次售后")
	status := str(p.order["status"])
	conflict(slices.Contains(paid, status) && (status != "PENDING_DELIVERY" || num(m["type"]) == 20), "当前订单状态不允许此类售后")
	p.funds()
	items := objects(m["items"])
	a := p.amounts(q.tx, items)
	defaults(m, M{"applyAmountCents": a.requested, "images": []any{}, "desc": ""})
	amount := num(m["applyAmountCents"])
	checkAmount(amount, a.maximum, a.full)
	images := texts(m["images"])
	q.checkTrade(q.tx, q.uid, "evidence", images)
	delete(m, "items")
	q.id = uuid()
	m["id"] = q.id
	m["rightsNo"] = "R" + serial()
	m["updatedAt"] = time.Now().UTC()
	insert(q.tx, "after_sale", m)
	for _, i := range items {
		i["afterSaleId"] = q.id
		insert(q.tx, "after_sale_item", i)
	}
	q.event("APPLY", 10, str(m["reason"]), amount)
	if len(images) > 0 {
		n := exec(q.tx, `UPDATE trade_image SET "afterSaleId"=? WHERE id IN ? AND "userId"=? AND purpose='evidence' AND "afterSaleId" IS NULL`, q.id, images, q.uid)
		conflict(int(n) == len(images), "凭证已绑定其他售后")
	}
	return q.saleDetail(false)
}

func (q *request) changeSale(op string, admin bool) any {
	dto := map[string]string{"review": "ReviewClaim", "revoke": "EmptyAction", "close": "Remark", "receive": "ReceiveReturn", "logistics": "Logistics", "mock-refund": "RefundInput"}
	m := q.body(dto[op])
	defaults(m, M{"remark": ""})
	from, args := q.saleScope(admin)
	order := one(q.tx, "SELECT o.id "+from+" AND s.id=?", append(args, q.id)...)
	p := q.purchase(str(order["id"]), admin, true)
	s := p.sale
	states := map[string][]int{"review": {10}, "revoke": {10}, "close": openSales, "receive": {20}, "logistics": {20}, "mock-refund": {20, 30, 40, 50, 70}}
	conflict(s["id"] == q.id && slices.Contains(states[op], num(s["status"])), "当前售后状态不允许此操作")
	data := M{"updatedAt": time.Now().UTC()}
	items := saleItems(q.tx, q.id)
	action, status := strings.ToUpper(op), 60
	var amount any
	switch op {
	case "review":
		action = "REJECT"
		if m["approve"] == true {
			p.funds()
			action = "APPROVE"
			status = 20
			defaults(m, M{"approvedAmountCents": s["applyAmountCents"]})
			amount = m["approvedAmountCents"]
			checkAmount(num(amount), num(s["applyAmountCents"]), p.amounts(q.tx, items).full)
			data["approvedAmountCents"] = amount
		}
	case "logistics":
		conflict(num(s["type"]) == 10, "仅退货退款需要寄回商品")
		data["logistics"] = m
		action = "RETURN_LOGISTICS"
		status = 20
	case "receive":
		action, status = q.receive(s, items, m)
	case "mock-refund":
		action, status, amount = q.refund(p, items, m)
		if num(s["status"]) == 50 {
			return q.saleDetail(admin)
		}
		data["refundedAmountCents"] = 0
		if status == 50 {
			data["refundedAmountCents"] = amount
		}
	}
	data["status"] = status
	update(q.tx, "after_sale", data, q.id)
	q.event(action, status, str(m["remark"]), amount)
	return q.saleDetail(admin)
}

func (q *request) receive(s M, items []M, m M) (string, int) {
	conflict(num(s["type"]) == 10, "仅退货退款需要收货")
	returned := objects(m["items"])
	if m["abnormal"] == true {
		require(len(returned) == 0, "收货异常时不能登记可售数量")
		return "ABNORMAL", 40
	}
	conflict(s["logistics"] != nil, "请等待买家填写寄回物流")
	require(len(returned) == len(items), "请逐项确认可售数量")
	stock := map[any]any{}
	for _, r := range returned {
		stock[r["skuId"]] = r["resalableQuantity"]
	}
	for _, i := range items {
		n := stock[i["skuId"]]
		require(n != nil && num(n) <= num(i["quantity"]), "可售数量必须在本次退货范围内")
		exec(q.tx, `UPDATE after_sale_item SET "resalableQuantity"=? WHERE "afterSaleId"=? AND "skuId"=?`, n, q.id, i["skuId"])
	}
	return "RECEIVE", 30
}

func (q *request) refund(p purchase, items []M, m M) (string, int, any) {
	s := p.sale
	conflict(p.transfer == nil, "转账订单不能模拟退款")
	p.funds()
	conflict(num(s["approvedAmountCents"]) > 0 && (num(s["type"]) != 10 || num(s["status"]) != 20), "退款前请先审核并确认退货结果")
	defaults(m, M{"amountCents": s["approvedAmountCents"], "result": "SUCCESS"})
	n := num(m["amountCents"])
	success := m["result"] == "SUCCESS"
	if num(s["status"]) == 50 {
		conflict(success && n == num(s["refundedAmountCents"]), "售后已退款")
		return "", 50, n
	}
	a := p.amounts(q.tx, items)
	limit := a.paid
	if a.before {
		limit = a.maximum
	}
	checkAmount(n, limit, a.full)
	require(n == num(s["approvedAmountCents"]) || strings.TrimSpace(str(m["remark"])) != "", "退款金额与审核金额不同，需填写原因")
	id := uuid()
	m["id"] = id
	m["afterSaleId"] = q.id
	insert(q.tx, "refund", m)
	insert(q.tx, "trade_notification", M{"eventId": "REFUND-" + id, "refundId": id, "result": m["result"]})
	if !success {
		return "REFUND_FAILED", 70, n
	}
	if a.before {
		changeStock(q.tx, items, nil, 1)
		for _, line := range items {
			exec(q.tx, `UPDATE order_item SET "canceledQuantity"=? WHERE "orderId"=? AND "skuId"=?`, line["quantity"], p.order["id"], line["skuId"])
		}
		if a.full {
			q.changeOrder(p.order["id"], M{"status": "CANCELED_PAYMENT", "cancelTime": time.Now().UTC(), "cancelReason": "REFUNDED"})
		}
	} else if num(s["type"]) == 10 {
		salable := []M{}
		for _, line := range items {
			if num(line["resalableQuantity"]) > 0 {
				salable = append(salable, M{"skuId": line["skuId"], "quantity": line["resalableQuantity"]})
			}
		}
		changeStock(q.tx, salable, nil, 1)
	}
	return "REFUND", 50, n
}

package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

var openSales = []int{10, 20, 30, 40, 70}

type purchase struct{ order, payment, transfer, sale M }

func (q *request) purchase(id string, admin, lock bool) purchase {
	o := q.order(id, admin, lock)
	p := find(q.tx, `SELECT "transactionId","amountCents","paidAt" FROM payment WHERE "orderId"=?`, id)
	t := find(q.tx, `SELECT t.*,i."userId",i.purpose FROM manual_transfer t LEFT JOIN trade_image i ON i.id=t."imageId" WHERE t."orderId"=?`, id)
	s := find(q.tx, `SELECT * FROM after_sale WHERE "orderId"=?`, id)
	return purchase{o, p, t, s}
}

func (p purchase) consistent() bool {
	o, t, pay := p.order, p.transfer, p.payment
	status := str(o["status"])
	unpaid := pay == nil && o["payTime"] == nil
	if t["imageId"] != nil {
		if t["userId"] != o["userId"] || t["purpose"] != "transfer" || t["submittedAt"] == nil {
			return false
		}
		if status == "PENDING_REVIEW" {
			return unpaid && t["reviewerId"] == nil && t["reviewedAt"] == nil
		}
		if t["reviewerId"] == nil || t["reviewerId"] == o["userId"] || t["reviewedAt"] == nil {
			return false
		}
		if status == "CANCELED_NOT_PAYMENT" {
			return unpaid && o["cancelReason"] == "TRANSFER_NOT_RECEIVED"
		}
		if !slices.Contains(paid, status) || t["reviewedAt"] != o["payTime"] {
			return false
		}
	} else if t != nil && (t["submittedAt"] != nil || t["reviewedAt"] != nil || t["reviewerId"] != nil || pay != nil) {
		return false
	}
	if status == "PENDING_PAYMENT" || status == "CANCELED_NOT_PAYMENT" || status == "PAYMENT_TIMEOUT" {
		return unpaid
	}
	return (slices.Contains(paid, status) || status == "CANCELED_PAYMENT" || status == "CANCELED_REJECTION") && pay["amountCents"] == o["totalPayAmountCents"] && strings.HasPrefix(str(pay["transactionId"]), "MANUAL-") == (t != nil) && pay["paidAt"] == o["payTime"]
}

func (p purchase) funds() {
	conflict(p.consistent(), "订单和支付记录不一致，请查单核对")
}

func (p purchase) open() bool { return slices.Contains(openSales, num(p.sale["status"])) }

func (p purchase) payable() {
	conflict(p.order["status"] == "PENDING_PAYMENT", "订单无法支付，请查单")
	conflict(time.Now().UnixMilli()-parseDate(p.order["createdAt"]).UnixMilli() <= 3600000, "订单已超过支付时限，已转账请联系商家")
	require(num(p.order["totalPayAmountCents"]) > 0, "订单金额异常")
}

func (q *request) changeOrder(id any, data M) {
	data["updatedAt"] = time.Now().UTC()
	update(q.tx, "order", data, id)
}

func (q *request) recordPayment(p purchase, now time.Time) {
	prefix := "MOCK-"
	if p.transfer != nil {
		prefix = "MANUAL-"
	}
	id := p.order["id"]
	txn := prefix + uuid()
	insert(q.tx, "payment", M{"orderId": id, "transactionId": txn, "amountCents": p.order["totalPayAmountCents"], "paidAt": now})
	if p.transfer == nil {
		insert(q.tx, "trade_notification", M{"eventId": txn, "paymentId": id, "result": "SUCCESS", "processedAt": now})
	}
	q.changeOrder(id, M{"status": "PENDING_DELIVERY", "payTime": now})
}

func (q *request) closeUnpaid(p purchase, reason string, now time.Time, timeout bool) {
	p.funds()
	id := p.order["id"]
	changeStock(q.tx, orderLines(q.tx, id), nil, 1)
	exec(q.tx, `UPDATE order_item SET "canceledQuantity"=quantity WHERE "orderId"=?`, id)
	status := "CANCELED_NOT_PAYMENT"
	if timeout {
		status = "PAYMENT_TIMEOUT"
	}
	q.changeOrder(id, M{"status": status, "cancelTime": now, "cancelReason": reason})
}

func (a *app) trade(r *gin.Engine) {
	buyer := func(method, path string, fn action) { a.handle(r, method, "orders/:id"+path, "user", fn) }
	buyer("GET", "/payment", func(q *request) any {
		p := q.purchase(q.id, false, false)
		result := pick(p.order, "status", "totalPayAmountCents", "payTime")
		result["orderId"] = q.id
		result["consistent"] = p.consistent()
		result["payment"] = p.payment
		if p.transfer != nil {
			result["manualTransfer"] = true
		}
		return result
	})
	buyer("GET", "/transfer-code", transferCode)
	buyer("POST", "/transfer", submitTransfer)
	if a.dev {
		buyer("POST", "/mock-pay", func(q *request) any {
			confirm := q.body("PaymentInput")["confirm"] == true
			p := q.purchase(q.id, false, true)
			p.funds()
			conflict(p.transfer == nil, "转账订单不能模拟支付")
			if p.payment != nil && confirm {
				return q.detail(false)
			}
			conflict(p.order["status"] == "PENDING_PAYMENT", "订单无法支付，请查单")
			if confirm {
				p.payable()
				q.recordPayment(p, time.Now().UTC())
			}
			return q.detail(false)
		})
	}
	buyer("POST", "/cancel", func(q *request) any {
		reason := str(q.body("Cancellation")["reason"])
		p := q.purchase(q.id, false, true)
		conflict(p.order["status"] == "PENDING_PAYMENT", "仅待支付订单可直接取消")
		q.closeUnpaid(p, reason, time.Now().UTC(), false)
		return q.detail(false)
	})
	buyer("DELETE", "", func(q *request) any {
		p := q.purchase(q.id, false, true)
		conflict(slices.Contains(closed, str(p.order["status"])), "仅已取消的订单可删除")
		p.funds()
		q.changeOrder(q.id, M{"deletedAt": time.Now().UTC()})
		return M{"count": 1}
	})
	buyer("POST", "/confirm", func(q *request) any {
		q.body("EmptyAction")
		p := q.purchase(q.id, false, true)
		conflict(p.order["status"] == "PENDING_RECEIPT" && !p.open(), "当前订单或售后状态不允许确认收货")
		p.funds()
		q.changeOrder(q.id, M{"status": "COMPLETE", "receiptTime": time.Now().UTC()})
		return q.detail(false)
	})
	buyer("POST", "/comments", rateOrder)
	a.handle(r, "POST", "admin/orders/:id/review-transfer", "admin", reviewTransfer)
	for _, op := range []string{"ship", "pickup", "logistics"} {
		method := "POST"
		if op == "logistics" {
			method = "PUT"
		}
		a.handle(r, method, "admin/orders/:id/"+op, "admin", func(q *request) any { return q.fulfill(op) })
	}
}

func (q *request) buyerTransfer(lock bool) purchase {
	if q.user["role"] == "admin" {
		fail(403, "请使用买家身份下单")
	}
	p := q.purchase(q.id, false, lock)
	p.funds()
	conflict(p.transfer != nil, "该订单不使用转账收款")
	return p
}

func transferCode(q *request) any {
	q.Header("Cache-Control", "private, no-store")
	p := q.buyerTransfer(false)
	p.payable()
	hash := p.transfer["codeHash"]
	var png []byte
	err := q.tx.Raw("SELECT png FROM transfer_code WHERE hash=?", hash).Row().Scan(&png)
	if err != sql.ErrNoRows {
		check(err)
	}
	conflict(err == nil && fmt.Sprintf("%x", sha256.Sum256(png)) == hash, "收款码异常，请联系商家核实，切勿重复转账")
	return M{"base64": base64.StdEncoding.EncodeToString(png)}
}

func submitTransfer(q *request) any {
	id := str(q.body("TransferProof")["imageId"])
	p := q.buyerTransfer(true)
	if p.transfer["imageId"] != id {
		p.payable()
		q.checkTrade(q.tx, q.uid, "transfer", []string{id})
		write(q.tx, "manual_transfer", M{"imageId": id, "submittedAt": time.Now().UTC()}, `"orderId"=?`, q.id)
		q.changeOrder(q.id, M{"status": "PENDING_REVIEW"})
	}
	return q.detail(false)
}

func reviewTransfer(q *request) any {
	received := q.body("TransferReview")["received"] == true
	p := q.purchase(q.id, true, true)
	if p.order["userId"] == q.uid {
		fail(403, "不能审核自己的订单")
	}
	p.funds()
	conflict(p.transfer["imageId"] != nil, "订单没有付款凭证")
	if p.transfer["reviewedAt"] != nil {
		conflict((p.payment != nil) == received, "订单已核款，请刷新")
		return q.detail(true)
	}
	conflict(p.order["status"] == "PENDING_REVIEW", "订单不在待核款状态")
	now := time.Now().UTC()
	if received {
		q.recordPayment(p, now)
	} else {
		q.closeUnpaid(p, "TRANSFER_NOT_RECEIVED", now, false)
	}
	write(q.tx, "manual_transfer", M{"reviewerId": q.uid, "reviewedAt": now}, `"orderId"=?`, q.id)
	return q.detail(true)
}

func (q *request) fulfill(op string) any {
	dto, status, delivery := "Logistics", "PENDING_DELIVERY", 1
	if op == "pickup" {
		dto = "Remark"
		delivery = 2
	}
	if op == "logistics" {
		status = "PENDING_RECEIPT"
	}
	m := q.body(dto)
	defaults(m, M{"remark": ""})
	p := q.purchase(q.id, true, true)
	conflict(p.order["status"] == status && num(p.order["deliveryType"]) == delivery, "订单状态或配送方式不允许此操作")
	conflict(op == "logistics" || !p.open(), "退款审核中，暂不能履约")
	p.funds()
	now := time.Now().UTC()
	m["operator"] = q.user["nickName"]
	m["updatedAt"] = iso(now)
	data := M{"status": "PENDING_RECEIPT", "logistics": m}
	if op != "logistics" {
		data["shippedTime"] = now
	}
	q.changeOrder(q.id, data)
	return q.detail(true)
}

func rateOrder(q *request) any {
	items := objects(q.body("CommentBatch")["items"])
	p := q.purchase(q.id, false, true)
	conflict(p.order["status"] == "COMPLETE" && p.order["isCommented"] == false, "该订单尚未完成或已评价")
	lines := slices.DeleteFunc(orderLines(q.tx, q.id), func(l M) bool { return num(l["fulfillQuantity"]) <= 0 })
	ratings := map[any]M{}
	images := []string{}
	for _, r := range items {
		ratings[r["skuId"]] = r
		images = append(images, texts(r["images"])...)
	}
	const invalidRatings = "请按本单实际履约的每个 SKU 提交一条评价"
	require(len(lines) == len(items), invalidRatings)
	for _, l := range lines {
		require(ratings[l["skuId"]] != nil, invalidRatings)
	}
	q.checkTrade(q.tx, q.uid, "comment", images)
	now := time.Now().UTC()
	for _, l := range lines {
		r := ratings[l["skuId"]]
		defaults(r, M{"commentContent": "", "isAnonymity": false})
		names := []string{}
		for _, s := range objects(l["specInfo"]) {
			if v := str(s["specValue"]); v != "" {
				names = append(names, v)
			}
		}
		specs := strings.Join(names, "，")
		goods := pick(l, "skuId", "spuId", "title", "thumb", "specInfo", "priceCents")
		goods["specs"] = specs
		resources := []M{}
		for _, src := range texts(r["images"]) {
			resources = append(resources, M{"type": "image", "src": src})
		}
		delete(r, "images")
		name, avatar := q.user["nickName"], q.user["avatarUrl"]
		if r["isAnonymity"] == true {
			name = "匿名用户"
			avatar = ""
		}
		defaults(r, M{"id": uuid(), "orderId": q.id, "uid": q.uid, "spuId": l["spuId"], "specs": specs, "userName": name, "userHeadUrl": avatar, "commentResources": resources, "goods": goods, "isAutoComment": false, "sellerReply": "", "createdAt": now, "updatedAt": now})
		insert(q.tx, "comments", r)
	}
	q.changeOrder(q.id, M{"isCommented": true})
	return M{"count": len(lines)}
}

package main

import (
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const application = `id,"nickName","avatarUrl",CASE WHEN upper("distributorStatus")='NONE' THEN 'none' ELSE upper("distributorStatus") END AS "distributorStatus","applicationId","appliedAt","reviewedAt","rejectReason"`

func mine(q *request) any {
	return one(q.tx, "SELECT "+application+`,"referrerId","referrerAt" FROM user_info WHERE id=?`, q.uid)
}

func (a *app) distribution(r *gin.Engine) {
	a.handle(r, "GET", "distribution/me", "user", mine)
	a.handle(r, "POST", "distribution/apply", "user", func(q *request) any {
		q.body("ApplicationBody")
		q.lockUser()
		current := mine(q).(M)
		switch current["distributorStatus"] {
		case "PENDING", "APPROVED":
			return current
		case "none", "REJECTED":
		default:
			fail(409, "分销状态异常")
		}
		now := time.Now().UTC()
		update(q.tx, "user_info", M{"distributorStatus": "PENDING", "applicationId": uuid(), "appliedAt": now, "reviewedAt": nil, "rejectReason": nil, "updatedAt": now}, q.uid)
		return mine(q)
	})
	if a.dev {
		a.handle(r, "PUT", "distribution/referrer", "user", func(q *request) any {
			id := q.body("Referral")["referrerId"]
			conflict(id != q.uid, "不能推荐自己")
			q.lockUser()
			ref := one(q.tx, "SELECT "+application+" FROM user_info WHERE id=? AND tenant=?", id, q.tenant)
			conflict(ref["distributorStatus"] == "APPROVED", "推荐人尚未通过审核")
			now := time.Now().UTC()
			update(q.tx, "user_info", M{"referrerId": id, "referrerAt": now, "updatedAt": now}, q.uid)
			return mine(q)
		})
	}
	a.handle(r, "GET", "admin/distributors", "admin", func(q *request) any {
		m := q.query("keyword", "status", "page", "pageSize")
		statuses := []string{"PENDING", "APPROVED", "REJECTED"}
		if m["status"] != nil && m["status"] != "ALL" {
			s := str(m["status"])
			require(slices.Contains(statuses, s), "分销状态无效")
			statuses = []string{s}
		}
		from := `FROM user_info WHERE tenant=? AND upper("distributorStatus") IN ?`
		args := []any{q.tenant, statuses}
		if kw := strings.TrimSpace(str(m["keyword"])); kw != "" {
			from += ` AND "nickName" ILIKE ?`
			args = append(args, like(kw))
		}
		return pagination(m, 20).selectRows(q.tx, application, from, `"appliedAt" DESC NULLS LAST,id`, args...)
	})
	a.handle(r, "POST", "admin/distributors/:id/review", "admin", func(q *request) any {
		m := q.body("Review")
		sql := "SELECT " + application + " FROM user_info WHERE id=? AND tenant=?"
		current := one(q.tx, sql+" FOR NO KEY UPDATE", q.id, q.tenant)
		conflict(current["distributorStatus"] == "PENDING" && current["applicationId"] == m["applicationId"], "申请已处理或已更新，请刷新")
		var reason any
		if m["status"] == "REJECTED" {
			reason = strings.TrimSpace(str(m["reason"]))
			if reason == "" {
				reason = "审核拒绝"
			}
		}
		now := time.Now().UTC()
		update(q.tx, "user_info", M{"distributorStatus": m["status"], "reviewedAt": now, "rejectReason": reason, "updatedAt": now}, q.id)
		return one(q.tx, sql, q.id, q.tenant)
	})
	a.handle(r, "GET", "admin/reports/distributors/:id/orders", "admin", func(q *request) any { return q.orderPage(true, true) })
	a.handle(r, "GET", "admin/reports/overview", "admin", func(q *request) any { return q.overview(time.Now().UTC()) })
}

func totals() M {
	return M{"orderCount": 0, "salesAmountCents": 0, "refundedAmountCents": 0, "netAmountCents": 0}
}

func addDaily(target, row M) {
	if target == nil {
		return
	}
	for _, k := range []string{"orderCount", "salesAmountCents", "refundedAmountCents"} {
		target[k] = num(target[k]) + num(row[k])
	}
	target["netAmountCents"] = num(target["salesAmountCents"]) - num(target["refundedAmountCents"])
}

func (q *request) overview(now time.Time) M {
	local := now.In(time.FixedZone("CST", 8*3600))
	month := time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, local.Location())
	monday := local.AddDate(0, 0, -(int(local.Weekday())+6)%7).Format(time.DateOnly)
	days, months := []M{}, []M{}
	byLabel := map[string]M{}
	for i := range 30 {
		label := local.AddDate(0, 0, -i).Format(time.DateOnly)
		entry := totals()
		entry["label"] = label
		days = append(days, entry)
		byLabel[label] = entry
	}
	for i := range 12 {
		label := month.AddDate(0, -i, 0).Format("2006-01")
		entry := totals()
		entry["label"] = label
		months = append(months, entry)
		byLabel[label] = entry
	}
	daySum, weekSum, monthSum := totals(), totals(), totals()
	for _, row := range rows(q.tx, `SELECT to_char(o."payTime"+interval '8 hours','YYYY-MM-DD') label,count(*) "orderCount",sum(o."totalPayAmountCents") "salesAmountCents",coalesce(sum(s."refundedAmountCents"),0) "refundedAmountCents" FROM "order" o JOIN user_info u ON u.id=o."userId" LEFT JOIN after_sale s ON s."orderId"=o.id WHERE u.tenant=? AND o."deletedAt" IS NULL AND o.status IN ? AND o."payTime" BETWEEN ? AND ? GROUP BY 1`, q.tenant, paid, month.AddDate(0, -11, 0).UTC(), now.UTC()) {
		label := str(row["label"])
		addDaily(byLabel[label], row)
		addDaily(byLabel[label[:7]], row)
		if label == days[0]["label"] {
			addDaily(daySum, row)
		}
		if label >= monday {
			addDaily(weekSum, row)
		}
		if label[:7] == months[0]["label"] {
			addDaily(monthSum, row)
		}
	}
	return M{"summary": M{"day": daySum, "week": weekSum, "month": monthSum}, "dayRows": days, "monthRows": months}
}

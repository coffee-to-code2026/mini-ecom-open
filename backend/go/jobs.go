package main

import (
	"context"
	"log/slog"
	"time"

	"gorm.io/gorm"
)

func (a *app) jobs(ctx context.Context, done chan struct{}) {
	defer close(done)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			a.scan(ctx, now.UTC().Truncate(time.Millisecond))
		}
	}
}

func (a *app) scan(ctx context.Context, now time.Time) (changed, failed int) {
	for _, timeout := range []bool{true, false} {
		func() {
			defer func() {
				if recover() != nil {
					failed++
					slog.Error("订单巡检失败")
				}
			}()
			last := ""
			for ctx.Err() == nil {
				sql := "SELECT o.id " + orderFrom + " AND o.id>?"
				args := []any{a.tenant, last}
				if timeout {
					sql += ` AND o.status='PENDING_PAYMENT' AND o."createdAt"<?`
					args = append(args, now.Add(-time.Hour))
				} else {
					sql += ` AND o.status='PENDING_RECEIPT' AND o."shippedTime"<? AND NOT EXISTS(SELECT 1 FROM after_sale s WHERE s."orderId"=o.id AND s.status IN ?)`
					args = append(args, now.Add(-240*time.Hour), openSales)
				}
				candidates := rows(a.db.WithContext(ctx), sql+" ORDER BY o.id LIMIT 20", args...)
				for _, row := range candidates {
					last = str(row["id"])
					if ctx.Err() != nil {
						return
					}
					ok, e := a.processDue(ctx, last, now)
					if e != nil {
						failed++
						slog.Error("订单巡检单笔失败", "orderId", last)
					} else if ok {
						changed++
					}
				}
				if len(candidates) < 20 {
					return
				}
			}
		}()
	}
	return changed, failed
}

func (a *app) processDue(ctx context.Context, id string, now time.Time) (changed bool, problem any) {
	defer func() { problem = recover() }()
	return transaction(a.db.WithContext(ctx), false, func(tx *gorm.DB) any {
		q := &request{app: a, tx: tx, id: id}
		p := q.purchase(id, true, true)
		o := p.order
		if o["status"] == "PENDING_PAYMENT" && parseDate(o["createdAt"]).Before(now.Add(-time.Hour)) {
			q.closeUnpaid(p, "PAYMENT_TIMEOUT", now, true)
			return true
		}
		if o["status"] == "PENDING_RECEIPT" && o["shippedTime"] != nil && !p.open() && parseDate(o["shippedTime"]).Before(now.Add(-240*time.Hour)) {
			p.funds()
			q.changeOrder(id, M{"status": "COMPLETE", "receiptTime": now})
			return true
		}
		return false
	}).(bool), nil
}

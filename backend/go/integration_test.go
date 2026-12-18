package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Run only in the temporary database and upload directory created by go.test.cjs.
func TestIntegration(t *testing.T) {
	c, e := loadConfig()
	if e != nil || os.Getenv("NODE_ENV") != "test" || !isolated.MatchString(c.schema) || os.Getenv("GO_TEST_SCHEMA") != c.schema {
		t.Fatal("请通过 test:go 创建隔离夹具")
	}
	db, e := connect(c)
	if e != nil {
		t.Fatal(e)
	}
	pool, _ := db.DB()
	defer pool.Close()
	a := &app{config: c, db: db}
	ctx := context.Background()
	if one(db, "SELECT current_schema() AS name")["name"] != c.schema {
		t.Fatal("测试 schema 不匹配")
	}
	t.Run("分页快照", func(t *testing.T) {
		transaction(db, true, func(tx *gorm.DB) any {
			before := total(tx, "FROM category1")
			id := uuid()
			exec(db, `INSERT INTO category1(id,code,name,thumbnail,"createdAt","updatedAt") VALUES(?,?,'test','',now(),now())`, id, id)
			defer exec(db, "DELETE FROM category1 WHERE id=?", id)
			if total(db, "FROM category1") != before+1 || len(rows(tx, "SELECT id FROM category1")) != before {
				t.Fatal("分页读取跨快照")
			}
			return nil
		})
	})
	t.Run("巡检与北京时间", func(t *testing.T) {
		now := time.Date(2025, 3, 31, 16, 0, 0, 0, time.UTC)
		for _, key := range []string{"expiry", "bad", "receipt"} {
			id := str(one(db, `SELECT id FROM "order" WHERE "submissionId"=?`, key)["id"])
			if key == "receipt" {
				exec(db, `UPDATE "order" SET "shippedTime"=?,"payTime"=? WHERE id=?`, now.Add(-240*time.Hour), now, id)
				exec(db, `UPDATE payment SET "paidAt"=? WHERE "orderId"=?`, now, id)
			} else {
				exec(db, `UPDATE "order" SET "createdAt"=? WHERE id=?`, now.Add(-time.Hour), id)
				if key == "bad" {
					exec(db, `UPDATE "order" SET "payTime"=? WHERE id=?`, now, id)
				}
			}
		}
		q := &request{app: a, tx: db}
		for _, at := range []time.Time{now.Add(-time.Millisecond), now} {
			report := q.overview(at)
			days := report["dayRows"].([]M)
			months := report["monthRows"].([]M)
			if len(days) != 30 || len(months) != 12 || days[0]["label"] != at.Add(8*time.Hour).Format(time.DateOnly) || num(days[0]["orderCount"]) != map[bool]int{false: 0, true: 1}[at.Equal(now)] {
				t.Fatal("北京时间报表边界错误")
			}
		}
		if changed, failed := a.scan(ctx, now); changed != 0 || failed != 0 {
			t.Fatalf("边界提前处理 %d %d", changed, failed)
		}
		later := now.Add(time.Millisecond)
		if changed, failed := a.scan(ctx, later); changed != 2 || failed != 1 {
			t.Fatalf("预期超时关单和自动收货各一次，异常一笔，实际 %d %d", changed, failed)
		}
		if changed, failed := a.scan(ctx, later); changed != 0 || failed != 1 {
			t.Fatal("巡检重放异常")
		}
		for key, status := range map[string]string{"expiry": "PAYMENT_TIMEOUT", "receipt": "COMPLETE", "bad": "PENDING_PAYMENT"} {
			if one(db, `SELECT status FROM "order" WHERE "submissionId"=?`, key)["status"] != status {
				t.Fatal(key)
			}
		}
	})
	t.Run("旧服务读取Go签发的会话", func(t *testing.T) {
		// Use the shared fixture secret with the same login path as production.
		a.secret = os.Getenv("JWT_SECRET")
		q := &request{app: a, tx: db}
		login := q.login("dev:buyer-a", "buyer", "买家甲")
		path := filepath.Join(c.uploads, "go-session")
		file, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if e != nil {
			t.Fatal(e)
		}
		defer file.Close()
		if _, e = file.WriteString(str(login["accessToken"])); e != nil {
			t.Fatal(e)
		}
	})
}

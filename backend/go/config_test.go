package main

import (
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	t.Run("分销申请标识", applicationIDs)
	t.Setenv("NODE_ENV", "test")
	t.Setenv("UPLOAD_DIR", "")
	base := "postgresql://db:5432/mini_ecom_test?schema="
	id := strings.Repeat("a", 32)
	for _, prefix := range []string{"catalog_", "shop_"} {
		t.Setenv("DATABASE_URL", base+prefix+id)
		c, e := loadConfig()
		if e != nil || c.port != 3102 || c.pg.RuntimeParams["search_path"] != `"`+prefix+id+`"` {
			t.Fatal(e)
		}
	}
	t.Setenv("PORT", "3100")
	if c, e := loadConfig(); e != nil || c.port != 3100 {
		t.Fatal(e)
	}
	for _, value := range []string{"public", "test_" + id, "catalog_" + id + "&schema=public", "shop_" + id + "&OPTIONS=x", "shop_" + id + "&Search_Path=x", "shop_" + id + "&Schema=public"} {
		t.Setenv("DATABASE_URL", base+value)
		if _, e := loadConfig(); e == nil {
			t.Fatal(value)
		}
	}
}

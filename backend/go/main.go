package main

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/swaggest/swgui/v5emb"
	"gorm.io/gorm"
)

//go:embed openapi.json
var spec []byte

type app struct {
	config
	db      *gorm.DB
	version string
}

func main() {
	if err := run(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

func run() error {
	testPort := flag.Bool("test-port", false, "隔离测试库使用动态端口")
	flag.Parse()
	c, err := loadConfig()
	if err != nil {
		return err
	}
	if *testPort {
		if !isolated.MatchString(c.schema) {
			return errors.New("动态端口仅限隔离测试")
		}
		c.host = "127.0.0.1"
		c.port = 0
	}
	version, err := mockVersion(c.mock)
	if err != nil {
		return err
	}
	db, err := connect(c)
	if err != nil {
		return err
	}
	pool, _ := db.DB()
	defer pool.Close()
	a := &app{c, db, version}
	server := &http.Server{Handler: a.router(), ReadHeaderTimeout: 10 * time.Second}
	listener, err := net.Listen("tcp", net.JoinHostPort(c.host, fmt.Sprint(c.port)))
	if err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	jobsDone := make(chan struct{})
	go a.jobs(ctx, jobsDone)
	defer func() { cancel(); <-jobsDone }()
	fmt.Println("http://" + listener.Addr().String())
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	shutdown, stop := context.WithTimeout(context.Background(), 8*time.Second)
	defer stop()
	return server.Shutdown(shutdown)
}

func mockVersion(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	count := 0
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".png") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return "", err
		}
		sum := sha256.Sum256(data)
		hash.Write([]byte(e.Name()))
		hash.Write(sum[:])
		count++
	}
	if count == 0 {
		return "", errors.New("MOCK_DIR 缺少 PNG")
	}
	return fmt.Sprintf("%x", hash.Sum(nil)[:8]), nil
}

func (a *app) router() *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.RedirectTrailingSlash = false
	r.Use(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/api/v1/") {
			c.Header("X-Mock-Assets-Version", a.version)
		}
		defer func() {
			if v := recover(); v != nil {
				apiError(c, v)
			}
		}()
		c.Next()
	})
	r.NoRoute(func(c *gin.Context) { fail(404, "接口不存在") })
	for _, prefix := range []string{"/assets/mock/*path", "/uploads/*path"} {
		r.GET(prefix, a.static)
		r.HEAD(prefix, a.static)
	}
	a.catalog(r)
	a.auth(r)
	a.buyer(r)
	a.admin(r)
	a.files(r)
	a.orders(r)
	a.distribution(r)
	a.trade(r)
	a.sales(r)
	a.docs(r)
	return r
}

func (a *app) docs(r *gin.Engine) {
	var doc map[string]any
	if err := json.Unmarshal(spec, &doc); err != nil {
		panic(err)
	}
	paths := doc["paths"].(map[string]any)
	routes := map[string]bool{}
	param := regexp.MustCompile(`:([A-Za-z0-9_]+)`)
	for _, route := range r.Routes() {
		routes[strings.ToLower(route.Method)+param.ReplaceAllString(route.Path, "{$1}")] = true
	}
	for path, ops := range paths {
		methods := ops.(map[string]any)
		for method := range methods {
			if !routes[method+path] {
				delete(methods, method)
			}
		}
		if len(methods) == 0 {
			delete(paths, path)
		}
	}
	if !a.dev {
		doc["info"].(map[string]any)["description"] = "价格单位为分，图片路径相对于本站。"
	}
	r.GET("/docs-json", func(c *gin.Context) { c.JSON(200, doc) })
	ui := v5emb.New("极简电商 · 本地商城", "/docs-json", "/docs/")
	r.GET("/docs", func(c *gin.Context) { c.Redirect(302, "/docs/") })
	r.GET("/docs/*asset", gin.WrapH(ui))
}

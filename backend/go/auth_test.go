package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type upstream func(*http.Request) (*http.Response, error)

func wechatErrors(t *testing.T) {
	for _, tc := range []struct {
		status        int
		body, message string
	}{
		{503, "", "微信登录服务返回 HTTP 503"},
		{200, `{"errcode":-1}`, "微信登录服务返回异常，错误码 -1"},
		{200, `{}`, "微信登录服务返回异常，错误码 未知"},
	} {
		t.Run(tc.message, func(t *testing.T) {
			defer func() {
				if got := recover(); got != (failure{502, tc.message}) {
					t.Fatalf("unexpected failure: %v", got)
				}
			}()
			(config{appID: "fixture", appSecret: "fixture"}).exchange("code", upstream(func(*http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: tc.status, Body: io.NopCloser(strings.NewReader(tc.body))}, nil
			}))
		})
	}
}

func applicationIDs(t *testing.T) {
	for _, id := range []string{uuid(), "00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff"} {
		if !applicationID.MatchString(id) {
			t.Fatal("合法申请ID被拒绝")
		}
	}
	if applicationID.MatchString("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa") {
		t.Fatal("非法 UUID 版本")
	}
}

func (f upstream) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestWechat(t *testing.T) {
	t.Run("上游错误", wechatErrors)
	for _, tc := range []struct {
		body   string
		status int
	}{{`{"openid":"fixture"}`, 200}, {`{"errcode":40029}`, 401}, {`{"errcode":40163}`, 401}, {`{"errcode":-1}`, 502}, {"redirect", 502}, {"timeout", 502}} {
		t.Run(tc.body, func(t *testing.T) {
			calls := 0
			defer func() {
				status := 200
				if v := recover(); v != nil {
					status = v.(failure).status
				}
				if status != tc.status || calls != 1 {
					t.Fatalf("status %d, calls %d", status, calls)
				}
			}()
			got := (config{appID: "fixture", appSecret: "fixture"}).exchange("test", upstream(func(r *http.Request) (*http.Response, error) {
				calls++
				deadline, _ := r.Context().Deadline()
				if time.Until(deadline) < 7*time.Second || time.Until(deadline) > 8*time.Second || r.URL.Query().Get("js_code") != "test" {
					t.Fatal("换码请求或超时无效")
				}
				if tc.body == "timeout" {
					return nil, context.DeadlineExceeded
				}
				res := &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(tc.body))}
				if tc.body == "redirect" {
					res.StatusCode = 302
					res.Header.Set("Location", "https://example.invalid/")
				}
				return res, nil
			}))
			if got != "fixture" {
				t.Fatal("身份不匹配")
			}
		})
	}
}

func TestAccessTokenLifetime(t *testing.T) {
	for _, tc := range []struct {
		name     string
		lifetime time.Duration
		seconds  float64
	}{
		{"微信", wechatAccessTokenLifetime, 7200},
		{"开发", defaultAccessTokenLifetime, 3600},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := &request{app: &app{config: config{secret: "fixture"}}}
			signed := q.signAccessToken("user", tc.lifetime)
			token, err := jwt.Parse(signed, func(*jwt.Token) (any, error) { return []byte(q.secret), nil }, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
			if err != nil || !token.Valid {
				t.Fatalf("签发凭证无效: %v", err)
			}
			claims := token.Claims.(jwt.MapClaims)
			if claims["exp"].(float64)-claims["iat"].(float64) != tc.seconds {
				t.Fatalf("有效期应为 %v 秒，实际 exp=%v iat=%v", tc.seconds, claims["exp"], claims["iat"])
			}
		})
	}
}

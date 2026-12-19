package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

const profile = `id,"nickName",gender,"avatarUrl","phoneNumber",role,"distributorStatus"`

const (
	defaultAccessTokenLifetime = time.Hour
	wechatAccessTokenLifetime  = 2 * time.Hour
)

func (a *app) auth(r *gin.Engine) {
	if a.dev {
		a.handle(r, "POST", "auth/dev-login", "", func(q *request) any {
			account := str(q.body("DevLogin")["account"])
			role := "buyer"
			if account == "manager" {
				role = "admin"
			}
			return q.login("dev:"+account, role, map[string]string{"manager": "店长", "buyer-a": "买家甲", "buyer-b": "买家乙"}[account])
		})
	}
	a.handle(r, "POST", "auth/wechat", "", func(q *request) any {
		code := str(q.body("WechatLogin")["code"])
		openid := q.exchange(code, http.DefaultTransport)
		return q.loginFor("wx:"+q.appID+":"+openid, "buyer", "微信用户", wechatAccessTokenLifetime)
	})
}

func (c config) exchange(code string, transport http.RoundTripper) string {
	if c.appID == "" || c.appSecret == "" {
		fail(503, "微信登录未配置")
	}
	client := http.Client{Transport: transport, Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	query := url.Values{"appid": {c.appID}, "secret": {c.appSecret}, "js_code": {code}, "grant_type": {"authorization_code"}}
	response, err := client.Get("https://api.weixin.qq.com/sns/jscode2session?" + query.Encode())
	if err != nil {
		fail(502, "微信登录服务请求失败")
	}
	defer response.Body.Close()
	var result struct {
		Openid  string
		Errcode *int
	}
	if response.StatusCode/100 == 3 && response.Header.Get("Location") != "" {
		fail(502, "微信登录服务请求失败")
	}
	if response.StatusCode/100 != 2 {
		fail(502, "微信登录服务返回 HTTP "+strconv.Itoa(response.StatusCode))
	}
	if json.NewDecoder(response.Body).Decode(&result) != nil {
		fail(502, "微信登录服务请求失败")
	}
	codeText := "未知"
	if result.Errcode != nil {
		codeText = strconv.Itoa(*result.Errcode)
		if *result.Errcode == 40029 || *result.Errcode == 40163 {
			fail(401, "微信登录码无效或已使用")
		}
	}
	if (result.Errcode != nil && *result.Errcode != 0) || result.Openid == "" {
		fail(502, "微信登录服务返回异常，错误码 "+codeText)
	}
	return result.Openid
}

func (q *request) login(identity, role, nickname string) M {
	return q.loginFor(identity, role, nickname, defaultAccessTokenLifetime)
}

func (q *request) loginFor(identity, role, nickname string, lifetime time.Duration) M {
	exec(q.tx, `INSERT INTO user_info(id,tenant,identity,role,"nickName","updatedAt") VALUES(?,?,?,?,?,now()) ON CONFLICT(tenant,identity) DO UPDATE SET "updatedAt"=now()`, uuid(), q.tenant, identity, role, nickname)
	user := one(q.tx, "SELECT "+profile+" FROM user_info WHERE tenant=? AND identity=?", q.tenant, identity)
	signed := q.signAccessToken(str(user["id"]), lifetime)
	return M{"tenant": q.tenant, "accessToken": signed, "user": user}
}

func (q *request) signAccessToken(userID string, lifetime time.Duration) string {
	now := time.Now().Unix()
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"tenant": q.tenant, "sub": userID, "jti": uuid(), "iat": now, "exp": now + int64(lifetime/time.Second)})
	signed, e := token.SignedString([]byte(q.secret))
	check(e)
	return signed
}

func (q *request) authenticate(access string) {
	auth := strings.Split(q.GetHeader("Authorization"), " ")
	if len(auth) != 2 || !strings.EqualFold(auth[0], "Bearer") || auth[1] == "" {
		fail(401, "请登录")
	}
	claims := jwt.MapClaims{}
	_, e := jwt.ParseWithClaims(auth[1], claims, func(*jwt.Token) (any, error) { return []byte(q.secret), nil }, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	q.uid = str(claims["sub"])
	if e != nil || claims["tenant"] != q.tenant || q.uid == "" || claims["exp"] != float64(num(claims["exp"])) {
		fail(401, "登录已失效")
	}
	q.user = find(q.tx, "SELECT "+profile+" FROM user_info WHERE id=? AND tenant=?", q.uid, q.tenant)
	if q.user == nil {
		fail(401, "用户不存在")
	}
	if access == "admin" && q.user["role"] != "admin" {
		fail(403, "需要店长权限")
	}
}

func (q *request) lockUser() {
	one(q.tx, "SELECT id FROM user_info WHERE id=? FOR NO KEY UPDATE", q.uid)
}

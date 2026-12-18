package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const maxBytes = 5 << 20

func (a *app) files(r *gin.Engine) {
	a.handle(r, "POST", "files/:purpose", "user", upload)
	for _, purpose := range []string{"evidence", "transfer"} {
		a.handle(r, "GET", "files/"+purpose+"/:id", "user", func(q *request) any {
			q.Header("Cache-Control", "private, no-store")
			sql := `SELECT f.path,f."mimeType" FROM trade_image f JOIN user_info u ON u.id=f."userId" WHERE f.id=? AND f.purpose=? AND u.tenant=?`
			args := []any{q.id, purpose, q.tenant}
			if q.user["role"] != "admin" {
				sql += ` AND f."userId"=?`
				args = append(args, q.uid)
			} else if purpose == "transfer" {
				sql += ` AND EXISTS (SELECT 1 FROM manual_transfer t JOIN "order" o ON o.id=t."orderId" JOIN user_info b ON b.id=o."userId" WHERE t."imageId"=f.id AND b.tenant=u.tenant)`
			}
			file := one(q.tx, sql, args...)
			f, e := os.OpenInRoot(q.uploads, str(file["path"]))
			if os.IsNotExist(e) {
				fail(404, "凭证图片不存在")
			}
			check(e)
			defer f.Close()
			data, e := io.ReadAll(f)
			check(e)
			return M{"mimeType": file["mimeType"], "base64": base64.StdEncoding.EncodeToString(data)}
		})
	}
}

func upload(q *request) any {
	purpose := q.Param("purpose")
	require(slices.Contains([]string{"avatar", "catalog", "comment", "evidence", "transfer"}, purpose), "未知图片用途")
	if purpose == "catalog" && q.user["role"] != "admin" {
		fail(403, "需要店长权限")
	}
	reader, e := q.Request.MultipartReader()
	require(e == nil, "请上传图片")
	part, e := reader.NextPart()
	require(e == nil && part.FormName() == "file" && part.FileName() != "", "请上传一张图片")
	data, e := io.ReadAll(io.LimitReader(part, maxBytes+1))
	require(e == nil, "图片读取失败")
	if len(data) > maxBytes {
		fail(413, "图片不能超过 5 MiB")
	}
	_, e = reader.NextPart()
	require(e == io.EOF, "请上传一张图片")
	mime := http.DetectContentType(data)
	require(slices.Contains([]string{"image/png", "image/jpeg", "image/webp"}, mime), "请上传 PNG、JPEG 或 WebP 图片")
	dir := purpose
	if purpose == "avatar" {
		dir += "/" + q.uid
	}
	id := uuid()
	key := dir + "/" + id + "." + strings.TrimPrefix(mime, "image/")
	path := filepath.Join(q.uploads, key)
	check(os.MkdirAll(filepath.Dir(path), 0700))
	f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	check(e)
	q.pendingFile = path
	_, e = f.Write(data)
	closeErr := f.Close()
	check(e)
	check(closeErr)
	if purpose == "comment" || purpose == "transfer" || purpose == "evidence" {
		insert(q.tx, "trade_image", M{"id": id, "userId": q.uid, "purpose": purpose, "path": key, "mimeType": mime})
	}
	if purpose == "transfer" || purpose == "evidence" {
		return M{"key": id, "url": "/api/v1/files/" + purpose + "/" + id}
	}
	return M{"key": key, "url": "/uploads/" + key}
}

func requireFile(path string) {
	info, e := os.Stat(path)
	if os.IsNotExist(e) {
		fail(400, "图片不存在")
	}
	check(e)
	require(info.Mode().IsRegular(), "图片不存在")
}

func (q *request) checkImage(path, owner string) {
	require(publicPath.MatchString(path) && !strings.HasPrefix(path, "/uploads/comment/"), "图片路径无效")
	if strings.HasPrefix(path, "/assets/") {
		requireFile(filepath.Join(q.mock, filepath.Base(path)))
		return
	}
	folder := "catalog"
	if owner != "" {
		folder = "avatar/" + owner
	}
	if !strings.HasPrefix(path, "/uploads/"+folder+"/") {
		fail(403, "图片用途或归属不匹配")
	}
	requireFile(filepath.Join(q.uploads, strings.TrimPrefix(path, "/uploads/")))
}

func (a *app) checkTrade(tx *gorm.DB, userID, purpose string, images []string) {
	if len(images) == 0 {
		return
	}
	field := "id"
	keys := map[string]bool{}
	for _, s := range images {
		if purpose == "comment" {
			field = "path"
			if !strings.HasPrefix(s, "/uploads/comment/") {
				fail(404, "图片不存在或用途不符")
			}
			s = strings.TrimPrefix(s, "/uploads/")
		}
		keys[s] = true
	}
	values := []string{}
	for k := range keys {
		values = append(values, k)
	}
	files := rows(tx, `SELECT f.* FROM trade_image f JOIN user_info u ON u.id=f."userId" WHERE u.tenant=? AND f."userId"=? AND purpose=? AND f.`+field+" IN ?", a.tenant, userID, purpose, values)
	if len(files) != len(keys) {
		fail(404, "图片不存在或用途不符")
	}
	for _, file := range files {
		conflict(file["afterSaleId"] == nil, "凭证已绑定其他售后")
		requireFile(filepath.Join(a.uploads, str(file["path"])))
	}
}

func validPNG(data []byte) bool {
	if !bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		return false
	}
	hasData := false
	for pos := 8; pos+12 <= len(data); {
		size := int(binary.BigEndian.Uint32(data[pos:]))
		end := pos + 8 + size
		if end+4 > len(data) || crc32.ChecksumIEEE(data[pos+4:end]) != binary.BigEndian.Uint32(data[end:]) {
			return false
		}
		kind := string(data[pos+4 : pos+8])
		if pos == 8 && (kind != "IHDR" || size != 13) {
			return false
		}
		if kind == "IDAT" && size > 0 {
			hasData = true
		}
		if kind == "IEND" {
			return hasData && size == 0 && end+4 == len(data)
		}
		pos = end + 4
	}
	return false
}

func snapshotTransferCode(tx *gorm.DB, uploads string) string {
	f, e := os.Open(filepath.Join(uploads, "transfer.png"))
	if os.IsNotExist(e) {
		return ""
	}
	check(e)
	defer f.Close()
	info, e := f.Stat()
	check(e)
	conflict(info.Mode().IsRegular() && info.Size() <= maxBytes, "收款码须为不超过 5 MiB 的 PNG 文件")
	data, e := io.ReadAll(io.LimitReader(f, maxBytes+1))
	check(e)
	conflict(len(data) <= maxBytes && validPNG(data), "收款码图片无效，请联系商家")
	hash := fmt.Sprintf("%x", sha256.Sum256(data))
	exec(tx, "INSERT INTO transfer_code(hash,png) VALUES(?,?) ON CONFLICT DO NOTHING", hash, data)
	return hash
}

package main

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Private fields stay out of both the HTTP and WebSocket snapshots.
type credential struct{ salt, hash string }

func derive(password, salt string) (string, error) {
	key, err := pbkdf2.Key(sha256.New, password, []byte(salt), 600000, 32)
	return hex.EncodeToString(key), err
}

func findChannel(list []channel, id int) *channel {
	for i := range list {
		if list[i].ID == id {
			return &list[i]
		}
	}
	return nil
}

func resolveAccess(list []channel) error {
	for i := range list {
		c := &list[i]
		if c.PasswordInherited && c.Parent == 0 {
			return errors.New("移到顶级前请先取消频道密码继承")
		}
		source := c
		for depth := 0; source.PasswordInherited; depth++ {
			source = findChannel(list, source.Parent)
			if source == nil || depth >= len(list) {
				return errors.New("频道密码继承关系异常")
			}
		}
		c.source = source.ID
		c.Locked = source.secret.hash != ""
	}
	return nil
}

func (a *app) loadAccess() error {
	_, err := a.db.Exec(`CREATE TABLE IF NOT EXISTS channel_access(id INTEGER PRIMARY KEY, inherited INTEGER NOT NULL,salt TEXT NOT NULL, verifier TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS channel_grants(digest BLOB PRIMARY KEY, source INTEGER NOT NULL, expires INTEGER NOT NULL);`)
	if err != nil {
		return err
	}
	rows, err := a.db.Query("SELECT id,inherited,salt,verifier FROM channel_access")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int
		var inherit bool
		var sec credential
		if err := rows.Scan(&id, &inherit, &sec.salt, &sec.hash); err != nil {
			return err
		}
		c := findChannel(a.channels, id)
		if c == nil || id == 1 || (inherit && (c.Parent == 0 || sec != (credential{}))) || (!inherit && (len(sec.hash) != 64 || len(sec.salt) != 48)) {
			return errors.New("频道密码配置异常")
		}
		c.PasswordInherited, c.secret = inherit, sec
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return resolveAccess(a.channels)
}

// Release the app mutex during the expensive KDF. Revalidate before using its result.
var passwordWorkers = make(chan struct{}, 2)

func (a *app) compute(w http.ResponseWriter, key string, s *session, password, salt string) (string, bool) {
	select {
	case passwordWorkers <- struct{}{}:
	default:
		http.Error(w, "请稍后重试", 429)
		return "", false
	}
	a.Unlock()
	hash, err := derive(password, salt)
	<-passwordWorkers
	a.Lock()
	if err != nil || a.sessions[key] != s || time.Since(s.seen) >= 45*time.Second {
		http.Error(w, "请重新加入", 401)
		return "", false
	}
	return hash, true
}

func (a *app) configureAccess(w http.ResponseWriter, key string, s *session, id int, action, password string) bool {
	if s == nil || !s.Admin {
		http.Error(w, "需要管理员权限", 403)
		return false
	}
	c := findChannel(a.channels, id)
	if c == nil || id == 1 {
		http.Error(w, "请选择大厅以外的频道", 400)
		return false
	}
	var sec credential
	switch action {
	case "set":
		if strings.TrimSpace(password) == "" || len(password) > 512 {
			http.Error(w, "密码不能为空或超过 512 字节", 400)
			return false
		}
		sec.salt = randomID()
		before := *c
		var ok bool
		sec.hash, ok = a.compute(w, key, s, password, sec.salt)
		if !ok {
			return false
		}
		if cur := findChannel(a.channels, id); cur == nil || *cur != before {
			http.Error(w, "频道已变化，请重试", 409)
			return false
		}
	case "inherit":
		if c.Parent == 0 {
			http.Error(w, "顶级频道不能继承", 400)
			return false
		}
	case "clear":
	default:
		http.Error(w, "未知密码操作", 400)
		return false
	}
	list := slices.Clone(a.channels)
	next := findChannel(list, id)
	next.secret, next.PasswordInherited = sec, action == "inherit"
	if resolveAccess(list) != nil {
		http.Error(w, "频道层级异常", 409)
		return false
	}
	if err := a.storeAccess(*next); err != nil {
		http.Error(w, "保存频道密码失败", 500)
		return false
	}
	a.channels = list
	return true
}

func (a *app) storeAccess(c channel) error {
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("DELETE FROM channel_grants WHERE source=?", c.ID); err != nil {
		return err
	}
	if _, err = tx.Exec("DELETE FROM channel_access WHERE id=?", c.ID); err != nil {
		return err
	}
	if c.PasswordInherited || c.Locked {
		if _, err = tx.Exec("INSERT INTO channel_access VALUES(?,?,?,?)", c.ID, c.PasswordInherited, c.secret.salt, c.secret.hash); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (a *app) authorizeSwitch(w http.ResponseWriter, r *http.Request, key string, s *session, id int, password string, remember bool) bool {
	c := findChannel(a.channels, id)
	if !c.Locked || s.Admin || s.Channel == id {
		return true
	}
	source := c.source
	name := "qz_access_" + strconv.Itoa(source)
	if cookie, err := r.Cookie(name); err == nil {
		digest := sha256.Sum256([]byte(cookie.Value))
		var one int
		if a.db.QueryRow("SELECT 1 FROM channel_grants WHERE digest=? AND source=? AND expires>?", digest[:], source, time.Now().Unix()).Scan(&one) == nil {
			return true
		}
	}
	if password == "" {
		http.Error(w, "请输入频道密码", 403)
		return false
	}
	if time.Since(s.passwordWindow) >= time.Minute {
		s.passwordWindow = time.Now()
		s.passwordAttempts = 0
	}
	if s.passwordAttempts >= 5 {
		http.Error(w, "尝试次数过多，请稍后重试", 429)
		return false
	}
	s.passwordAttempts++
	sec := findChannel(a.channels, source).secret
	epoch := s.epoch
	hash, ok := a.compute(w, key, s, password, sec.salt)
	if !ok {
		return false
	}
	current := findChannel(a.channels, id)
	if current == nil || current.source != source || findChannel(a.channels, source).secret != sec || s.epoch != epoch {
		http.Error(w, "频道已变化，请重试", 409)
		return false
	}
	if subtle.ConstantTimeCompare([]byte(hash), []byte(sec.hash)) != 1 {
		http.Error(w, "频道密码错误", 403)
		return false
	}
	s.passwordAttempts = 0
	if remember {
		raw := randomID()
		digest := sha256.Sum256([]byte(raw))
		const lifetime = 180 * 24 * 60 * 60
		now := time.Now().Unix()
		_, err := a.db.Exec("DELETE FROM channel_grants WHERE expires<=?", now)
		if err == nil {
			_, err = a.db.Exec("INSERT INTO channel_grants VALUES(?,?,?)", digest[:], source, now+lifetime)
		}
		if err != nil {
			http.Error(w, "保存频道授权失败", 500)
			return false
		}
		http.SetCookie(w, &http.Cookie{Name: name, Value: raw, Path: "/api/switch", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: lifetime})
	}
	return true
}

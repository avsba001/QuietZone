package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"net/http"
	"time"
)

const (
	rememberCookieName = "qz_remember"
	rememberLifetime   = 30 * 24 * 60 * 60 // seconds; persistent browser login
)

// loginCredential binds a remembered login to the current admin/pin config so
// changing the admin password or guest PIN revokes older remembered logins.
func (a *app) loginCredential(admin bool) string {
	h := sha256.New()
	if admin {
		h.Write([]byte("admin\x00"))
		h.Write([]byte(a.admin))
	} else {
		h.Write([]byte("guest\x00"))
		h.Write([]byte(a.pin))
	}
	return hex.EncodeToString(h.Sum(nil))
}

func rememberCookieValue(r *http.Request) string {
	if c, err := r.Cookie(rememberCookieName); err == nil {
		return c.Value
	}
	return ""
}

func setRememberCookie(w http.ResponseWriter, r *http.Request, raw string) {
	http.SetCookie(w, &http.Cookie{
		Name: rememberCookieName, Value: raw, Path: "/",
		HttpOnly: true, Secure: requestIsSecure(r), SameSite: http.SameSiteStrictMode,
		MaxAge: rememberLifetime, Expires: time.Now().Add(rememberLifetime * time.Second),
	})
}

func clearRememberCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: rememberCookieName, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: requestIsSecure(r), SameSite: http.SameSiteStrictMode,
	})
}

func (a *app) deleteRememberToken(raw string) {
	if raw == "" {
		return
	}
	digest := sha256.Sum256([]byte(raw))
	_, _ = a.db.Exec("DELETE FROM login_tokens WHERE digest=?", digest[:])
}

// createRememberLogin stores a new 30-day remembered login and returns the
// opaque cookie value. Only its SHA-256 digest is persisted.
func (a *app) createRememberLogin(s *session, now time.Time) (string, error) {
	nowUnix := now.Unix()
	if _, err := a.db.Exec("DELETE FROM login_tokens WHERE expires<=?", nowUnix); err != nil {
		return "", err
	}
	raw := randomID()
	digest := sha256.Sum256([]byte(raw))
	expires := now.Add(rememberLifetime * time.Second).Unix()
	if _, err := a.db.Exec(
		"INSERT INTO login_tokens(digest, member_id, name, admin, pref, credential, expires) VALUES(?,?,?,?,?,?,?)",
		digest[:], s.ID, s.Name, boolInt(s.Admin), s.Pref, a.loginCredential(s.Admin), expires,
	); err != nil {
		return "", err
	}
	return raw, nil
}

func boolInt(value bool) int {
	if value {
		return 1
	}
	return 0
}

// restoreRememberLogin creates (or adopts) an in-memory presence session from
// a valid 30-day login cookie. It is only called for the initial /api/tree
// snapshot, before a page reconnects its events socket and voice session.
func (a *app) restoreRememberLogin(w http.ResponseWriter, r *http.Request, now time.Time) (string, *session, bool) {
	raw := rememberCookieValue(r)
	if raw == "" {
		return "", nil, false
	}
	digest := sha256.Sum256([]byte(raw))
	var memberID, name, pref, credential string
	var admin int
	var expires int64
	err := a.db.QueryRow(
		"SELECT member_id, name, admin, pref, credential, expires FROM login_tokens WHERE digest=?", digest[:],
	).Scan(&memberID, &name, &admin, &pref, &credential, &expires)
	if err != nil {
		if err != sql.ErrNoRows {
			return "", nil, false
		}
		a.deleteRememberToken(raw)
		clearRememberCookie(w, r)
		return "", nil, false
	}
	if expires <= now.Unix() {
		a.deleteRememberToken(raw)
		clearRememberCookie(w, r)
		return "", nil, false
	}
	expected := a.loginCredential(admin != 0)
	if subtle.ConstantTimeCompare([]byte(credential), []byte(expected)) != 1 {
		a.deleteRememberToken(raw)
		clearRememberCookie(w, r)
		return "", nil, false
	}
	for key, existing := range a.sessions {
		if existing.ID == memberID {
			existing.seen = now
			setSessionCookie(w, r, key)
			return key, existing, true
		}
	}
	if len(a.sessions) >= a.maxUsers {
		// Keep the remembered cookie so reopening can succeed once a slot is free.
		return "", nil, false
	}
	key := randomID()
	restored := &session{
		member: member{ID: memberID, Name: name, Channel: 1, Admin: admin != 0},
		seen:   now,
	}
	restored.Pref = pref
	restored.mobile = isMobile(r.UserAgent())
	a.sessions[key] = restored
	setSessionCookie(w, r, key)
	return key, restored, true
}

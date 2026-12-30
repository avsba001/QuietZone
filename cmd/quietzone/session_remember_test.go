package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func rememberJoinBody(t *testing.T, a *app, name string, remember bool) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{
		"name": name, "password": a.admin, "pref": strings.Repeat("a", 32), "remember": remember,
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}

func rememberJoin(t *testing.T, a *app, name string, remember bool) (token string, sessionCookie, rememberCookie *http.Cookie, response []*http.Cookie) {
	t.Helper()
	w := sessionCookieCall(t, a, http.MethodPost, "https://example.test/api/join", rememberJoinBody(t, a, name, remember))
	if w.Code != http.StatusOK {
		t.Fatalf("remember join: got %d: %s", w.Code, w.Body.String())
	}
	var joined struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &joined); err != nil {
		t.Fatal(err)
	}
	return joined.Token, responseCookie(w, sessionCookieName), responseCookie(w, rememberCookieName), w.Result().Cookies()
}

type rememberSnapshot struct {
	Self    string `json:"self"`
	Members []struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Admin bool   `json:"admin"`
	} `json:"members"`
}

func treeSnapshot(t *testing.T, w interface{ BodyBytes() []byte }) rememberSnapshot {
	t.Helper()
	var snapshot rememberSnapshot
	if err := json.Unmarshal(w.BodyBytes(), &snapshot); err != nil {
		t.Fatal(err)
	}
	return snapshot
}

// recorderSnapshot is a tiny adapter so tests can decode a recorder body.
type recorderSnapshot struct {
	body []byte
}

func (r recorderSnapshot) BodyBytes() []byte { return r.body }

func TestRememberLoginSurvivesSessionExpiryAndServerRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.sqlite")
	admin := randomID()
	open := func() (*app, *sql.DB) {
		db, err := sql.Open("sqlite", path)
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		a, err := setup(db, admin)
		if err != nil {
			t.Fatal(err)
		}
		return a, db
	}
	a, db := open()
	token, sessionCookie, remember, all := rememberJoin(t, a, "Remember User", true)
	if sessionCookie == nil || sessionCookie.MaxAge != 0 {
		t.Fatalf("expected session cookie, got %+v", sessionCookie)
	}
	if remember == nil || remember.MaxAge != rememberLifetime || !remember.HttpOnly || !remember.Secure || remember.SameSite != http.SameSiteStrictMode || remember.Path != "/" {
		t.Fatalf("unexpected remember cookie flags: %+v", remember)
	}
	if remaining := time.Until(remember.Expires); remaining < 29*24*time.Hour {
		t.Fatalf("remember cookie expires too soon: %v", remaining)
	}
	if remember.Value == token {
		t.Fatal("remember token reused the session token")
	}
	idBefore := a.sessions[token].ID
	if a.sessions[token].Pref != strings.Repeat("a", 32) || !a.sessions[token].Admin {
		t.Fatal("remember profile was not captured at login")
	}

	// The short-lived presence session expires while the browser still has both
	// cookies. GET /api/tree must recreate the same member from qz_remember.
	a.Lock()
	a.sessions[token].seen = time.Now().Add(-time.Minute)
	a.Unlock()
	w := sessionCookieCall(t, a, http.MethodGet, "https://example.test/api/tree", "", sessionCookie, remember)
	if w.Code != http.StatusOK {
		t.Fatalf("tree after expiry: got %d: %s", w.Code, w.Body.String())
	}
	snapshot := treeSnapshot(t, recorderSnapshot{w.Body.Bytes()})
	if snapshot.Self != idBefore {
		t.Fatalf("remember did not restore member id: got %q want %q", snapshot.Self, idBefore)
	}
	renewed := responseCookie(w, sessionCookieName)
	if renewed == nil || renewed.Value == sessionCookie.Value || renewed.Value == "" {
		t.Fatalf("remember restore did not issue a fresh session cookie: %+v", renewed)
	}
	restored := a.sessions[renewed.Value]
	if restored == nil || restored.ID != idBefore || restored.Name != "Remember User" || !restored.Admin || restored.Pref != strings.Repeat("a", 32) {
		t.Fatalf("restored session lost identity/profile: %+v", restored)
	}

	// A server restart loses every in-memory session and the old session cookie.
	// The SQLite-backed remember token must still restore the same login.
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	a2, db2 := open()
	defer db2.Close()
	w = sessionCookieCall(t, a2, http.MethodGet, "https://example.test/api/tree", "", remember)
	if w.Code != http.StatusOK {
		t.Fatalf("tree after restart: got %d: %s", w.Code, w.Body.String())
	}
	snapshot = treeSnapshot(t, recorderSnapshot{w.Body.Bytes()})
	if snapshot.Self != idBefore || len(snapshot.Members) != 1 || !snapshot.Members[0].Admin {
		t.Fatalf("remember did not restore after server restart: %s", w.Body.String())
	}
	postRestart := responseCookie(w, sessionCookieName)
	if postRestart == nil || postRestart.Value == "" {
		t.Fatal("restart restore did not issue a session cookie")
	}
	if a2.sessions[postRestart.Value].Pref != strings.Repeat("a", 32) {
		t.Fatal("restart restore lost preference id")
	}

	// Explicit logout revokes both cookies and the DB token.
	leave := sessionCookieCall(t, a2, http.MethodPost, "https://example.test/api/leave", "{}", postRestart, remember)
	if leave.Code != http.StatusNoContent {
		t.Fatalf("remember leave: got %d: %s", leave.Code, leave.Body.String())
	}
	if c := responseCookie(leave, sessionCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("leave did not clear session cookie: %+v", c)
	}
	if c := responseCookie(leave, rememberCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("leave did not clear remember cookie: %+v", c)
	}
	if len(a2.sessions) != 0 {
		t.Fatal("leave kept restored session")
	}
	var rows int
	if err := a2.db.QueryRow("SELECT count(*) FROM login_tokens").Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("logout left remember tokens: rows=%d err=%v", rows, err)
	}
	stale := sessionCookieCall(t, a2, http.MethodGet, "https://example.test/api/tree", "", remember)
	snapshot = treeSnapshot(t, recorderSnapshot{stale.Body.Bytes()})
	if snapshot.Self != "" {
		t.Fatalf("remember token worked after logout: %s", stale.Body.String())
	}
	if c := responseCookie(stale, rememberCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("stale remember cookie was not cleared: %+v", c)
	}
	_ = all
}

func TestRememberLoginRotationExpiryAndOptOut(t *testing.T) {
	a := newSessionCookieTestApp(t)
	// Admin password change invalidates remembered logins bound to the old password.
	token, _, remember, _ := rememberJoin(t, a, "Rotate User", true)
	a.admin = randomID()
	a.Lock()
	delete(a.sessions, token)
	a.Unlock()
	w := sessionCookieCall(t, a, http.MethodGet, "https://example.test/api/tree", "", remember)
	if treeSnapshot(t, recorderSnapshot{w.Body.Bytes()}).Self != "" {
		t.Fatalf("remember token survived admin password change: %s", w.Body.String())
	}
	if c := responseCookie(w, rememberCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("rotated credential cookie was not cleared: %+v", c)
	}

	// Joining with remember=false clears an existing remembered login.
	token, sessionCookie, oldRemember, _ := rememberJoin(t, a, "Opt Out User", true)
	w = sessionCookieCall(t, a, http.MethodPost, "https://example.test/api/join", rememberJoinBody(t, a, "Opt Out User", false), oldRemember)
	if w.Code != http.StatusOK {
		t.Fatalf("opt-out join: got %d: %s", w.Code, w.Body.String())
	}
	if c := responseCookie(w, rememberCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("remember=false did not clear remember cookie: %+v", c)
	}
	a.Lock()
	delete(a.sessions, token)
	a.Unlock()
	if c := responseCookie(w, sessionCookieName); c != nil {
		delete(a.sessions, c.Value)
	}
	w = sessionCookieCall(t, a, http.MethodGet, "https://example.test/api/tree", "", oldRemember)
	if treeSnapshot(t, recorderSnapshot{w.Body.Bytes()}).Self != "" {
		t.Fatalf("remember=false session was restored: %s", w.Body.String())
	}
	_ = sessionCookie

	// Expired DB entries are refused and cleared.
	expiringToken, _, expiringRemember, _ := rememberJoin(t, a, "Expired User", true)
	if _, err := a.db.Exec("UPDATE login_tokens SET expires=0"); err != nil {
		t.Fatal(err)
	}
	a.Lock()
	delete(a.sessions, expiringToken)
	a.Unlock()
	w = sessionCookieCall(t, a, http.MethodGet, "https://example.test/api/tree", "", expiringRemember)
	if treeSnapshot(t, recorderSnapshot{w.Body.Bytes()}).Self != "" {
		t.Fatalf("expired remember login was restored: %s", w.Body.String())
	}
	if c := responseCookie(w, rememberCookieName); c == nil || c.MaxAge >= 0 {
		t.Fatalf("expired remember cookie was not cleared: %+v", c)
	}
}

package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func newSessionCookieTestApp(t *testing.T) *app {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	a, err := setup(db, randomID())
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func sessionCookieCall(t *testing.T, a *app, method, target, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var reader *strings.Reader
	if body != "" {
		reader = strings.NewReader(body)
	} else {
		reader = strings.NewReader("")
	}
	r := httptest.NewRequest(method, target, reader)
	if body != "" || method == http.MethodPost {
		r.Header.Set("Content-Type", "application/json")
	}
	for _, c := range cookies {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	a.api(w, r)
	return w
}

func responseCookie(w *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range w.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func joinWithCookie(t *testing.T, a *app, name string) (string, *http.Cookie, *httptest.ResponseRecorder) {
	t.Helper()
	body, err := json.Marshal(map[string]string{"name": name, "password": a.admin})
	if err != nil {
		t.Fatal(err)
	}
	w := sessionCookieCall(t, a, http.MethodPost, "https://example.test/api/join", string(body))
	if w.Code != http.StatusOK {
		t.Fatalf("join: got %d: %s", w.Code, w.Body.String())
	}
	var joined struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &joined); err != nil {
		t.Fatal(err)
	}
	c := responseCookie(w, sessionCookieName)
	if c == nil {
		t.Fatal("join did not set a session cookie")
	}
	if c.Value != joined.Token {
		t.Fatal("session cookie does not match the issued token")
	}
	return joined.Token, c, w
}

func TestSessionCookieRestoresLoginAndLogoutClearsIt(t *testing.T) {
	a := newSessionCookieTestApp(t)
	token, cookie, joinResponse := joinWithCookie(t, a, "Cookie User")
	if !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteStrictMode || cookie.Path != "/" || cookie.MaxAge != 0 {
		t.Fatalf("unexpected cookie flags: %+v", cookie)
	}
	if cleared := responseCookie(joinResponse, sessionCookieName); cleared == nil {
		t.Fatal("join response cookie missing")
	}

	r := httptest.NewRequest(http.MethodGet, "https://example.test/api/tree", nil)
	r.AddCookie(cookie)
	w := httptest.NewRecorder()
	a.api(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("cookie tree: got %d: %s", w.Code, w.Body.String())
	}
	var snapshot struct {
		Self    string `json:"self"`
		Members []struct {
			Name string `json:"name"`
		} `json:"members"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.Self != a.sessions[token].ID || len(snapshot.Members) != 1 || snapshot.Members[0].Name != "Cookie User" {
		t.Fatalf("cookie did not restore the session: %s", w.Body.String())
	}

	switchResponse := sessionCookieCall(t, a, http.MethodPost, "https://example.test/api/switch", `{"channel":2}`, cookie)
	if switchResponse.Code != http.StatusOK {
		t.Fatalf("cookie switch: got %d: %s", switchResponse.Code, switchResponse.Body.String())
	}
	if a.sessions[token].Channel != 2 {
		t.Fatal("cookie-authenticated switch did not move the session")
	}

	leave := sessionCookieCall(t, a, http.MethodPost, "https://example.test/api/leave", `{}`, cookie)
	if leave.Code != http.StatusNoContent {
		t.Fatalf("cookie leave: got %d: %s", leave.Code, leave.Body.String())
	}
	if cleared := responseCookie(leave, sessionCookieName); cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("leave did not clear the session cookie: %+v", cleared)
	}
	if _, ok := a.sessions[token]; ok {
		t.Fatal("leave kept the session")
	}

	// Reusing the old cookie after logout is anonymous and clears it again.
	retry := sessionCookieCall(t, a, http.MethodGet, "https://example.test/api/tree", "", cookie)
	if retry.Code != http.StatusOK || !strings.Contains(retry.Body.String(), `"self":""`) {
		t.Fatalf("stale cookie was accepted after logout: %s", retry.Body.String())
	}
	if cleared := responseCookie(retry, sessionCookieName); cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("stale cookie was not cleared: %+v", cleared)
	}
}

func TestSessionCookieExpiresWithServerSession(t *testing.T) {
	a := newSessionCookieTestApp(t)
	token, cookie, _ := joinWithCookie(t, a, "Expiring User")
	a.sessions[token].seen = time.Now().Add(-time.Minute)
	w := sessionCookieCall(t, a, http.MethodGet, "https://example.test/api/tree", "", cookie)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"self":""`) {
		t.Fatalf("expired cookie session was accepted: %s", w.Body.String())
	}
	if cleared := responseCookie(w, sessionCookieName); cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("expired cookie was not cleared: %+v", cleared)
	}
}

func TestSessionCookieHeaderTakesPrecedenceAndPlainHTTPIsNotSecure(t *testing.T) {
	a := newSessionCookieTestApp(t)
	token, cookie, _ := joinWithCookie(t, a, "Header User")
	bogus := &http.Cookie{Name: sessionCookieName, Value: randomID()}
	r := httptest.NewRequest(http.MethodGet, "https://example.test/api/tree", nil)
	r.Header.Set("Authorization", "Bearer "+token)
	r.AddCookie(bogus)
	w := httptest.NewRecorder()
	a.api(w, r)
	if w.Code != http.StatusOK || strings.Contains(w.Body.String(), `"self":""`) {
		t.Fatalf("valid Bearer did not take precedence over a stale cookie: %s", w.Body.String())
	}
	if responseCookie(w, sessionCookieName) != nil {
		t.Fatal("valid Bearer request unexpectedly rewrote the session cookie")
	}

	body, _ := json.Marshal(map[string]string{"name": "Plain User", "password": a.admin})
	plain := sessionCookieCall(t, a, http.MethodPost, "http://example.test/api/join", string(body))
	if plain.Code != http.StatusOK {
		t.Fatalf("plain http join: got %d: %s", plain.Code, plain.Body.String())
	}
	plainCookie := responseCookie(plain, sessionCookieName)
	if plainCookie == nil || plainCookie.Secure || !plainCookie.HttpOnly {
		t.Fatalf("plain HTTP cookie flags unexpected: %+v", plainCookie)
	}
	proxied := httptest.NewRequest(http.MethodPost, "http://example.test/api/join", strings.NewReader(string(body)))
	proxied.Header.Set("Content-Type", "application/json")
	proxied.Header.Set("X-Forwarded-Proto", "https")
	pw := httptest.NewRecorder()
	a.api(pw, proxied)
	if pc := responseCookie(pw, sessionCookieName); pc == nil || !pc.Secure {
		t.Fatalf("HTTPS proxy cookie was not Secure: %+v", pc)
	}
	_ = cookie
}

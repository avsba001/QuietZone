package main

import (
	"net/http"
	"strings"
)

const sessionCookieName = "qz_session"

// sessionRequestToken resolves the login token from an explicit Bearer header
// first (existing browser and test clients), then from the HttpOnly session
// cookie. The bool reports whether the token came from the cookie.
func sessionRequestToken(r *http.Request) (string, bool) {
	if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ") {
		if token := strings.TrimPrefix(auth, "Bearer "); token != "" {
			return token, false
		}
	}
	if c, err := r.Cookie(sessionCookieName); err == nil && c.Value != "" {
		return c.Value, true
	}
	return "", false
}

// requestIsSecure follows the effective browser-facing scheme. Production
// terminates TLS in QuietZone or behind a trusted reverse proxy that sets
// X-Forwarded-Proto. Plain loopback HTTP (development and tests) gets a
// non-Secure cookie so browsers still send it.
func requestIsSecure(r *http.Request) bool {
	if r.TLS != nil || strings.EqualFold(r.URL.Scheme, "https") {
		return true
	}
	proto := strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0]
	return strings.EqualFold(strings.TrimSpace(proto), "https")
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookieName, Value: token, Path: "/",
		HttpOnly: true, Secure: requestIsSecure(r), SameSite: http.SameSiteStrictMode,
	})
}

func clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookieName, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: requestIsSecure(r), SameSite: http.SameSiteStrictMode,
	})
}

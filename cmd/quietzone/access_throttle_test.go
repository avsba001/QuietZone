package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

var (
	throttleTestAdmin    = randomID()
	throttleTestPassword = randomID()
)

type accessFixture struct {
	t        *testing.T
	app      *app
	adminKey string
}

func newAccessFixture(t *testing.T) *accessFixture {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	a, err := setup(db, throttleTestAdmin)
	if err != nil {
		t.Fatal(err)
	}
	f := &accessFixture{t: t, app: a}
	f.adminKey = f.joinFrom("Owner", throttleTestAdmin, "192.0.2.99:9000", "")
	w := f.post("channel-password", f.adminKey, `{"action":"set","channel":2,"password":"`+throttleTestPassword+`"}`, "192.0.2.99:9000")
	if w.Code != 200 {
		t.Fatalf("set channel password: got %d: %s", w.Code, w.Body.String())
	}
	return f
}

func (f *accessFixture) post(path, key, body, remote string) *httptest.ResponseRecorder {
	return f.postXFF(path, key, body, remote, "")
}

func (f *accessFixture) postXFF(path, key, body, remote, xff string) *httptest.ResponseRecorder {
	f.t.Helper()
	r := httptest.NewRequest("POST", "https://example.test/api/"+path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if xff != "" {
		r.Header.Set("X-Forwarded-For", xff)
	}
	if key != "" {
		r.Header.Set("Authorization", "Bearer "+key)
	}
	r.RemoteAddr = remote
	w := httptest.NewRecorder()
	f.app.api(w, r)
	return w
}

func (f *accessFixture) joinFrom(name, password, remote, token string) string {
	return f.joinXFF(name, password, remote, token, "")
}

func (f *accessFixture) joinXFF(name, password, remote, token, xff string) string {
	f.t.Helper()
	body := fmt.Sprintf(`{"name":%q,"password":%q}`, name, password)
	w := f.postXFF("join", token, body, remote, xff)
	if w.Code != 200 {
		f.t.Fatalf("join %q: got %d: %s", name, w.Code, w.Body.String())
	}
	var out struct{ Token string }
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || out.Token == "" {
		f.t.Fatalf("join %q: missing token: %s", name, w.Body.String())
	}
	return out.Token
}

func (f *accessFixture) switchPassword(token, password, remote string) *httptest.ResponseRecorder {
	f.t.Helper()
	body := fmt.Sprintf(`{"channel":2,"password":%q}`, password)
	return f.post("switch", token, body, remote)
}

func TestPasswordThrottleSurvivesRejoinAndSeparatesClients(t *testing.T) {
	f := newAccessFixture(t)
	const clientA = "198.51.100.10:4001"
	guest := f.joinFrom("Guest", "", clientA, "")
	for i := 1; i <= 5; i++ {
		if w := f.switchPassword(guest, "wrong", clientA); w.Code != 403 {
			t.Fatalf("attempt %d: got %d want 403: %s", i, w.Code, w.Body.String())
		}
	}
	if w := f.switchPassword(guest, "wrong", clientA); w.Code != 429 {
		t.Fatalf("attempt 6: got %d want 429: %s", w.Code, w.Body.String())
	}
	rejoined := f.joinFrom("Guest", "", clientA, guest)
	if rejoined == guest {
		t.Fatal("rejoin with token did not issue a new session")
	}
	if w := f.switchPassword(rejoined, "wrong", clientA); w.Code != 429 {
		t.Fatalf("after rejoin with old token: got %d want 429: %s", w.Code, w.Body.String())
	}
	other := f.joinFrom("Other", "", "198.51.100.10:4002", "")
	if w := f.switchPassword(other, "wrong", "198.51.100.10:4002"); w.Code != 429 {
		t.Fatalf("new session from same client: got %d want 429: %s", w.Code, w.Body.String())
	}
	elsewhere := f.joinFrom("Elsewhere", "", "198.51.100.11:4001", "")
	if w := f.switchPassword(elsewhere, "wrong", "198.51.100.11:4001"); w.Code != 403 {
		t.Fatalf("different client: got %d want 403: %s", w.Code, w.Body.String())
	}
}

func TestPasswordThrottleDoesNotResetOnSuccess(t *testing.T) {
	f := newAccessFixture(t)
	const client = "203.0.113.7:1111"
	guest := f.joinFrom("Guest", "", client, "")
	for i := 1; i <= 2; i++ {
		if w := f.switchPassword(guest, "wrong", client); w.Code != 403 {
			t.Fatalf("wrong attempt %d: got %d want 403", i, w.Code)
		}
	}
	if w := f.switchPassword(guest, throttleTestPassword, client); w.Code != 200 {
		t.Fatalf("correct password: got %d want 200: %s", w.Code, w.Body.String())
	}
	if w := f.post("switch", guest, `{"channel":1}`, client); w.Code != 200 {
		t.Fatalf("return to lobby: got %d want 200: %s", w.Code, w.Body.String())
	}
	for i := 4; i <= 5; i++ {
		if w := f.switchPassword(guest, "wrong", client); w.Code != 403 {
			t.Fatalf("attempt %d after success: got %d want 403: %s", i, w.Code, w.Body.String())
		}
	}
	if w := f.switchPassword(guest, "wrong", client); w.Code != 429 {
		t.Fatalf("attempt 6 after success: got %d want 429: %s", w.Code, w.Body.String())
	}
	if w := f.switchPassword(guest, throttleTestPassword, client); w.Code != 429 {
		t.Fatalf("correct password during cooldown: got %d want 429: %s", w.Code, w.Body.String())
	}
}

func TestPasswordThrottleGroupsIPv6By64(t *testing.T) {
	f := newAccessFixture(t)
	const first = "[2001:db8:1:2::1]:4001"
	guest := f.joinFrom("Guest", "", first, "")
	for i := 1; i <= 5; i++ {
		if w := f.switchPassword(guest, "wrong", first); w.Code != 403 {
			t.Fatalf("attempt %d: got %d want 403", i, w.Code)
		}
	}
	const samePrefix = "[2001:db8:1:2:abcd::9]:5001"
	same := f.joinFrom("SamePrefix", "", samePrefix, "")
	if w := f.switchPassword(same, "wrong", samePrefix); w.Code != 429 {
		t.Fatalf("fresh session in same IPv6 /64: got %d want 429: %s", w.Code, w.Body.String())
	}
	const otherPrefix = "[2001:db8:1:3::1]:5001"
	other := f.joinFrom("OtherPrefix", "", otherPrefix, "")
	if w := f.switchPassword(other, "wrong", otherPrefix); w.Code != 403 {
		t.Fatalf("different IPv6 /64: got %d want 403: %s", w.Code, w.Body.String())
	}
}

func TestPasswordThrottleExpiresAfterWindow(t *testing.T) {
	a := &app{}
	start := time.Unix(1_000_000, 0)
	for i := 1; i <= passwordAttemptLimit; i++ {
		if !a.reservePasswordAttempt("client", start) {
			t.Fatalf("attempt %d should be reserved", i)
		}
	}
	if a.reservePasswordAttempt("client", start.Add(passwordAttemptWindow-time.Second)) {
		t.Fatal("limit must hold until the full window has elapsed")
	}
	if !a.reservePasswordAttempt("client", start.Add(passwordAttemptWindow)) {
		t.Fatal("a new window should allow attempts again")
	}
}

func TestParseTrustedProxies(t *testing.T) {
	proxies, err := parseTrustedProxies("127.0.0.1, 10.0.0.5, 2001:db8::/32")
	if err != nil {
		t.Fatal(err)
	}
	if len(proxies) != 3 {
		t.Fatalf("got %d prefixes want 3: %v", len(proxies), proxies)
	}
	for _, ip := range []string{"127.0.0.1", "10.0.0.5", "2001:db8::1234"} {
		addr := netip.MustParseAddr(ip)
		found := false
		for _, prefix := range proxies {
			if prefix.Contains(addr) {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("%s should be trusted by %v", ip, proxies)
		}
	}
	if _, err := parseTrustedProxies("127.0.0.1, not-an-ip"); err == nil {
		t.Fatal("invalid trusted proxy address must be rejected")
	}
}

func TestPasswordThrottleTrustedProxyUsesForwardedClient(t *testing.T) {
	f := newAccessFixture(t)
	f.app.trustedProxies = []netip.Prefix{
		netip.MustParsePrefix("127.0.0.1/32"),
	}
	const proxy = "127.0.0.1:4001"
	guest := f.joinXFF("Guest", "", proxy, "", "192.0.2.50, 203.0.113.5")
	for i := 1; i <= passwordAttemptLimit; i++ {
		if w := f.postXFF("switch", guest, `{"channel":2,"password":"wrong"}`, proxy, "192.0.2.50, 203.0.113.5"); w.Code != 403 {
			t.Fatalf("attempt %d via proxy: got %d want 403: %s", i, w.Code, w.Body.String())
		}
	}
	const proxy2 = "127.0.0.1:4002"
	rejoined := f.joinXFF("Guest", "", proxy2, guest, "198.51.100.99, 203.0.113.5")
	if w := f.postXFF("switch", rejoined, `{"channel":2,"password":"wrong"}`, proxy2, "198.51.100.99, 203.0.113.5"); w.Code != 429 {
		t.Fatalf("same forwarded client after rejoin: got %d want 429: %s", w.Code, w.Body.String())
	}
	other := f.joinXFF("Other", "", proxy2, "", "203.0.113.6")
	if w := f.postXFF("switch", other, `{"channel":2,"password":"wrong"}`, proxy2, "203.0.113.6"); w.Code != 403 {
		t.Fatalf("other forwarded client: got %d want 403: %s", w.Code, w.Body.String())
	}
	direct := f.joinFrom("Direct", "", "198.51.100.20:4100", "")
	if w := f.postXFF("switch", direct, `{"channel":2,"password":"wrong"}`, "198.51.100.20:4100", "203.0.113.5"); w.Code != 403 {
		t.Fatalf("untrusted peer spoofing X-Forwarded-For: got %d want 403: %s", w.Code, w.Body.String())
	}
}

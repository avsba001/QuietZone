package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestChannelAccess(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(`CREATE TABLE channel_order(id INTEGER PRIMARY KEY AUTOINCREMENT,parent INTEGER NOT NULL,name TEXT NOT NULL,pos INTEGER NOT NULL);
 INSERT INTO channel_order VALUES(1,0,'大厅',1),(8,0,'旧频道',2),(9,8,'子频道',3),(10,9,'孙频道',4);`); err != nil {
		t.Fatal(err)
	}
	admin := randomID()
	a, err := setup(db, admin)
	if err != nil {
		t.Fatal(err)
	}
	if len(a.channels) != 4 || a.channels[1].Name != "旧频道" || a.nextID != 11 {
		t.Fatal("legacy tree lost")
	}
	var cookie *http.Cookie
	call := func(path, key, body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("POST", "https://example.test/api/"+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+key)
		if cookie != nil && path == "switch" {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		a.api(w, r)
		if w.Code != want {
			t.Fatalf("%s got %d want %d", path, w.Code, want)
		}
		return w
	}
	token := func(w *httptest.ResponseRecorder) string {
		var out struct{ Token string }
		if json.Unmarshal(w.Body.Bytes(), &out) != nil || out.Token == "" {
			t.Fatal("missing token")
		}
		return out.Token
	}
	join := func(p string) string {
		return token(call("join", "", `{"name":"test","channel":8,"pref":"11111111111111111111111111111111","password":"`+p+`"}`, 200))
	}
	root, guest := join(admin), join("")
	const config = "channel-password"
	pass := randomID()
	set := `{"action":"set","channel":8,"password":"` + pass + `"}`
	call(config, guest, set, 403)
	call(config, root, `{"action":"set","channel":1,"password":"x"}`, 400)
	call(config, root, set, 200)
	if findChannel(a.channels, 9).Locked {
		t.Fatal("child must default to independent")
	}
	call(config, root, `{"action":"inherit","channel":9}`, 200)
	call(config, root, `{"action":"inherit","channel":10}`, 200)
	const dest = `{"channel":10}`
	call("switch", "", dest, 401)
	call("move", guest, dest, 403)
	old, _ := a.binding(guest)
	other, _ := a.binding(root)
	a.media = &mediaConfig{key: randomID(), secret: randomID()}
	call("voice", guest, dest, 409)
	jwt := token(call("voice", guest, `{"channel":1}`, 200))
	call("switch", guest, dest, 403)
	call("switch", guest, `{"channel":10,"password":"wrong"}`, 403)
	if !a.canPair(old, other) || !a.validGrant(jwt) {
		t.Fatal("failed switch disrupted voice")
	}
	media := a.media
	a.media = nil // avoid outbound removal calls
	w := call("switch", guest, `{"channel":10,"remember":true,"password":"`+pass+`"}`, 200)
	a.media = media
	if a.canPair(old, other) || a.validGrant(jwt) {
		t.Fatal("stale voice access")
	}
	a.media = nil
	cookies := w.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatal("unsafe grant")
	}
	sec := findChannel(a.channels, 8).secret
	for _, secret := range []string{pass, sec.hash, sec.salt, cookies[0].Value} {
		if secret == "" || strings.Contains(w.Body.String(), secret) || strings.Contains(string(a.state(nil)), secret) {
			t.Fatal("secret in snapshot")
		}
	}
	a, err = setup(db, admin)
	if err != nil {
		t.Fatal(err)
	}
	root, guest = join(admin), join("")
	call("switch", guest, dest, 403)
	call("move", root, `{"channel":10,"member":"`+a.sessions[guest].ID+`"}`, 200)
	if a.sessions[guest].Channel != 10 {
		t.Fatal("admin move failed")
	}
	call("switch", guest, `{"channel":1}`, 200)
	call("switch", guest, dest, 403)
	cookie = &http.Cookie{Name: cookies[0].Name, Value: randomID()}
	call("switch", guest, dest, 403)
	cookie = cookies[0]
	call("channel", root, `{"action":"root","channel":9}`, 409)
	call("channel", root, `{"action":"inside","channel":9,"anchor":1}`, 200)
	if findChannel(a.channels, 10).Locked {
		t.Fatal("stale inheritance after move")
	}
	call("channel", root, `{"action":"inside","channel":9,"anchor":8}`, 200)
	if !findChannel(a.channels, 10).Locked {
		t.Fatal("lost inheritance after move")
	}
	call("switch", guest, dest, 200)
	call("switch", guest, `{"channel":1}`, 200)
	call(config, root, strings.Replace(set, pass, randomID(), 1), 200)
	call("switch", guest, dest, 403)
	call("switch", guest, `{"channel":10,"password":"`+pass+`"}`, 403)
	call(config, root, `{"action":"clear","channel":8}`, 200)
	call("switch", guest, dest, 200)
}

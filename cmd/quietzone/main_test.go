package main

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestChannelWorkflow(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a, err := setup(db, randomID())
	if err != nil {
		t.Fatal(err)
	}
	call := func(path, key, body string, want int) string {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/"+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+key)
		w := httptest.NewRecorder()
		a.api(w, r)
		if w.Code != want {
			t.Fatalf("%s: got %d, expected %d", path, w.Code, want)
		}
		return w.Body.String()
	}
	join := func(password string) string {
		var result struct{ Token string }
		body, _ := json.Marshal(map[string]string{"password": password, "name": "  成员  "})
		if err := json.Unmarshal([]byte(call("join", "", string(body), 200)), &result); err != nil {
			t.Fatal(err)
		}
		return result.Token
	}
	for _, body := range []string{`{}`, `{"name":""}`, `{"name":"  \t　"}`, `{"name":"\u200b\ufeff"}`} {
		call("join", "", body, 400)
	}
	guest, admin := join(""), join(a.admin)
	if a.sessions[guest].Name != "成员" {
		t.Fatal("nickname whitespace retained")
	}
	call("audio", guest, `{"channel":1,"audio":{"kbps":64}}`, 403)
	call("audio", admin, `{"channel":1,"audio":{"kbps":64}}`, 200)
	old, _ := a.binding(guest)
	owner, _ := a.binding(admin)
	if !a.canPair(old, owner) || a.canPair(old, old) {
		t.Fatal("initial pair")
	}
	call("join", "", `{"password":"wrong"}`, 403)
	call("switch", guest, `{"channel":999}`, 404)
	call("switch", guest, `{"channel":3}`, 200)
	if a.canPair(old, owner) {
		t.Fatal("stale pair after switch")
	}
	call("switch", guest, `{"channel":1}`, 200)
	fresh, _ := a.binding(guest)
	if a.canPair(old, owner) || !a.canPair(fresh, owner) {
		t.Fatal("rejoin must invalidate old binding")
	}
	call("switch", guest, `{"channel":3}`, 200)
	beforeMove, _ := a.binding(guest)
	move := `{"member":"` + a.sessions[guest].ID + `","channel":4}`
	call("move", guest, move, 403)
	if a.sessions[guest].Channel != 3 {
		t.Fatal("guest channel changed")
	}
	call("move", admin, move, 200)
	afterMove, _ := a.binding(guest)
	if afterMove.revision == beforeMove.revision {
		t.Fatal("move retained old binding")
	}
	if a.sessions[guest].Channel != 4 {
		t.Fatal("admin move failed")
	}
	for i := 2; i < 10; i++ {
		join("")
	}
	call("join", "", `{"name":"full"}`, 409)
	a.sessions[guest].seen = time.Now().Add(-time.Minute)
	join("")
	call("move", admin, move, 404)
	call("leave", admin, "{}", 204)
	call("switch", admin, `{"channel":1}`, 401)
}

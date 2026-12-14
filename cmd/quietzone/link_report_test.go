package main

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSiteTitle(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a, err := setup(db, "")
	if err != nil {
		t.Fatal(err)
	}
	if a.title != defaultTitle {
		t.Fatal(a.title)
	}
	a.sessions["guest"] = &session{seen: time.Now()}
	a.sessions["owner"] = &session{member: member{Admin: true}, seen: time.Now()}
	for _, tc := range []struct {
		token, payload string
		code           int
	}{
		{"guest", `{"title":"访客标题"}`, 403},
		{"owner", `{"title":"甲\n乙"}`, 400},
		{"owner", `{"title":"  语音 <大厅>  "}`, 200},
	} {
		r := httptest.NewRequest("POST", "/api/site-title", strings.NewReader(tc.payload))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+tc.token)
		w := httptest.NewRecorder()
		a.api(w, r)
		if w.Code != tc.code {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
	}
	restored, err := setup(db, "")
	if err != nil {
		t.Fatal(err)
	}
	var snapshot struct{ Title string }
	if err := json.Unmarshal(restored.state(nil), &snapshot); err != nil || snapshot.Title != "语音 <大厅>" {
		t.Fatalf("restored %#v: %v", snapshot, err)
	}
}

func TestVoiceLinkReportsAccessAndExpiry(t *testing.T) {
	now := time.Now()
	guest := &session{member: member{ID: "guest", Channel: 1}}
	admin := &session{member: member{ID: "owner", Channel: 1, Admin: true}}
	outside := &session{member: member{ID: "outside", Channel: 2}}
	a := &app{maxUsers: 10, sessions: map[string]*session{"g": guest, "a": admin, "o": outside}}
	report := &linkReport{Channel: 1, Connected: true, Links: map[string]linkDirection{
		"owner": {Route: "p2p", Receiving: "sound"}, "outside": {Route: "sfu", Receiving: "quiet"},
	}}
	write := func(s *session, r *linkReport, at time.Time, code int) string {
		t.Helper()
		w := httptest.NewRecorder()
		a.voiceLinks(w, s, r, at)
		if w.Code != code {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	write(nil, report, now, 401)
	if body := write(guest, report, now, 204); body != "" {
		t.Fatal(body)
	}
	if len(report.Links) != 1 || report.Links["owner"].Route != "p2p" {
		t.Fatal(report.Links)
	}
	read := func(at time.Time) string { return write(admin, &linkReport{Channel: 1}, at, 200) }
	if body := read(now); !strings.Contains(body, `"guest"`) || strings.Contains(body, `"outside"`) {
		t.Fatal(body)
	}
	if strings.Contains(read(now.Add(8*time.Second)), `"guest"`) {
		t.Fatal("stale report visible")
	}
	guest.epoch++
	write(guest, report, now, 409)
	if strings.Contains(read(now), `"guest"`) {
		t.Fatal("prior channel entry visible")
	}
}

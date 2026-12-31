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

func TestVoiceLinkDiagnosticsSanitized(t *testing.T) {
	now := time.Now()
	metric := func(v float64) *float64 { return &v }
	guest := &session{member: member{ID: "guest", Channel: 1}}
	admin := &session{member: member{ID: "owner", Channel: 1, Admin: true}}
	other := &session{member: member{ID: "other", Channel: 1}}
	idle := &session{member: member{ID: "idle", Channel: 1}}
	a := &app{maxUsers: 10, sessions: map[string]*session{"g": guest, "a": admin, "o": other, "i": idle}}
	write := func(s *session, r *linkReport) string {
		t.Helper()
		w := httptest.NewRecorder()
		a.voiceLinks(w, s, r, now)
		if w.Code != 204 {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	report := &linkReport{Channel: 1, Connected: true, Links: map[string]linkDirection{
		"owner": {Route: "p2p", Receiving: "sound", Diag: &linkDiagnostics{
			RTTMs: metric(24), JitterMs: metric(1.5), LossPct: metric(0), InKbps: metric(48),
			LocalCandidate: "srflx", RemoteCandidate: "host", Protocol: "udp",
		}},
		"other": {Route: "sfu", Receiving: "quiet", Diag: &linkDiagnostics{RTTMs: metric(12)}},
		"idle":  {Route: "", Receiving: "waiting", Diag: &linkDiagnostics{RTTMs: metric(99)}},
	}}
	write(guest, report)
	owner := guest.linkReport.Links["owner"]
	if owner.Diag == nil || owner.Diag.RTTMs == nil || *owner.Diag.RTTMs != 24 || owner.Diag.LossPct == nil || *owner.Diag.LossPct != 0 ||
		owner.Diag.LocalCandidate != "srflx" || owner.Diag.RemoteCandidate != "host" || owner.Diag.Protocol != "udp" {
		t.Fatalf("valid p2p diagnostics were not kept: %+v", owner.Diag)
	}
	if otherDiag := guest.linkReport.Links["other"]; otherDiag.Diag == nil || otherDiag.Diag.RTTMs == nil || *otherDiag.Diag.RTTMs != 12 {
		t.Fatalf("SFU diagnostics were not kept: %+v", otherDiag.Diag)
	}
	if idleDiag := guest.linkReport.Links["idle"]; idleDiag.Diag != nil {
		t.Fatalf("link without a resolved route must not expose diagnostics: %+v", idleDiag.Diag)
	}
	w := httptest.NewRecorder()
	a.voiceLinks(w, admin, &linkReport{Channel: 1}, now)
	body := w.Body.String()
	if w.Code != 200 || !strings.Contains(body, `"rttMs":24`) || !strings.Contains(body, `"lossPct":0`) {
		t.Fatalf("admin report missing sanitized diagnostics: %s", body)
	}

	bad := &linkReport{Channel: 1, Connected: true, Links: map[string]linkDirection{
		"owner": {Route: "p2p", Receiving: "sound", Diag: &linkDiagnostics{
			RTTMs: metric(-1), JitterMs: metric(1e9), LossPct: metric(100.1), InKbps: metric(0),
			LocalCandidate: "host\x00", RemoteCandidate: "relay", Protocol: "quic",
		}},
	}}
	write(guest, bad)
	cleaned := guest.linkReport.Links["owner"].Diag
	if cleaned == nil || cleaned.RTTMs != nil || cleaned.JitterMs != nil || cleaned.LossPct != nil || cleaned.InKbps == nil || *cleaned.InKbps != 0 ||
		cleaned.LocalCandidate != "" || cleaned.RemoteCandidate != "relay" || cleaned.Protocol != "" {
		t.Fatalf("invalid diagnostics were not sanitized: %+v", cleaned)
	}
}

func TestVoiceLinkP2PFailureSanitized(t *testing.T) {
	now := time.Now()
	guest := &session{member: member{ID: "guest", Channel: 1}}
	admin := &session{member: member{ID: "owner", Channel: 1, Admin: true}}
	other := &session{member: member{ID: "other", Channel: 1}}
	a := &app{maxUsers: 10, sessions: map[string]*session{"g": guest, "a": admin, "o": other}}
	intp := func(v int) *int { return &v }
	write := func(s *session, r *linkReport) {
		t.Helper()
		w := httptest.NewRecorder()
		a.voiceLinks(w, s, r, now)
		if w.Code != 204 {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
	}
	report := &linkReport{Channel: 1, Connected: true, Links: map[string]linkDirection{
		"owner": {Route: "sfu", Receiving: "quiet", P2P: &linkP2P{
			State: "failed", Reason: "timeout", ElapsedMs: intp(12000),
			IceState: "checking", ConnectionState: "connecting", GatheringState: "complete", SignalingState: "stable",
			LocalCandidates: []string{"host", "srflx", "bogus"}, RemoteCandidates: intp(0),
			IceErrorCode: intp(701), IceErrorCount: intp(2),
			PairLocal: "srflx", PairRemote: "host", PairState: "failed", PairCount: intp(3),
		}},
	}}
	write(guest, report)
	p := guest.linkReport.Links["owner"].P2P
	if p == nil || p.State != "failed" || p.Reason != "timeout" || p.ElapsedMs == nil || *p.ElapsedMs != 12000 ||
		p.IceState != "checking" || p.ConnectionState != "connecting" || p.GatheringState != "complete" || p.SignalingState != "stable" ||
		len(p.LocalCandidates) != 2 || p.LocalCandidates[0] != "host" || p.LocalCandidates[1] != "srflx" ||
		p.RemoteCandidates == nil || *p.RemoteCandidates != 0 || p.IceErrorCode == nil || *p.IceErrorCode != 701 ||
		p.IceErrorCount == nil || *p.IceErrorCount != 2 || p.PairLocal != "srflx" || p.PairRemote != "host" || p.PairState != "failed" ||
		p.PairCount == nil || *p.PairCount != 3 {
		t.Fatalf("valid P2P failure was not preserved: %+v", p)
	}

	skipped := &linkReport{Channel: 1, Connected: true, Links: map[string]linkDirection{
		"owner": {Route: "sfu", Receiving: "quiet", P2P: &linkP2P{State: "skipped", Reason: "disabled-local", ElapsedMs: intp(5)}},
	}}
	write(guest, skipped)
	if p := guest.linkReport.Links["owner"].P2P; p == nil || p.State != "skipped" || p.Reason != "disabled-local" || p.ElapsedMs != nil {
		t.Fatalf("skipped reason was not sanitized: %+v", p)
	}

	bad := &linkReport{Channel: 1, Connected: true, Links: map[string]linkDirection{
		"owner": {Route: "sfu", Receiving: "quiet", P2P: &linkP2P{State: "failed", Reason: "bogus"}},
		"other": {Route: "p2p", Receiving: "sound", P2P: &linkP2P{State: "failed", Reason: "timeout"}},
	}}
	write(guest, bad)
	if p := guest.linkReport.Links["owner"].P2P; p != nil {
		t.Fatalf("invalid failure reason was kept: %+v", p)
	}
	if p := guest.linkReport.Links["other"].P2P; p != nil {
		t.Fatalf("p2p failure must only appear on SFU directions: %+v", p)
	}
}

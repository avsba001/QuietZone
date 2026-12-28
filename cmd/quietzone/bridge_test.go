package main

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const (
	bridgeTestMemberA = "ts3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	bridgeTestMemberB = "ts3bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

func newBridgeTestApp(t *testing.T) (*app, string) {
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
	token := randomID()
	a.bridgeToken = token
	return a, token
}

func bridgePost(a *app, token, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", "https://example.test/api/bridge/members", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	a.api(w, r)
	return w
}

type bridgeSnapshotMember struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Channel int    `json:"channel"`
	Bridge  bool   `json:"bridge"`
}

func bridgeMembers(t *testing.T, a *app) []bridgeSnapshotMember {
	t.Helper()
	r := httptest.NewRequest("GET", "https://example.test/api/tree", nil)
	w := httptest.NewRecorder()
	a.api(w, r)
	if w.Code != 200 {
		t.Fatalf("tree: got %d: %s", w.Code, w.Body.String())
	}
	var snapshot struct {
		Members []bridgeSnapshotMember `json:"members"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &snapshot); err != nil {
		t.Fatal(err)
	}
	var bridged []bridgeSnapshotMember
	for _, member := range snapshot.Members {
		if member.Bridge {
			bridged = append(bridged, member)
		}
	}
	return bridged
}

func TestBridgeMembersRequireConfiguredToken(t *testing.T) {
	a, token := newBridgeTestApp(t)
	body := `{"members":[{"id":"` + bridgeTestMemberA + `","name":"TS3 C","channel":1}]}`
	if w := bridgePost(a, "", body); w.Code != 401 {
		t.Fatalf("missing token: got %d want 401", w.Code)
	}
	if w := bridgePost(a, randomID(), body); w.Code != 401 {
		t.Fatalf("wrong token: got %d want 401", w.Code)
	}
	a.bridgeToken = ""
	if w := bridgePost(a, token, body); w.Code != 404 {
		t.Fatalf("disabled bridge: got %d want 404", w.Code)
	}
	if len(bridgeMembers(t, a)) != 0 {
		t.Fatal("disabled bridge must not change the snapshot")
	}
}

func TestBridgeMembersReplaceSnapshotAndPreserveRealMembers(t *testing.T) {
	a, token := newBridgeTestApp(t)
	// Register a normal web member through the public join endpoint.
	join := httptest.NewRequest("POST", "https://example.test/api/join", strings.NewReader(`{"name":"Web A"}`))
	join.Header.Set("Content-Type", "application/json")
	jw := httptest.NewRecorder()
	a.api(jw, join)
	if jw.Code != 200 {
		t.Fatalf("join: got %d: %s", jw.Code, jw.Body.String())
	}
	first := `{"members":[{"id":"` + bridgeTestMemberA + `","name":"TS3 C","channel":1},{"id":"` + bridgeTestMemberB + `","name":"TS3 D","channel":1}]}`
	if w := bridgePost(a, token, first); w.Code != 200 {
		t.Fatalf("register members: got %d: %s", w.Code, w.Body.String())
	}
	got := bridgeMembers(t, a)
	if len(got) != 2 || got[0].ID != bridgeTestMemberA || got[0].Name != "TS3 C" || got[0].Channel != 1 || got[1].ID != bridgeTestMemberB {
		t.Fatalf("unexpected bridged members: %+v", got)
	}
	// Replacing the list removes old virtual members and updates the rest.
	second := `{"members":[{"id":"` + bridgeTestMemberB + `","name":"TS3 D2","channel":1}]}`
	if w := bridgePost(a, token, second); w.Code != 200 {
		t.Fatalf("replace members: got %d: %s", w.Code, w.Body.String())
	}
	got = bridgeMembers(t, a)
	if len(got) != 1 || got[0].ID != bridgeTestMemberB || got[0].Name != "TS3 D2" {
		t.Fatalf("replacement not applied: %+v", got)
	}
	var all struct {
		Members []bridgeSnapshotMember `json:"members"`
	}
	r := httptest.NewRequest("GET", "https://example.test/api/tree", nil)
	w := httptest.NewRecorder()
	a.api(w, r)
	if err := json.Unmarshal(w.Body.Bytes(), &all); err != nil {
		t.Fatal(err)
	}
	if len(all.Members) != 2 {
		t.Fatalf("want one web and one bridged member, got %+v", all.Members)
	}
	if w := bridgePost(a, token, `{"members":[]}`); w.Code != 200 {
		t.Fatalf("clear: got %d", w.Code)
	}
	if got := bridgeMembers(t, a); len(got) != 0 {
		t.Fatalf("members after clear: %+v", got)
	}
}

func TestBridgeMembersValidateInput(t *testing.T) {
	a, token := newBridgeTestApp(t)
	cases := []string{
		`{"members":[{"id":"bad-id","name":"C","channel":1}]}`,
		`{"members":[{"id":"` + bridgeTestMemberA + `","name":"   ","channel":1}]}`,
		`{"members":[{"id":"` + bridgeTestMemberA + `","name":"C","channel":999}]}`,
		`{"members":[{"id":"` + bridgeTestMemberA + `","name":"C","channel":1},{"id":"` + bridgeTestMemberA + `","name":"D","channel":1}]}`,
	}
	for _, body := range cases {
		if w := bridgePost(a, token, body); w.Code != 400 {
			t.Fatalf("body %s: got %d want 400: %s", body, w.Code, w.Body.String())
		}
	}
	if got := bridgeMembers(t, a); len(got) != 0 {
		t.Fatalf("invalid requests changed members: %+v", got)
	}
}

func TestBridgeMembersExpireWithoutHeartbeat(t *testing.T) {
	a, token := newBridgeTestApp(t)
	body := `{"members":[{"id":"` + bridgeTestMemberA + `","name":"TS3 C","channel":1}]}`
	if w := bridgePost(a, token, body); w.Code != 200 {
		t.Fatalf("register: got %d", w.Code)
	}
	a.Lock()
	a.expire(time.Now().Add(bridgeMemberLease - time.Second))
	a.Unlock()
	if len(bridgeMembers(t, a)) != 1 {
		t.Fatal("member expired before its lease")
	}
	a.Lock()
	a.expire(time.Now().Add(bridgeMemberLease + time.Second))
	a.Unlock()
	if got := bridgeMembers(t, a); len(got) != 0 {
		t.Fatalf("expired member still present: %+v", got)
	}
}

func TestBridgeMemberCannotCollideWithSession(t *testing.T) {
	a, token := newBridgeTestApp(t)
	s := &session{member: member{ID: bridgeTestMemberA, Name: "Real", Channel: 1}, seen: time.Now()}
	a.sessions["key"] = s
	body := `{"members":[{"id":"` + bridgeTestMemberA + `","name":"TS3 C","channel":1}]}`
	if w := bridgePost(a, token, body); w.Code != 400 {
		t.Fatalf("id collision: got %d want 400", w.Code)
	}
	delete(a.sessions, "key")
}

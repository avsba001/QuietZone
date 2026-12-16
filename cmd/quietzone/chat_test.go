package main

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLiveChatIsolation(t *testing.T) {
	a := &app{sessions: map[string]*session{}}
	for _, id := range []string{"sender", "peer", "outside"} {
		a.sessions[id] = &session{member: member{ID: id, Channel: 1, Name: id}, live: &liveSocket{out: make(chan []byte, 4)}}
	}
	s := a.sessions["sender"]
	other := a.sessions["outside"]
	other.Channel = 2
	send := func(input chatInput) string { s.lastChat = time.Time{}; return a.relay("sender", s.live, input) }
	if send(chatInput{Channel: 2, Text: "wrong"}) == "" {
		t.Fatal("cross-channel accepted")
	}
	s.epoch = 2
	if send(chatInput{Channel: 1, Text: "late"}) == "" {
		t.Fatal("stale message accepted")
	}
	if send(chatInput{Channel: 1, Epoch: 2, Image: "AAAA"}) != "图片聊天已关闭" {
		t.Fatal("image gate")
	}
	a.images = true
	if send(chatInput{Channel: 1, Epoch: 2, Image: "AAAA"}) == "" {
		t.Fatal("invalid image accepted")
	}
	msg := chatInput{Channel: 1, Epoch: 2, Text: "only-online"}
	if err := send(msg); err != "" {
		t.Fatal(err)
	}
	if a.relay("sender", s.live, msg) == "" {
		t.Fatal("rate limit")
	}
	if len(s.live.out) != 1 || len(a.sessions["peer"].live.out) != 1 || len(other.live.out) != 0 {
		t.Fatal("wrong recipients")
	}
	for _, viewer := range []*session{s, other, nil} {
		if strings.Contains(string(a.state(viewer)), msg.Text) {
			t.Fatal("message leaked into snapshot")
		}
	}
}
func TestSoftMutePresence(t *testing.T) {
	c := &liveSocket{out: make(chan []byte, 4)}
	s := &session{live: c, member: member{ID: "peer"}}
	a := &app{sessions: map[string]*session{"key": s}}
	set := func(off bool, rev uint64) {
		t.Helper()
		if problem := a.relay("key", c, chatInput{Muted: &off, Moderation: rev}); problem != "" {
			t.Fatal(problem)
		}
	}
	set(true, 0)
	if !s.Muted || !strings.Contains(string(<-c.out), `"muted":true`) || a.chatID != 0 || !s.lastChat.IsZero() {
		t.Fatal("mute should update presence without a chat message")
	}
	s.Forced, s.Moderation = true, 1
	set(false, 1)
	if !s.Muted || !s.Forced {
		t.Fatal("forced mute bypassed")
	}
	s.Forced, s.Moderation = false, 2
	set(false, 0)
	if !s.Muted {
		t.Fatal("stale unmute accepted")
	}
	set(false, 2)
	if s.Muted {
		t.Fatal("unmute failed")
	}
}

func TestImagePolicy(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a, err := setup(db, "")
	if err != nil {
		t.Fatal(err)
	}
	if a.images {
		t.Fatal("default on")
	}
	s := &session{seen: time.Now()}
	a.sessions["user"] = s
	for _, code := range []int{403, 200} {
		s.Admin = code == 200
		r := httptest.NewRequest("POST", "/api/images", strings.NewReader(`{"images":true}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer user")
		w := httptest.NewRecorder()
		a.api(w, r)
		if w.Code != code || a.images != s.Admin {
			t.Fatal(w.Code)
		}
	}
	restored, err := setup(db, "")
	if err != nil {
		t.Fatal(err)
	}
	var snapshot struct{ Images bool }
	if json.Unmarshal(restored.state(nil), &snapshot) != nil || !snapshot.Images {
		t.Fatal("setting not saved")
	}
}

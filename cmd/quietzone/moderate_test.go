package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestModeration(t *testing.T) {
	guest := &session{member: member{ID: "guest"}, seen: time.Now()}
	a := &app{sessions: map[string]*session{"user": guest, "owner": {member: member{ID: "admin", Admin: true}, seen: time.Now()}}}
	change := func(token, action string, code int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/moderate", strings.NewReader(`{"member":"guest","action":"`+action+`"}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		a.api(w, r)
		if code == 200 {
			var state struct {
				Self    string
				Members []member
			}
			if err := json.Unmarshal(w.Body.Bytes(), &state); err != nil || state.Self != "admin" || len(state.Members) != 2 {
				t.Fatal("wrong moderator snapshot")
			}
			for _, m := range state.Members {
				if m.ID == "admin" && (m.Forced || m.Moderation != 0 || a.sessions["owner"].voiceRevision != 0) {
					t.Fatal("moderator affected")
				}
				if m.ID == "guest" && m.Forced != (action == "mute") {
					t.Fatal("wrong target")
				}
			}
		}
		if w.Code != code {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	change("user", "mute", 403)
	change("owner", "mute", 200)
	change("owner", "mute", 200)
	change("user", "release", 403)
	if !guest.Forced || guest.voiceRevision != 1 || guest.Moderation != 1 {
		t.Fatal(guest)
	}
	w := httptest.NewRecorder()
	mediaConfig{}.issue(w, guest)
	var reply struct{ Token string }
	json.Unmarshal(w.Body.Bytes(), &reply)
	b, _ := base64.RawURLEncoding.DecodeString(strings.Split(reply.Token, ".")[1])
	if !strings.Contains(string(b), `"canPublish":false`) || !strings.Contains(string(b), `"canSubscribe":true`) {
		t.Fatal(string(b))
	}
	change("owner", "release", 200)
	if guest.Forced || guest.voiceRevision != 2 || guest.Moderation != 2 {
		t.Fatal(guest)
	}
}

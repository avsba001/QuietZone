package main

import (
	"github.com/gorilla/websocket"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestDirectPolicy(t *testing.T) {
	t.Setenv("QUIETZONE_DISABLE_P2P", "")
	a := &app{sessions: map[string]*session{}, media: &mediaConfig{}}
	server := httptest.NewServer(http.HandlerFunc(a.directSignal))
	defer server.Close()
	dial := func(agent string) (*websocket.Conn, *http.Response, error) {
		return websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), http.Header{"Origin": {server.URL}, "User-Agent": {agent}})
	}
	if _, r, e := dial("Android"); e == nil || r == nil || r.StatusCode != 403 {
		t.Fatal("mobile allowed")
	}
	for i := 0; i < 10; i++ {
		key := randomID()
		a.Lock()
		a.sessions[key] = &session{member: member{ID: randomID(), Channel: 1}, seen: time.Now()}
		a.Unlock()
		c, _, err := dial("Desktop")
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		if err = c.WriteJSON(map[string]any{"token": key, "channel": 1}); err != nil {
			t.Fatal(err)
		}
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		a.Lock()
		n := 0
		max := 0
		for _, s := range a.sessions {
			if s.direct != nil {
				n++
				if k := len(s.direct.peers); k > max {
					max = k
				}
			}
		}
		a.Unlock()
		if n == 10 {
			if max != 8 {
				t.Fatalf("max peers %d", max)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("pairing timed out")
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Setenv("QUIETZONE_DISABLE_P2P", "1")
	if _, r, e := dial("Desktop"); e == nil || r == nil || r.StatusCode != 403 {
		t.Fatal("global policy ignored")
	}
}

func TestDirectSignalAcceptsSessionCookie(t *testing.T) {
	t.Setenv("QUIETZONE_DISABLE_P2P", "")
	a := &app{sessions: map[string]*session{}, media: &mediaConfig{}}
	key := randomID()
	a.sessions[key] = &session{member: member{ID: randomID(), Channel: 1}, seen: time.Now()}
	server := httptest.NewServer(http.HandlerFunc(a.directSignal))
	defer server.Close()
	dialer := websocket.Dialer{}
	header := http.Header{"Origin": {server.URL}, "User-Agent": {"Desktop"}, "Cookie": {sessionCookieName + "=" + key}}
	c, _, err := dialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), header)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if err := c.WriteJSON(map[string]any{"token": "", "channel": 1}); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		a.Lock()
		attached := a.sessions[key].direct != nil
		a.Unlock()
		if attached {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("cookie-authenticated direct socket was not attached")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

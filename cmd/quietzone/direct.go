package main

import (
	"encoding/json"
	"github.com/gorilla/websocket"
	"net/http"
	"os"
	"strings"
	"time"
)

func isMobile(ua string) bool {
	ua = strings.ToLower(ua)
	for _, v := range []string{"android", "iphone", "ipad", "mobile"} {
		if strings.Contains(ua, v) {
			return true
		}
	}
	return false
}

type directSocket struct {
	ws    *websocket.Conn
	peers map[string]*directSocket
	out   chan any
	done  chan struct{}
}

func (d *directSocket) send(m any) {
	select {
	case d.out <- m:
	default:
		d.ws.Close()
	}
}

// All changes to the pair graph happen under the app mutex. No SDP is stored.
func detachDirect(s *session) {
	d := s.direct
	if d == nil {
		return
	}
	s.direct = nil
	for edge, p := range d.peers {
		delete(p.peers, edge)
		p.send(map[string]any{"edge": edge, "close": true})
	}
	close(d.done)
	d.ws.Close()
}
func (a *app) directSignal(w http.ResponseWriter, r *http.Request) {
	if a.media == nil || os.Getenv("QUIETZONE_DISABLE_P2P") == "1" || isMobile(r.UserAgent()) || r.Header.Get("Origin") == "" {
		http.Error(w, "SFU only", 403)
		return
	}
	cookieToken := ""
	if c, err := r.Cookie(sessionCookieName); err == nil {
		cookieToken = c.Value
	}
	up := websocket.Upgrader{HandshakeTimeout: 5 * time.Second}
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(32768)
	ws.SetReadDeadline(time.Now().Add(6 * time.Second))
	var hello struct {
		Token   string
		Channel int
	}
	if ws.ReadJSON(&hello) != nil {
		return
	}
	key := hello.Token
	if key == "" {
		key = cookieToken
	}
	a.Lock()
	s := a.sessions[key]
	if s == nil || s.mobile || s.Blocked || s.Forced || s.Channel != hello.Channel || time.Since(s.seen) > 45*time.Second {
		a.Unlock()
		return
	}
	detachDirect(s)
	d := &directSocket{ws: ws, peers: map[string]*directSocket{}, out: make(chan any, 128), done: make(chan struct{})}
	s.direct = d
	for _, p := range a.sessions {
		if s == p || p.Channel != s.Channel || p.direct == nil || p.Blocked || p.Forced || p.mobile || len(p.direct.peers) >= 8 || len(d.peers) >= 8 || time.Since(p.seen) > 45*time.Second {
			continue
		}
		edge := randomID()
		d.peers[edge] = p.direct
		p.direct.peers[edge] = d
		stun := advertisedSTUN()
		d.send(map[string]any{"edge": edge, "peer": p.ID, "offer": true, "stun": stun})
		p.direct.send(map[string]any{"edge": edge, "peer": s.ID, "stun": stun})
	}
	a.Unlock()
	defer func() {
		a.Lock()
		defer a.Unlock()
		if s.direct == d {
			detachDirect(s)
		}
	}()
	go func() {
		defer ws.Close()
		t := time.NewTicker(10 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-d.done:
				return
			case <-t.C:
				if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
					return
				}
			case msg := <-d.out:
				ws.SetWriteDeadline(time.Now().Add(4 * time.Second))
				if ws.WriteJSON(msg) != nil {
					return
				}
			}
		}
	}()
	renew := func(string) error { return ws.SetReadDeadline(time.Now().Add(30 * time.Second)) }
	renew("")
	ws.SetPongHandler(renew)
	for {
		var m struct {
			Edge  string
			Data  json.RawMessage
			Close bool
		}
		if ws.ReadJSON(&m) != nil {
			return
		}
		a.Lock()
		if p := d.peers[m.Edge]; s.direct == d && p != nil {
			if m.Close {
				delete(d.peers, m.Edge)
				delete(p.peers, m.Edge)
				p.send(map[string]any{"edge": m.Edge, "close": true})
			} else if len(m.Data) > 0 {
				p.send(map[string]any{"edge": m.Edge, "data": m.Data})
			}
		}
		a.Unlock()
	}
}

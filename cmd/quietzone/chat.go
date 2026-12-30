package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image/jpeg"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

const imageLimit = 512 << 10

type liveSocket struct {
	ws   *websocket.Conn
	out  chan []byte
	done chan struct{}
}

func (c *liveSocket) send(data []byte) {
	select {
	case c.out <- data:
	default:
		c.ws.Close()
	}
}
func (c *liveSocket) write() {
	defer c.ws.Close()
	tick := time.NewTicker(12 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-c.done:
			return
		case data := <-c.out:
			c.ws.SetWriteDeadline(time.Now().Add(8 * time.Second))
			if c.ws.WriteMessage(websocket.TextMessage, data) != nil {
				return
			}
		case <-tick.C:
			if c.ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)) != nil {
				return
			}
		}
	}
}

// All snapshot serialization and queue ordering are protected by the app mutex.
// No socket writes wait for a recipient under that lock.
func (a *app) state(self *session) []byte {
	members := make([]member, 0, len(a.sessions))
	for _, s := range a.sessions {
		m := s.member
		if self == nil {
			m.Pref = ""
		}
		members = append(members, m)
	}
	bridged := make([]string, 0, len(a.bridgeMembers))
	for id := range a.bridgeMembers {
		bridged = append(bridged, id)
	}
	sort.Strings(bridged)
	for _, id := range bridged {
		members = append(members, a.bridgeMembers[id].member)
	}
	id := ""
	var epoch uint64
	if self != nil {
		id = self.ID
		epoch = self.epoch
	}
	b, _ := json.Marshal(map[string]any{"channels": a.channels, "members": members, "self": id, "voice": a.media != nil, "maxUsers": a.maxUsers, "images": a.images, "title": a.title, "revision": a.revision, "epoch": epoch})
	return b
}
func (a *app) notify() {
	a.revision++
	for _, s := range a.sessions {
		if s.live != nil {
			s.live.send(a.state(s))
		}
	}
}
func (a *app) removeSession(key string, s *session) {
	a.revoke(s)
	delete(a.sessions, key)
	if s.live != nil {
		s.live.ws.Close()
	}
}
func (a *app) expire(now time.Time) {
	changed := false
	for key, s := range a.sessions {
		if now.Sub(s.seen) > 45*time.Second {
			a.removeSession(key, s)
			changed = true
		}
	}
	if a.expireBridgeMembers(now) {
		changed = true
	}
	if changed {
		a.notify()
	}
}

type chatInput struct {
	Muted      *bool
	Moderation uint64
	Channel    int
	Epoch      uint64
	Text       string
	Image      string
}

func validImage(encoded string) bool {
	if len(encoded) > base64.StdEncoding.EncodedLen(imageLimit) {
		return false
	}
	b, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(b) > imageLimit {
		return false
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width > 1600 || cfg.Height > 1600 || cfg.Width < 1 || cfg.Height < 1 {
		return false
	}
	_, err = jpeg.Decode(bytes.NewReader(b))
	return err == nil
}

func (a *app) relay(key string, c *liveSocket, msg chatInput) string {
	msg.Text = strings.TrimSpace(msg.Text)
	if msg.Muted == nil && msg.Image == "" && (msg.Text == "" || utf8.RuneCountInString(msg.Text) > 500) {
		return "消息须为 1–500 字"
	}
	a.Lock()
	defer a.Unlock()
	s := a.sessions[key]
	if s == nil || s.live != c {
		return "登录已失效"
	}
	if msg.Muted != nil {
		// Presence only: never change server-enforced publishing permissions.
		if msg.Moderation == s.Moderation && !s.Forced && s.Muted != *msg.Muted {
			s.Muted = *msg.Muted
			a.notify()
		}
		return ""
	}
	if time.Since(s.lastChat) < time.Second {
		return "发送太快，请稍后重试"
	}
	s.lastChat = time.Now()
	if msg.Image != "" {
		if !a.images {
			return "图片聊天已关闭"
		}
		if msg.Text != "" {
			return "请单独发送图片"
		}
		a.Unlock()
		ok := validImage(msg.Image)
		a.Lock()
		if !ok {
			return "图片格式或尺寸不符合要求"
		}
		if a.sessions[key] != s || s.live != c || !a.images {
			return "无法发送图片"
		}
	}
	if s.Channel != msg.Channel || s.epoch != msg.Epoch {
		return "频道已切换，消息未发送"
	}
	a.chatID++
	// Only active connections receive the frame. There is no history or replay.
	b, _ := json.Marshal(map[string]any{"id": a.chatID, "revision": a.revision, "sender": s.ID, "channel": s.Channel, "name": s.Name, "text": msg.Text, "image": msg.Image, "at": time.Now().UTC()})
	for _, p := range a.sessions {
		if p.Channel == s.Channel && p.live != nil {
			p.live.send(b)
		}
	}
	return ""
}

func (a *app) events(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") == "" {
		http.Error(w, "origin required", 403)
		return
	}
	cookieToken := ""
	if c, err := r.Cookie(sessionCookieName); err == nil {
		cookieToken = c.Value
	}
	up := websocket.Upgrader{}
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(512)
	ws.SetReadDeadline(time.Now().Add(6 * time.Second))
	var hello struct{ Token string }
	if ws.ReadJSON(&hello) != nil {
		return
	}
	key := hello.Token
	if key == "" {
		key = cookieToken
	}
	c := &liveSocket{ws, make(chan []byte, 12), make(chan struct{})}
	a.Lock()
	s := a.sessions[key]
	if s == nil || time.Since(s.seen) > 45*time.Second {
		a.Unlock()
		ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4001, "expired"), time.Now().Add(time.Second))
		return
	}
	if s.live != nil {
		_ = s.live.ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4002, "replaced"), time.Now().Add(time.Second))
		s.live.ws.Close()
	}
	s.live = c
	s.seen = time.Now()
	c.send(a.state(s))
	a.Unlock()
	defer func() {
		a.Lock()
		if s.live == c {
			s.live = nil
		}
		a.Unlock()
		close(c.done)
	}()
	ws.SetReadLimit(720 << 10)
	ws.SetReadDeadline(time.Now().Add(38 * time.Second))
	ws.SetPongHandler(func(string) error {
		a.Lock()
		if s.live == c {
			s.seen = time.Now()
		}
		a.Unlock()
		return ws.SetReadDeadline(time.Now().Add(38 * time.Second))
	})
	go c.write()
	for {
		var msg chatInput
		if ws.ReadJSON(&msg) != nil {
			return
		}
		if problem := a.relay(key, c, msg); problem != "" {
			b, _ := json.Marshal(map[string]string{"error": problem})
			c.send(b)
		}
	}
}

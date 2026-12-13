package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"
)

func (m mediaConfig) upstream() *url.URL {
	u, _ := url.Parse(m.url)
	if u.Scheme == "ws" {
		u.Scheme = "http"
	} else {
		u.Scheme = "https"
	}
	return u
}

func (a *app) validGrant(raw string) bool {
	parts := strings.Split(raw, ".")
	if len(parts) != 3 {
		return false
	}
	dec := base64.RawURLEncoding.DecodeString
	mac := hmac.New(sha256.New, []byte(a.media.secret))
	mac.Write([]byte(parts[0] + "." + parts[1]))
	sig, err := dec(parts[2])
	if err != nil || !hmac.Equal(sig, mac.Sum(nil)) {
		return false
	}
	body, err := dec(parts[1])
	if err != nil {
		return false
	}
	var claims struct {
		Iss, Sub string
		Exp      int64
		Video    struct {
			Room     string
			RoomJoin bool
		}
	}
	if json.Unmarshal(body, &claims) != nil || claims.Exp <= time.Now().Unix() || claims.Iss != a.media.key || !claims.Video.RoomJoin {
		return false
	}
	a.Lock()
	defer a.Unlock()
	for _, s := range a.sessions {
		if claims.Sub == fmt.Sprintf("%s-%d", s.ID, s.voiceRevision) && claims.Video.Room == fmt.Sprintf("quietzone-%d", s.Channel) && time.Since(s.seen) < 45*time.Second {
			return true
		}
	}
	return false
}

func (a *app) signal(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" || (r.URL.Path != "/rtc" && r.URL.Path != "/rtc/validate" && r.URL.Path != "/rtc/v1") {
		http.NotFound(w, r)
		return
	}
	query := r.URL.Query()
	token := query.Get("access_token")
	if token == "" {
		token = strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	}
	if !a.validGrant(token) {
		http.Error(w, "invalid voice session", 401)
		return
	}
	query.Set("access_token", token)
	r.URL.RawQuery = query.Encode()
	r.Header.Del("Authorization")
	httputil.NewSingleHostReverseProxy(a.media.upstream()).ServeHTTP(w, r)
}

func (a *app) expireSessions() {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for now := range tick.C {
		a.Lock()
		for k, s := range a.sessions {
			if now.Sub(s.seen) > 45*time.Second {
				a.revoke(s)
				delete(a.sessions, k)
			}
		}
		a.Unlock()
	}
}

// Called under the session lock. Snapshot identity before the channel changes.
func (a *app) revoke(s *session) {
	detachDirect(s)
	if a.media == nil {
		return
	}
	m := *a.media
	room := fmt.Sprintf("quietzone-%d", s.Channel)
	identity := fmt.Sprintf("%s-%d", s.ID, s.voiceRevision)
	go func() {
		for _, delay := range []time.Duration{0, 500 * time.Millisecond, 2 * time.Second} {
			time.Sleep(delay)
			if !m.remove(room, identity) && delay == 2*time.Second {
				log.Print("LiveKit removal not confirmed")
			}
		}
	}()
}

func (m mediaConfig) remove(room, identity string) bool {
	enc := base64.RawURLEncoding.EncodeToString
	claims, _ := json.Marshal(map[string]any{"iss": m.key, "exp": time.Now().Add(15 * time.Second).Unix(), "video": map[string]any{"room": room, "roomAdmin": true}})
	body := enc([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + enc(claims)
	mac := hmac.New(sha256.New, []byte(m.secret))
	mac.Write([]byte(body))
	payload, _ := json.Marshal(map[string]string{"room": room, "identity": identity})
	req, err := http.NewRequest("POST", m.upstream().JoinPath("twirp/livekit.RoomService/RemoveParticipant").String(), bytes.NewReader(payload))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+body+"."+enc(mac.Sum(nil)))
	client := http.Client{Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == 200 || res.StatusCode == 404
}

package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

type mediaConfig struct{ url, key, secret string }

func (m mediaConfig) issue(w http.ResponseWriter, s *session) {
	enc := base64.RawURLEncoding.EncodeToString
	grant := map[string]any{"roomJoin": true, "room": fmt.Sprintf("quietzone-%d", s.Channel), "canSubscribe": true, "canPublish": !s.Forced, "canPublishData": false, "canPublishSources": []string{"microphone"}}
	if s.Forced {
		delete(grant, "canPublishSources")
	}
	claims, _ := json.Marshal(map[string]any{"iss": m.key, "sub": fmt.Sprintf("%s-%d", s.ID, s.voiceRevision), "name": s.Name, "exp": time.Now().Add(30 * time.Second).Unix(), "video": grant})
	body := enc([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + enc(claims)
	mac := hmac.New(sha256.New, []byte(m.secret))
	mac.Write([]byte(body))
	json.NewEncoder(w).Encode(map[string]string{"url": m.url, "token": body + "." + enc(mac.Sum(nil))})
}

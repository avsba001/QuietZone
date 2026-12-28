package main

import (
	"crypto/subtle"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	bridgeMemberLease = 15 * time.Second
	maxBridgeMembers  = 64
)

// bridgeMember is the server-side view of a TeamSpeak-origin member registered by
// the optional bridge. Its ID is stable across TS3 reconnects and never contains
// a dash, so LiveKit identities can be "<id>-<voice revision>".
type bridgeMember struct {
	member member
	seen   time.Time
}

type bridgeMemberInput struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Channel int    `json:"channel"`
}

func validBridgeID(id string) bool {
	if len(id) < 8 || len(id) > 64 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '_' {
			return false
		}
	}
	return true
}

func bridgeName(raw string) (string, bool) {
	name := strings.TrimSpace(raw)
	if name == "" || utf8.RuneCountInString(name) > 24 || strings.ContainsAny(name, "\r\n\x00") {
		return "", false
	}
	return name, true
}

// replaceBridgeMembers applies one complete roster snapshot from the bridge.
// Caller holds a.Mutex. The bridge token is an internal shared secret and the
// endpoint is disabled unless QUIETZONE_BRIDGE_TOKEN is configured.
func (a *app) replaceBridgeMembers(w http.ResponseWriter, r *http.Request, inputs []bridgeMemberInput) bool {
	if a.bridgeToken == "" {
		http.NotFound(w, r)
		return false
	}
	got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(got), []byte(a.bridgeToken)) != 1 {
		http.Error(w, "需要桥接令牌", http.StatusUnauthorized)
		return false
	}
	if len(inputs) > maxBridgeMembers {
		http.Error(w, "虚拟成员过多", http.StatusBadRequest)
		return false
	}
	next := make(map[string]bridgeMember, len(inputs))
	now := time.Now()
	for _, input := range inputs {
		if !validBridgeID(input.ID) {
			http.Error(w, "无效的虚拟成员 ID", http.StatusBadRequest)
			return false
		}
		if _, duplicate := next[input.ID]; duplicate {
			http.Error(w, "虚拟成员 ID 重复", http.StatusBadRequest)
			return false
		}
		name, ok := bridgeName(input.Name)
		if !ok {
			http.Error(w, "无效的虚拟成员昵称", http.StatusBadRequest)
			return false
		}
		if findChannel(a.channels, input.Channel) == nil {
			http.Error(w, "频道不存在", http.StatusBadRequest)
			return false
		}
		for _, s := range a.sessions {
			if s.ID == input.ID {
				http.Error(w, "虚拟成员 ID 与在线成员冲突", http.StatusBadRequest)
				return false
			}
		}
		next[input.ID] = bridgeMember{member: member{ID: input.ID, Name: name, Channel: input.Channel, Bridge: true}, seen: now}
	}
	a.bridgeMembers = next
	return true
}

func (a *app) expireBridgeMembers(now time.Time) bool {
	changed := false
	for id, entry := range a.bridgeMembers {
		if now.Sub(entry.seen) > bridgeMemberLease {
			delete(a.bridgeMembers, id)
			changed = true
		}
	}
	return changed
}

package main

import "time"

// A channel number alone cannot distinguish leaving and returning to a room.
type voiceBinding struct {
	memberID string
	channel  int
	revision uint64
}

func (a *app) binding(key string) (voiceBinding, bool) {
	a.Lock()
	defer a.Unlock()
	s := a.sessions[key]
	if s == nil || time.Since(s.seen) > 45*time.Second {
		return voiceBinding{}, false
	}
	return voiceBinding{s.ID, s.Channel, s.voiceRevision}, true
}

func (a *app) canPair(left, right voiceBinding) bool {
	a.Lock()
	defer a.Unlock()
	if left.channel != right.channel || left.memberID == right.memberID {
		return false
	}
	found := 0
	now := time.Now()
	for _, s := range a.sessions {
		if now.Sub(s.seen) > 45*time.Second {
			continue
		}
		current := voiceBinding{s.ID, s.Channel, s.voiceRevision}
		if current == left || current == right {
			found++
		}
	}
	return found == 2
}

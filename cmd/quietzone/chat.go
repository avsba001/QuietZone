package main

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

const chatLimit = 50

type chatMessage struct {
	ID   uint64    `json:"id"`
	Name string    `json:"name"`
	Text string    `json:"text"`
	At   time.Time `json:"at"`
}

// Called under the app lock, so a concurrent move cannot redirect a message.
func (a *app) postChat(w http.ResponseWriter, self *session, channel int, text string, now time.Time) bool {
	if self == nil {
		http.Error(w, "请先加入", http.StatusUnauthorized)
		return false
	}
	if self.Channel != channel {
		http.Error(w, "频道已切换，消息未发送", http.StatusConflict)
		return false
	}
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > 500 {
		http.Error(w, "消息须为 1–500 字", http.StatusBadRequest)
		return false
	}
	if now.Sub(self.lastChat) < time.Second {
		http.Error(w, "发送太快，请稍后重试", http.StatusTooManyRequests)
		return false
	}
	self.lastChat = now
	a.chatID++
	if a.chat == nil {
		a.chat = make(map[int][]chatMessage)
	}
	items := a.chat[channel]
	if len(items) == chatLimit {
		copy(items, items[1:])
		items = items[:chatLimit-1]
	}
	a.chat[channel] = append(items, chatMessage{a.chatID, self.Name, text, now.UTC()})
	return true
}

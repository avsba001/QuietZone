package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const defaultTitle = "quietzone 频道树"

func (a *app) loadTitle() error {
	if _, err := a.db.Exec(`CREATE TABLE IF NOT EXISTS site_settings (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
 INSERT OR IGNORE INTO site_settings (id,title) VALUES (1,?)`, defaultTitle); err != nil {
		return err
	}
	return a.db.QueryRow("SELECT title FROM site_settings WHERE id=1").Scan(&a.title)
}

func (a *app) saveTitle(w http.ResponseWriter, self *session, input *string) bool {
	if self == nil || !self.Admin {
		http.Error(w, "需要管理员权限", http.StatusForbidden)
		return false
	}
	if input == nil || utf8.RuneCountInString(*input) > 80 || strings.IndexFunc(*input, unicode.IsControl) >= 0 {
		http.Error(w, "标题须为 80 字以内的单行文字", http.StatusBadRequest)
		return false
	}
	title := strings.TrimSpace(*input)
	if title == "" {
		title = defaultTitle
	}
	if _, err := a.db.Exec("UPDATE site_settings SET title=? WHERE id=1", title); err != nil {
		http.Error(w, "保存失败", http.StatusInternalServerError)
		return false
	}
	a.title = title
	return true
}

type linkDirection struct {
	Route     string `json:"route"`
	Attempt   bool   `json:"attempt"`
	Receiving string `json:"receiving"`
}

type linkReport struct {
	Channel   int                      `json:"channel"`
	Epoch     uint64                   `json:"epoch"`
	Connected bool                     `json:"connected"`
	Muted     bool                     `json:"muted"`
	Links     map[string]linkDirection `json:"links"`
	updated   time.Time
}

func (a *app) voiceLinks(w http.ResponseWriter, self *session, report *linkReport, now time.Time) {
	if self == nil {
		http.Error(w, "请先加入", http.StatusUnauthorized)
		return
	}
	if report == nil || report.Channel != self.Channel || report.Epoch != self.epoch || len(report.Links) > a.maxUsers {
		http.Error(w, "语音状态已变化", http.StatusConflict)
		return
	}
	peers := make(map[string]*session, len(a.sessions))
	for _, peer := range a.sessions {
		peers[peer.ID] = peer
	}
	for id, link := range report.Links {
		peer := peers[id]
		if !report.Connected || peer == nil || peer == self || peer.Channel != self.Channel ||
			(link.Route != "p2p" && link.Route != "sfu" && link.Route != "") ||
			(link.Receiving != "sound" && link.Receiving != "quiet" && link.Receiving != "waiting") {
			delete(report.Links, id)
		}
	}
	report.updated = now
	self.linkReport = report
	if !self.Admin {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	reports := make(map[string]*linkReport)
	for id, peer := range peers {
		item := peer.linkReport
		if item != nil && item.Channel == peer.Channel && item.Epoch == peer.epoch && now.Sub(item.updated) < 8*time.Second {
			reports[id] = item
		}
	}
	_ = json.NewEncoder(w).Encode(reports)
}

package main

import (
	"encoding/json"
	"math"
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

type linkDiagnostics struct {
	RTTMs           *float64 `json:"rttMs,omitempty"`
	JitterMs        *float64 `json:"jitterMs,omitempty"`
	LossPct         *float64 `json:"lossPct,omitempty"`
	InKbps          *float64 `json:"inKbps,omitempty"`
	LocalCandidate  string   `json:"localCandidate,omitempty"`
	RemoteCandidate string   `json:"remoteCandidate,omitempty"`
	Protocol        string   `json:"protocol,omitempty"`
}

type linkDirection struct {
	Route     string           `json:"route"`
	Attempt   bool             `json:"attempt"`
	Receiving string           `json:"receiving"`
	Diag      *linkDiagnostics `json:"diag,omitempty"`
}

func boundedMetric(value *float64, min, max float64) *float64 {
	if value == nil || math.IsNaN(*value) || math.IsInf(*value, 0) || *value < min || *value > max {
		return nil
	}
	v := *value
	return &v
}

func cleanLinkDiagnostics(d *linkDiagnostics) *linkDiagnostics {
	if d == nil {
		return nil
	}
	out := &linkDiagnostics{
		RTTMs:    boundedMetric(d.RTTMs, 0, 600000),
		JitterMs: boundedMetric(d.JitterMs, 0, 600000),
		LossPct:  boundedMetric(d.LossPct, 0, 100),
		InKbps:   boundedMetric(d.InKbps, 0, 100000),
	}
	if candidateTypes[d.LocalCandidate] {
		out.LocalCandidate = d.LocalCandidate
	}
	if candidateTypes[d.RemoteCandidate] {
		out.RemoteCandidate = d.RemoteCandidate
	}
	if d.Protocol == "udp" || d.Protocol == "tcp" {
		out.Protocol = d.Protocol
	}
	if out.RTTMs == nil && out.JitterMs == nil && out.LossPct == nil && out.InKbps == nil && out.LocalCandidate == "" && out.RemoteCandidate == "" && out.Protocol == "" {
		return nil
	}
	return out
}

var candidateTypes = map[string]bool{"host": true, "srflx": true, "prflx": true, "relay": true}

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
			continue
		}
		switch link.Route {
		case "p2p", "sfu":
			link.Diag = cleanLinkDiagnostics(link.Diag)
		default:
			link.Diag = nil
		}
		report.Links[id] = link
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

package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
)

type audioProfile struct {
	Level  int  `json:"level"`
	Kbps   int  `json:"kbps"`
	Music  bool `json:"music"`
	Stereo bool `json:"stereo"`
	DTX    bool `json:"dtx"`
}

var rates = [...]int{0, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192}
var defaultAudio = audioProfile{Level: 6, Kbps: 48, DTX: true}

func (p audioProfile) valid() bool {
	return p.Level >= 0 && p.Level < len(rates) && p.Kbps >= 6 && p.Kbps <= 320 && (p.Level == 0 || rates[p.Level] == p.Kbps)
}
func (a *app) loadAudio() error {
	if _, err := a.db.Exec(`CREATE TABLE IF NOT EXISTS channel_audio(id INTEGER PRIMARY KEY,profile TEXT NOT NULL,inherit INTEGER NOT NULL)`); err != nil {
		return err
	}
	for i := range a.channels {
		c := &a.channels[i]
		c.Audio = defaultAudio
		var data string
		err := a.db.QueryRow(`SELECT profile,inherit FROM channel_audio WHERE id=?`, c.ID).Scan(&data, &c.Inherit)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return err
		}
		if json.Unmarshal([]byte(data), &c.Audio) != nil || !c.Audio.valid() {
			return errors.New("invalid channel audio profile")
		}
	}
	return resolveAudio(a.channels)
}
func resolveAudio(list []channel) error {
	byID := map[int]*channel{}
	for i := range list {
		c := &list[i]
		byID[c.ID] = c
		if c.Parent == 0 {
			c.Inherit = false
		}
	}
	for i := range list {
		p := &list[i]
		for depth := 0; p.Inherit; depth++ {
			p = byID[p.Parent]
			if p == nil || depth >= len(list) {
				return errors.New("频道层级异常")
			}
		}
		list[i].Audio = p.Audio
	}
	return nil
}
func saveAudio(tx *sql.Tx, list []channel) error {
	if err := resolveAudio(list); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM channel_audio`); err != nil {
		return err
	}
	for _, c := range list {
		data, _ := json.Marshal(c.Audio)
		if _, err := tx.Exec(`INSERT INTO channel_audio VALUES(?,?,?)`, c.ID, string(data), c.Inherit); err != nil {
			return err
		}
	}
	return nil
}
func (a *app) setAudio(id int, p audioProfile, inherit bool) error {
	list := slices.Clone(a.channels)
	i := slices.IndexFunc(list, func(c channel) bool { return c.ID == id })
	if i < 0 {
		return errors.New("频道不存在")
	}
	if inherit && list[i].Parent == 0 {
		return errors.New("顶级频道不能继承")
	}
	if !inherit && !p.valid() {
		return errors.New("音质档位与码率不匹配，或超出 6–320 kbps")
	}
	list[i].Inherit = inherit
	if !inherit {
		list[i].Audio = p
	}
	fail := errors.New("保存音质失败")
	tx, err := a.db.Begin()
	if err != nil {
		return fail
	}
	defer tx.Rollback()
	if saveAudio(tx, list) != nil || tx.Commit() != nil {
		return fail
	}
	a.channels = list
	return nil
}

package main

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

func (a *app) loadTree() error {
	// Migrate the old preview once. Keep the ID high-water mark after deletions.
	_, err := a.db.Exec(`CREATE TABLE IF NOT EXISTS channel_order(id INTEGER PRIMARY KEY AUTOINCREMENT,parent INTEGER NOT NULL,name TEXT NOT NULL,pos INTEGER NOT NULL);
 INSERT INTO channel_order(id,parent,name,pos) SELECT id,coalesce(parent,0),name,id FROM channels WHERE NOT EXISTS (SELECT 1 FROM channel_order);`)
	if err != nil {
		return err
	}
	rows, err := a.db.Query(`SELECT id,parent,name FROM channel_order ORDER BY pos,id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	a.channels = nil
	for rows.Next() {
		var c channel
		if err := rows.Scan(&c.ID, &c.Parent, &c.Name); err != nil {
			return err
		}
		a.channels = append(a.channels, c)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if err := a.loadAccess(); err != nil {
		return err
	}
	if err := a.loadAudio(); err != nil {
		return err
	}
	return a.db.QueryRow(`SELECT seq+1 FROM sqlite_sequence WHERE name='channel_order'`).Scan(&a.nextID)
}

// Called with the app lock held; only publish the new snapshot after commit.
func (a *app) editChannel(action string, id int, name string) error {
	return a.placeChannel(action, id, name, 0)
}

func (a *app) placeChannel(action string, id int, name string, anchor int) error {
	list := slices.Clone(a.channels)
	idx := slices.IndexFunc(list, func(c channel) bool { return c.ID == id })
	if idx < 0 && !(action == "create" && id == 0) {
		return errors.New("频道不存在，请刷新")
	}
	name = strings.TrimSpace(name)
	if action == "create" || action == "rename" {
		if name == "" || utf8.RuneCountInString(name) > 32 || strings.ContainsAny(name, "\r\n\x00") {
			return errors.New("请输入 1 到 32 个字符的频道名称")
		}
		parent := id
		if action == "rename" {
			parent = list[idx].Parent
		}
		for _, c := range list {
			if c.Parent == parent && strings.EqualFold(c.Name, name) && (action == "create" || c.ID != id) {
				return errors.New("同级频道名称已存在")
			}
		}
	}
	switch action {
	case "before", "after", "inside", "root":
		item := list[idx]
		if id == anchor {
			return errors.New("不能移到自身")
		}
		list = slices.Delete(list, idx, idx+1)
		pos := len(list)
		item.Parent = 0
		if action != "root" {
			j := slices.IndexFunc(list, func(c channel) bool { return c.ID == anchor })
			if j < 0 {
				return errors.New("目标频道不存在")
			}
			if action == "inside" {
				item.Parent = anchor
			} else {
				item.Parent = list[j].Parent
				pos = j
				if action == "after" {
					pos++
				}
			}
		}
		parents := make(map[int]int, len(list))
		for _, c := range list {
			if c.Parent == item.Parent && strings.EqualFold(c.Name, item.Name) {
				return errors.New("目标层级已有同名频道")
			}
			parents[c.ID] = c.Parent
		}
		for p := item.Parent; p != 0; p = parents[p] {
			if p == id {
				return errors.New("不能移入自己的子频道")
			}
		}
		list = slices.Insert(list, pos, item)
	case "create":
		list = append(list, channel{ID: a.nextID, Parent: id, Name: name, Audio: defaultAudio, Inherit: id != 0})
	case "rename":
		list[idx].Name = name
	case "delete":
		if id == 1 {
			return errors.New("不能删除默认大厅")
		}
		for _, c := range list {
			if c.Parent == id {
				return errors.New("请先移除子频道")
			}
		}
		for _, s := range a.sessions {
			if s.Channel == id {
				return errors.New("频道仍有在线成员")
			}
		}
		list = slices.Delete(list, idx, idx+1)
	case "up", "down":
		step := 1
		if action == "up" {
			step = -1
		}
		j := idx + step
		for j >= 0 && j < len(list) && list[j].Parent != list[idx].Parent {
			j += step
		}
		if j < 0 || j >= len(list) {
			return errors.New("已到同级边界")
		}
		list[idx], list[j] = list[j], list[idx]
	default:
		return errors.New("未知频道操作")
	}
	fail := errors.New("保存频道失败")
	tx, err := a.db.Begin()
	if err != nil {
		return fail
	}
	defer tx.Rollback()
	if err := resolveAccess(list); err != nil {
		return err
	}
	if err := saveAudio(tx, list); err != nil {
		return fail
	}
	if action == "delete" {
		if _, err = tx.Exec("DELETE FROM channel_access WHERE id=?", id); err != nil {
			return fail
		}
		if _, err = tx.Exec("DELETE FROM channel_grants WHERE source=?", id); err != nil {
			return fail
		}
		if _, err = tx.Exec(`DELETE FROM channel_order WHERE id=?`, id); err != nil {
			return fail
		}
	}
	for i, c := range list {
		if i < len(a.channels) && a.channels[i] == c {
			continue
		}
		if _, err = tx.Exec(`INSERT INTO channel_order(id,parent,name,pos) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent=excluded.parent,name=excluded.name,pos=excluded.pos`, c.ID, c.Parent, c.Name, i+1); err != nil {
			return fail
		}
	}
	if tx.Commit() != nil {
		return fail
	}
	a.channels = list
	if action == "create" {
		a.nextID++
	}
	return nil
}

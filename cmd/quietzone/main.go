package main

import (
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type channel struct {
	ID     int    `json:"id"`
	Parent int    `json:"parent"`
	Name   string `json:"name"`
}

type member struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Channel int    `json:"channel"`
	Admin   bool   `json:"admin"`
}

type session struct {
	member
	seen time.Time
}

type app struct {
	sync.Mutex
	channels []channel
	sessions map[string]*session
	admin    string
}

func setup(db *sql.DB, admin string) (*app, error) {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS channels(id INTEGER PRIMARY KEY, parent INTEGER REFERENCES channels(id), name TEXT NOT NULL);
 INSERT OR IGNORE INTO channels(id,parent,name) VALUES (1,NULL,'大厅'),(2,NULL,'交流区'),(3,2,'讨论室'),(4,2,'协作室'),(5,NULL,'休息区');`)
	if err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT id,coalesce(parent,0),name FROM channels ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	a := &app{sessions: make(map[string]*session), admin: admin}
	for rows.Next() {
		var c channel
		if err := rows.Scan(&c.ID, &c.Parent, &c.Name); err != nil {
			return nil, err
		}
		a.channels = append(a.channels, c)
	}
	return a, rows.Err()
}

func randomID() string { var b [24]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }

func (a *app) api(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	isRead := r.URL.Path == "/api/tree"
	if isRead && r.Method != "GET" || !isRead && r.Method != "POST" {
		http.Error(w, "Method not allowed", 405)
		return
	}
	var input struct {
		Name, Password, Member string
		Channel                int
	}
	if !isRead {
		if !strings.EqualFold(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]), "application/json") {
			http.Error(w, "JSON required", 415)
			return
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input); err != nil {
			http.Error(w, "Invalid input", 400)
			return
		}
	}
	a.Lock()
	defer a.Unlock()
	now := time.Now()
	for key, s := range a.sessions {
		if now.Sub(s.seen) > 45*time.Second {
			delete(a.sessions, key)
		}
	}
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	self := a.sessions[key]
	if self != nil {
		self.seen = now
	}
	switch r.URL.Path {
	case "/api/join":
		admin := a.admin != "" && subtle.ConstantTimeCompare([]byte(input.Password), []byte(a.admin)) == 1
		if input.Password != "" && !admin {
			http.Error(w, "口令不正确", 403)
			return
		}
		name := []rune(strings.TrimSpace(input.Name))
		if len(name) > 24 {
			name = name[:24]
		}
		if len(name) == 0 {
			name = []rune("访客")
		}
		if self == nil && len(a.sessions) >= 10 {
			http.Error(w, "房间已满", 409)
			return
		}
		if self != nil {
			delete(a.sessions, key)
		}
		key = randomID()
		self = &session{member: member{ID: randomID(), Name: string(name), Channel: 1, Admin: admin}, seen: now}
		a.sessions[key] = self
		json.NewEncoder(w).Encode(map[string]string{"token": key})
		return
	case "/api/tree":
	case "/api/switch", "/api/move", "/api/leave":
		if self == nil {
			http.Error(w, "请先加入", 401)
			return
		}
		if r.URL.Path == "/api/leave" {
			delete(a.sessions, key)
			w.WriteHeader(204)
			return
		}
		target := self
		if r.URL.Path == "/api/move" {
			if !self.Admin {
				http.Error(w, "需要管理员权限", 403)
				return
			}
			target = nil
			for _, s := range a.sessions {
				if s.ID == input.Member {
					target = s
					break
				}
			}
			if target == nil {
				http.Error(w, "成员已离线", 404)
				return
			}
		}
		found := false
		for _, c := range a.channels {
			if c.ID == input.Channel {
				found = true
				break
			}
		}
		if !found {
			http.Error(w, "频道不存在", 404)
			return
		}
		target.Channel = input.Channel
	default:
		http.NotFound(w, r)
		return
	}
	members := make([]member, 0, len(a.sessions))
	for _, s := range a.sessions {
		members = append(members, s.member)
	}
	var me string
	if self != nil {
		me = self.ID
	}
	json.NewEncoder(w).Encode(struct {
		Channels []channel `json:"channels"`
		Members  []member  `json:"members"`
		Self     string    `json:"self"`
	}{a.channels, members, me})
}

func main() {
	addr := flag.String("listen", "127.0.0.1:8445", "loopback preview address")
	file := flag.String("db", "private/channels.sqlite", "SQLite path")
	flag.Parse()
	if !strings.HasPrefix(*addr, "127.0.0.1:") {
		log.Fatal("channel preview requires loopback")
	}
	if err := os.MkdirAll("private", 0700); err != nil {
		log.Fatal(err)
	}
	db, err := sql.Open("sqlite", *file)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	a, err := setup(db, os.Getenv("QUIETZONE_ADMIN"))
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/", a.api)
	mux.HandleFunc("/lab/tree-ui.mjs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		http.ServeFile(w, r, "lab/tree-ui.mjs")
	})
	mux.HandleFunc("/lab/tree-ui.css", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "lab/tree-ui.css") })
	mux.HandleFunc("/{$}", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "frontend/tree.html") })
	server := &http.Server{Addr: *addr, Handler: mux, ReadTimeout: 8 * time.Second, WriteTimeout: 8 * time.Second}
	log.Printf("Channel preview: http://%s", *addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

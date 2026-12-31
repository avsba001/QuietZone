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
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"

	_ "modernc.org/sqlite"
)

type channel struct {
	Locked            bool `json:"locked"`
	PasswordInherited bool `json:"passwordInherited"`
	source            int
	secret            credential
	Audio             audioProfile `json:"audio"`
	Inherit           bool         `json:"inherit"`
	ID                int          `json:"id"`
	Parent            int          `json:"parent"`
	Name              string       `json:"name"`
}

type member struct {
	Muted      bool   `json:"muted"`
	Pref       string `json:"pref,omitempty"`
	Forced     bool   `json:"forced"`
	Moderation uint64 `json:"moderation"`
	Blocked    bool   `json:"blocked"`
	Bridge     bool   `json:"bridge,omitempty"`
	ID         string `json:"id"`
	Name       string `json:"name"`
	Channel    int    `json:"channel"`
	Admin      bool   `json:"admin"`
}

type session struct {
	linkReport    *linkReport
	lastChat      time.Time
	live          *liveSocket
	epoch         uint64
	direct        *directSocket
	mobile        bool
	voiceRevision uint64
	member
	seen time.Time
}

type app struct {
	title             string
	pin               string
	images            bool
	revision          uint64
	chatID            uint64
	db                *sql.DB
	nextID            int
	media             *mediaConfig
	passwordThrottles map[string]passwordThrottle
	trustedProxies    []netip.Prefix
	bridgeToken       string
	bridgeMembers     map[string]bridgeMember
	sync.Mutex
	channels []channel
	sessions map[string]*session
	maxUsers int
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
	a := &app{sessions: make(map[string]*session), admin: admin, maxUsers: defaultMaxUsers}
	for rows.Next() {
		var c channel
		if err := rows.Scan(&c.ID, &c.Parent, &c.Name); err != nil {
			return nil, err
		}
		a.channels = append(a.channels, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	a.db = db
	if _, err := db.Exec("CREATE TABLE IF NOT EXISTS chat_settings(id INTEGER PRIMARY KEY, images INTEGER NOT NULL); INSERT OR IGNORE INTO chat_settings VALUES(1,0)"); err != nil {
		return nil, err
	}
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS login_tokens(digest BLOB PRIMARY KEY, member_id TEXT NOT NULL, name TEXT NOT NULL, admin INTEGER NOT NULL, pref TEXT NOT NULL DEFAULT '', credential TEXT NOT NULL, expires INTEGER NOT NULL)`); err != nil {
		return nil, err
	}
	if err := db.QueryRow("SELECT images FROM chat_settings WHERE id=1").Scan(&a.images); err != nil {
		return nil, err
	}
	if err := a.loadTitle(); err != nil {
		return nil, err
	}
	if err := a.loadTree(); err != nil {
		return nil, err
	}
	return a, nil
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
		Remember                     bool
		Anchor                       int
		Audio                        audioProfile
		Inherit                      bool
		Name, Password, Member, Pref string
		Action                       string
		Images                       *bool
		Title                        *string
		Report                       *linkReport
		Channel                      int
		Members                      []bridgeMemberInput
	}
	if !isRead {
		if !strings.EqualFold(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]), "application/json") {
			http.Error(w, "JSON required", 415)
			return
		}
		limit := int64(4096)
		if r.URL.Path == "/api/voice-links" {
			limit = 32768
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit)).Decode(&input); err != nil {
			http.Error(w, "Invalid input", 400)
			return
		}
	}
	a.Lock()
	defer a.Unlock()
	now := time.Now()
	a.expire(now)
	key, fromCookie := sessionRequestToken(r)
	self := a.sessions[key]
	if self == nil && r.URL.Path == "/api/tree" {
		if restoredKey, restored, ok := a.restoreRememberLogin(w, r, now); ok {
			key, self = restoredKey, restored
			a.notify()
		}
	}
	if self == nil && fromCookie && r.URL.Path != "/api/join" {
		clearSessionCookie(w, r)
	}
	if self != nil && r.URL.Path != "/api/voice-links" {
		self.seen = now
	}
	switch r.URL.Path {
	case "/api/bridge/members":
		if !a.replaceBridgeMembers(w, r, input.Members) {
			return
		}
	case "/api/direct-policy", "/api/moderate":
		if self == nil || !self.Admin {
			http.Error(w, "需要管理员权限", 403)
			return
		}
		moderate := r.URL.Path == "/api/moderate"
		if (moderate && input.Action != "mute" && input.Action != "release") || (!moderate && input.Action != "block" && input.Action != "allow") {
			http.Error(w, "invalid action", 400)
			return
		}
		var peer *session
		for _, s := range a.sessions {
			if s.ID == input.Member {
				peer = s
				break
			}
		}
		if peer == nil {
			http.Error(w, "成员已离线", 404)
			return
		}
		if moderate {
			if peer == self {
				http.Error(w, "不能对自己操作", 400)
				return
			}
			forced := input.Action == "mute"
			if peer.Forced != forced {
				a.revoke(peer)
				peer.voiceRevision++
				peer.Moderation++
				peer.Forced = forced
				peer.Muted = true
			}
			break
		}
		peer.Blocked = input.Action == "block"
		if peer.Blocked {
			detachDirect(peer)
		}
	case "/api/channel-password":
		if !a.configureAccess(w, key, self, input.Channel, input.Action, input.Password) {
			return
		}
	case "/api/channel":
		if self == nil || !self.Admin {
			http.Error(w, "需要管理员权限", 403)
			return
		}
		if err := a.placeChannel(input.Action, input.Channel, input.Name, input.Anchor); err != nil {
			http.Error(w, err.Error(), 409)
			return
		}
	case "/api/audio":
		if self == nil || !self.Admin {
			http.Error(w, "需要管理员权限", 403)
			return
		}
		if err := a.setAudio(input.Channel, input.Audio, input.Inherit); err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
	case "/api/voice":
		if self == nil {
			http.Error(w, "请先加入", 401)
			return
		}
		if a.media == nil {
			http.Error(w, "未配置语音服务", 503)
			return
		}
		if input.Channel != self.Channel {
			http.Error(w, "频道已变化", 409)
			return
		}
		a.media.issue(w, self)
		return
	case "/api/join":
		admin := a.admin != "" && subtle.ConstantTimeCompare([]byte(input.Password), []byte(a.admin)) == 1
		if !admin && subtle.ConstantTimeCompare([]byte(input.Password), []byte(a.pin)) != 1 {
			http.Error(w, "口令不正确", 403)
			return
		}
		name := []rune(strings.TrimSpace(input.Name))
		if len(name) > 24 {
			name = name[:24]
		}
		if strings.IndexFunc(string(name), func(r rune) bool {
			return !unicode.IsSpace(r) && !unicode.IsControl(r) && !unicode.Is(unicode.Cf, r) && !unicode.IsMark(r) && r != '\u2800' && r != '\u3164'
		}) < 0 {
			http.Error(w, "请输入昵称", 400)
			return
		}
		if self == nil && len(a.sessions) >= a.maxUsers {
			http.Error(w, "房间已满", 409)
			return
		}
		a.deleteRememberToken(rememberCookieValue(r))
		if self != nil {
			a.removeSession(key, self)
		}
		key = randomID()
		self = &session{member: member{ID: randomID(), Name: string(name), Channel: 1, Admin: admin}, seen: now}
		self.mobile = isMobile(r.UserAgent())
		if len(input.Pref) == 32 {
			if _, err := hex.DecodeString(input.Pref); err == nil {
				self.Pref = input.Pref
			}
		}
		a.sessions[key] = self
		setSessionCookie(w, r, key)
		if input.Remember {
			if raw, err := a.createRememberLogin(self, now); err == nil {
				setRememberCookie(w, r, raw)
			} else {
				clearRememberCookie(w, r)
			}
		} else {
			clearRememberCookie(w, r)
		}
		a.notify()
		json.NewEncoder(w).Encode(map[string]string{"token": key})
		return
	case "/api/tree":
	case "/api/site-title":
		if !a.saveTitle(w, self, input.Title) {
			return
		}
	case "/api/voice-links":
		a.voiceLinks(w, self, input.Report, now)
		return
	case "/api/images":
		if self == nil || !self.Admin {
			http.Error(w, "需要管理员权限", 403)
			return
		}
		if input.Images == nil {
			http.Error(w, "缺少开关值", 400)
			return
		}
		if _, err := a.db.Exec("UPDATE chat_settings SET images=? WHERE id=1", *input.Images); err != nil {
			http.Error(w, "保存失败", 500)
			return
		}
		a.images = *input.Images
	case "/api/switch", "/api/move", "/api/leave":
		if r.URL.Path == "/api/leave" {
			if self != nil {
				a.removeSession(key, self)
				a.notify()
			}
			a.deleteRememberToken(rememberCookieValue(r))
			clearSessionCookie(w, r)
			clearRememberCookie(w, r)
			w.WriteHeader(204)
			return
		}
		if self == nil {
			http.Error(w, "请先加入", 401)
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
		if findChannel(a.channels, input.Channel) == nil {
			http.Error(w, "频道不存在", 404)
			return
		}
		if r.URL.Path == "/api/switch" && !a.authorizeSwitch(w, r, key, self, input.Channel, input.Password, input.Remember) {
			return
		}
		if target.Channel != input.Channel {
			a.revoke(target)
			target.Channel = input.Channel
			target.epoch++
			target.voiceRevision++
		}
	default:
		http.NotFound(w, r)
		return
	}
	if !isRead {
		a.notify()
	}
	w.Write(a.state(self))
}

const defaultMaxUsers = 10

func main() {
	addr := flag.String("listen", "127.0.0.1:8445", "loopback preview address")
	file := flag.String("db", "data/preview.sqlite", "SQLite path")
	maxUsers := flag.Int("max-users", defaultMaxUsers, "maximum concurrent users across all channels")
	container := flag.Bool("container", false, "use deployment settings")
	flag.Parse()
	if *container {
		if err := containerEnv(); err != nil {
			log.Fatal(err)
		}
		*addr = envOr("QUIETZONE_LISTEN", *addr)
	}
	if *maxUsers < 1 {
		log.Fatal("max-users must be positive")
	}
	if !*container && !strings.HasPrefix(*addr, "127.0.0.1:") {
		log.Fatal("channel preview requires loopback")
	}
	if *file != ":memory:" && !strings.HasPrefix(*file, "file:") {
		if err := os.MkdirAll(filepath.Dir(*file), 0700); err != nil {
			log.Fatal(err)
		}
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
	if *container {
		a.pin = os.Getenv("PIN")
	}
	a.maxUsers = *maxUsers
	proxies, err := parseTrustedProxies(os.Getenv("QUIETZONE_TRUSTED_PROXIES"))
	if err != nil {
		log.Fatal(err)
	}
	a.trustedProxies = proxies
	a.bridgeToken = os.Getenv("QUIETZONE_BRIDGE_TOKEN")
	if url := os.Getenv("QUIETZONE_LIVEKIT_URL"); url != "" {
		a.media = &mediaConfig{url, os.Getenv("LIVEKIT_API_KEY"), os.Getenv("LIVEKIT_API_SECRET")}
		if a.media.key == "" || len(a.media.secret) < 32 || !(strings.HasPrefix(url, "wss://") || strings.HasPrefix(url, "ws://127.0.0.1:")) {
			log.Fatal("invalid LiveKit configuration")
		}
	}
	mux := http.NewServeMux()
	registerNoise(mux)
	labRoutes(mux)
	mux.HandleFunc("/api/events", a.events)
	go a.expireSessions()
	mux.HandleFunc("/api/direct", a.directSignal)
	if a.media != nil {
		mux.HandleFunc("/rtc", a.signal)
		mux.HandleFunc("/rtc/", a.signal)
	}
	mux.HandleFunc("/api/", a.api)
	mux.HandleFunc("/lab/tree-ui.mjs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		http.ServeFile(w, r, "lab/tree-ui.mjs")
	})
	mux.HandleFunc("/lab/tree-ui.css", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "lab/tree-ui.css") })
	mux.HandleFunc("/{$}", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "frontend/tree.html") })
	server := &http.Server{Addr: *addr, Handler: headers(mux), ReadTimeout: 8 * time.Second, WriteTimeout: 120 * time.Second}
	log.Printf("QuietZone listening on %s", *addr)
	if err := serve(server, *container); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

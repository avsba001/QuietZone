package main

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

var publicIPFile = "/run/quietzone/public-ip"

var errNoAddress = errors.New("no public IPv4 consensus")

func validateAddressEnv() error {
	raw, exists := os.LookupEnv("QZ_PUBLIC_IP")
	if !exists {
		return nil
	}
	if raw != "auto" {
		a, err := netip.ParseAddr(raw)
		if err != nil || !a.Is4() || !a.IsGlobalUnicast() {
			return errors.New("PUBLIC_IP must be auto or a unicast IPv4 address")
		}
	}
	domain := os.Getenv("DOMAIN")
	if domain == "" {
		return nil
	}
	if len(domain) > 253 || net.ParseIP(domain) != nil {
		return errors.New("DOMAIN must be a DNS name")
	}
	for _, label := range strings.Split(domain, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return errors.New("invalid DOMAIN label")
		}
		for _, r := range label {
			if !(r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
				return errors.New("DOMAIN must be a hostname without scheme or port")
			}
		}
	}
	return nil
}

// Accept only routable IPv4 discovery results. Explicit node IPs may be private.
var specialIPv4 = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
}

func publicIPv4(s string) bool {
	a, err := netip.ParseAddr(s)
	if err != nil || !a.Is4() || !a.IsGlobalUnicast() || a.IsPrivate() {
		return false
	}
	for _, p := range specialIPv4 {
		if p.Contains(a) {
			return false
		}
	}
	return true
}

func currentPublicIPv4() string {
	raw := strings.TrimSpace(os.Getenv("QZ_PUBLIC_IP"))
	if raw != "auto" {
		a, err := netip.ParseAddr(raw)
		if err != nil || !a.Is4() || !a.IsGlobalUnicast() {
			return ""
		}
		return a.String()
	}
	b, err := os.ReadFile(publicIPFile)
	if err != nil {
		return ""
	}
	ip := strings.TrimSpace(string(b))
	if !publicIPv4(ip) {
		return ""
	}
	return ip
}

func localSTUNAddress(ip, port string) string {
	if port == "" {
		port = "3478"
	}
	n, err := strconv.Atoi(port)
	if ip == "" || err != nil || n < 1 || n > 65535 {
		return ""
	}
	return "stun:" + net.JoinHostPort(ip, strconv.Itoa(n))
}

// Empty disables STUN; "local" uses the bundled coturn at the current public IPv4.
func advertisedSTUN() string {
	raw := strings.TrimSpace(os.Getenv("QUIETZONE_STUN"))
	if raw != "local" {
		return raw
	}
	return localSTUNAddress(currentPublicIPv4(), strings.TrimSpace(os.Getenv("STUN_PORT")))
}

var ipClient = &http.Client{
	Timeout:       6 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp4", addr)
	}},
}

func discoverIP(ctx context.Context, client *http.Client) string {
	sources := []string{"https://api.ipify.org", "https://checkip.amazonaws.com", "https://ipv4.icanhazip.com"}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make(chan string, len(sources))
	for _, url := range sources {
		go func() {
			result := ""
			defer func() { results <- result }()
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
			if err != nil {
				return
			}
			res, err := client.Do(req)
			if err != nil {
				return
			}
			defer res.Body.Close()
			if res.StatusCode != http.StatusOK {
				return
			}
			b, err := io.ReadAll(io.LimitReader(res.Body, 65))
			if err == nil && len(b) <= 64 {
				result = strings.TrimSpace(string(b))
			}
		}()
	}
	votes := map[string]int{}
	for range sources {
		select {
		case <-ctx.Done():
			return ""
		case ip := <-results:
			if publicIPv4(ip) {
				votes[ip]++
				if votes[ip] >= 2 {
					return ip
				}
			}
		}
	}
	return ""
}

// The file contains no secrets. Rename prevents the SFU from reading a partial address.
func publishIP(path, ip string) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".ip-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = fmt.Fprintln(f, ip)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}

type ipWatcher struct {
	file, current, domain, certDir string
	certificate                    atomic.Pointer[tls.Certificate]
}

func (w *ipWatcher) update(ip string) error {
	if !publicIPv4(ip) {
		return errNoAddress
	}
	if ip == w.current {
		return nil
	}
	var pair *tls.Certificate
	if w.certDir != "" && (w.current == "" || w.domain == "") {
		hosts := w.domain
		if hosts == "" {
			hosts = ip
		}
		if err := selfSigned(w.certDir, hosts); err != nil {
			return err
		}
		c, err := tls.LoadX509KeyPair(filepath.Join(w.certDir, "cert.pem"), filepath.Join(w.certDir, "key.pem"))
		if err != nil {
			return err
		}
		pair = &c
	}
	if err := publishIP(w.file, ip); err != nil {
		return err
	}
	if pair != nil {
		w.certificate.Store(pair)
		log.Printf("TLS SHA256 %X", sha256.Sum256(pair.Certificate[0]))
	}
	w.current = ip
	return nil
}

func (w *ipWatcher) refresh(ctx context.Context, client *http.Client) error {
	ip := discoverIP(ctx, client)
	if ip == "" && w.current == "" {
		b, err := os.ReadFile(w.file)
		if err == nil {
			ip = strings.TrimSpace(string(b))
		}
		if publicIPv4(ip) {
			log.Print("discovery unavailable, using cached IPv4")
		}
	}
	previous := w.current
	if err := w.update(ip); err != nil {
		return err
	}
	if previous != w.current {
		log.Print("public IPv4 published to SFU")
	}
	return nil
}

func (w *ipWatcher) poll(ctx context.Context) {
	tick := time.NewTicker(5 * time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if err := w.refresh(ctx, ipClient); err != nil {
				log.Printf("keeping previous IPv4: %v", err)
			}
		}
	}
}

func serveDynamic(s *http.Server) error {
	w := &ipWatcher{file: publicIPFile, domain: strings.TrimSpace(os.Getenv("DOMAIN"))}
	mode := envOr("QUIETZONE_TLS", "auto")
	switch mode {
	case "auto":
		w.certDir = "tls"
	case "proxy":
		if !strings.HasPrefix(s.Addr, "127.0.0.1:") {
			return errors.New("proxy mode requires a loopback address")
		}
	case "custom":
	default:
		return errors.New("dynamic IP requires auto, custom or proxy TLS")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	for {
		if err := w.refresh(ctx, ipClient); err == nil {
			break
		} else if !errors.Is(err, errNoAddress) {
			return err
		} else {
			log.Printf("public IPv4 not ready: %v; retrying in 30s", err)
		}
		time.Sleep(30 * time.Second)
	}
	go w.poll(ctx)
	if mode == "proxy" {
		return s.ListenAndServe()
	}
	if mode == "custom" {
		return s.ListenAndServeTLS("tls/cert.pem", "tls/key.pem")
	}
	s.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, GetCertificate: func(*tls.ClientHelloInfo) (*tls.Certificate, error) {
		return w.certificate.Load(), nil
	}}
	return s.ListenAndServeTLS("", "")
}

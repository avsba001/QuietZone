package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

func envOr(key, fallback string) string {
	if s, ok := os.LookupEnv(key); ok {
		return s
	}
	return fallback
}

// Keep the old Compose secrets and never silently drop an existing guest PIN.
func containerEnv() error {
	if err := validateAddressEnv(); err != nil {
		return err
	}
	for k, v := range map[string]string{
		"QUIETZONE_ADMIN": os.Getenv("ADMIN"), "QUIETZONE_STUN": os.Getenv("STUN"),
		"QUIETZONE_LIVEKIT_URL": "ws://127.0.0.1:7880", "LIVEKIT_API_KEY": "voicekey",
		"LIVEKIT_API_SECRET": os.Getenv("SECRET")} {
		if _, ok := os.LookupEnv(k); !ok {
			if err := os.Setenv(k, v); err != nil {
				return err
			}
		}
	}
	if os.Getenv("QUIETZONE_ADMIN") == "" || os.Getenv("QUIETZONE_ADMIN") == os.Getenv("PIN") {
		return errors.New("missing or ambiguous administrator password")
	}
	return nil
}

func labRoutes(m *http.ServeMux) {
	for route, file := range map[string]string{"/lab/{$}": "lab/page.html", "/probe-page": "voice-lab-03.html"} {
		m.HandleFunc("GET "+route, func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, file) })
	}
	m.HandleFunc("GET /probe", func(w http.ResponseWriter, r *http.Request) {
		u := websocket.Upgrader{}
		c, err := u.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		c.SetWriteDeadline(time.Now().Add(3 * time.Second))
		c.WriteMessage(websocket.TextMessage, []byte("OK"))
	})
}

func headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Embedder-Policy", "require-corp")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-cache")
		next.ServeHTTP(w, r)
	})
}

func selfSigned(dir string, hosts string) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	crt, key := filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem")
	names := []string{"localhost", "127.0.0.1"}
	for _, h := range strings.Split(hosts, ",") {
		if h = strings.TrimSpace(h); h != "" {
			names = append(names, h)
		}
	}
	pair, err := tls.LoadX509KeyPair(crt, key)
	var priv *ecdsa.PrivateKey
	if err == nil {
		leaf, e := x509.ParseCertificate(pair.Certificate[0])
		if e != nil {
			return e
		}
		valid := time.Now().Add(24 * time.Hour).Before(leaf.NotAfter)
		for _, n := range names {
			valid = valid && leaf.VerifyHostname(n) == nil
		}
		if valid {
			return nil
		}
		if leaf.CheckSignature(leaf.SignatureAlgorithm, leaf.RawTBSCertificate, leaf.Signature) != nil {
			return errors.New("refusing to replace a CA-issued certificate")
		}
		priv, _ = pair.PrivateKey.(*ecdsa.PrivateKey)
		if priv == nil {
			return errors.New("cannot renew existing non-ECDSA key automatically")
		}
	} else {
		for _, p := range []string{crt, key} {
			if _, e := os.Stat(p); !os.IsNotExist(e) {
				return fmt.Errorf("existing TLS pair is incomplete or invalid: %w", err)
			}
		}
		priv, err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return err
		}
		der, e := x509.MarshalECPrivateKey(priv)
		if e != nil {
			return e
		}
		if e = os.WriteFile(key, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: der}), 0600); e != nil {
			return e
		}
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return err
	}
	tpl := &x509.Certificate{SerialNumber: serial, NotBefore: time.Now().Add(-5 * time.Minute), NotAfter: time.Now().AddDate(0, 0, 90), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, BasicConstraintsValid: true}
	for _, n := range names {
		if ip := net.ParseIP(n); ip != nil {
			tpl.IPAddresses = append(tpl.IPAddresses, ip)
		} else {
			tpl.DNSNames = append(tpl.DNSNames, n)
		}
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &priv.PublicKey, priv)
	if err != nil {
		return err
	}
	if err = os.WriteFile(crt+".tmp", pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0600); err != nil {
		return err
	}
	return os.Rename(crt+".tmp", crt)
}

func serve(s *http.Server, container bool) error {
	if !container {
		return s.ListenAndServe()
	}
	if os.Getenv("QZ_PUBLIC_IP") == "auto" {
		return serveDynamic(s)
	}
	switch envOr("QUIETZONE_TLS", "auto") {
	case "auto":
		if err := selfSigned("tls", os.Getenv("HOSTS")); err != nil {
			return err
		}
	case "custom":
	case "disabled":
		return s.ListenAndServe()
	case "proxy":
		if !strings.HasPrefix(s.Addr, "127.0.0.1:") {
			return errors.New("proxy mode requires a loopback address")
		}
		return s.ListenAndServe()
	default:
		return errors.New("invalid QUIETZONE_TLS")
	}
	pair, err := tls.LoadX509KeyPair("tls/cert.pem", "tls/key.pem")
	if err != nil {
		return err
	}
	log.Printf("TLS SHA256 %X", sha256.Sum256(pair.Certificate[0]))
	return s.ListenAndServeTLS("tls/cert.pem", "tls/key.pem")
}

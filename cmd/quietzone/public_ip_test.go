package main

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type ipReply map[string]string

func (r ipReply) RoundTrip(req *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(r[req.URL.Host]))}, nil
}
func replies(a, b, c string) *http.Client {
	return &http.Client{Transport: ipReply{"api.ipify.org": a, "checkip.amazonaws.com": b, "ipv4.icanhazip.com": c}}
}
func TestDynamicIPv4(t *testing.T) {
	for _, bad := range []string{"", "auto", "0.0.0.0", "127.0.0.1", "10.0.1.1", "100.65.0.1", "192.168.1.1", "192.0.2.1", "169.254.1.2", "224.0.0.1", "255.255.255.255", "::1", "::ffff:1.1.1.1", "8.8.8.8\nmore"} {
		if publicIPv4(bad) {
			t.Fatal(bad)
		}
	}
	ctx := context.Background()
	const a, b = "1.1.1.1", "8.8.8.8"
	bad := replies(a, b, "<html>")
	first := replies(a+"\n", "oops", a)
	second := replies(b, b, a)
	dir := t.TempDir()
	w := ipWatcher{file: filepath.Join(dir, "ip"), certDir: dir}
	if w.refresh(ctx, bad) == nil {
		t.Fatal("accepted split vote")
	}
	if err := w.refresh(ctx, first); err != nil {
		t.Fatal(err)
	}
	original, _ := os.Stat(w.file)
	pair := w.certificate.Load()
	if w.refresh(ctx, bad) == nil || w.refresh(ctx, first) != nil {
		t.Fatal("probe errors")
	}
	after, _ := os.Stat(w.file)
	if !os.SameFile(original, after) || w.certificate.Load() != pair {
		t.Fatal("unchanged result disturbed service")
	}
	if err := w.refresh(ctx, second); err != nil {
		t.Fatal(err)
	}
	if w.current != b || w.certificate.Load().Leaf.VerifyHostname(b) != nil {
		t.Fatal("address or cert not changed")
	}
	restart := ipWatcher{file: w.file}
	if err := restart.refresh(ctx, bad); err != nil || restart.current != b {
		t.Fatal("restart lost valid cache")
	}
	if err := os.WriteFile(w.file, []byte("127.0.0.1"), 0600); err != nil {
		t.Fatal(err)
	}
	cold := ipWatcher{file: w.file}
	if cold.refresh(ctx, bad) == nil {
		t.Fatal("invalid cache accepted")
	}
}
func TestDynamicDomainStable(t *testing.T) {
	dir := t.TempDir()
	w := ipWatcher{domain: "voice.example.com", file: filepath.Join(dir, "ip"), certDir: dir}
	if err := w.update("8.8.8.8"); err != nil {
		t.Fatal(err)
	}
	first := w.certificate.Load()
	if err := w.update("1.1.1.1"); err != nil {
		t.Fatal(err)
	}
	if w.certificate.Load() != first || first.Leaf.VerifyHostname(w.domain) != nil {
		t.Fatal("domain cert churn")
	}
	w.file = filepath.Join(dir, "missing", "ip")
	if w.update("9.9.9.9") == nil || w.current != "1.1.1.1" {
		t.Fatal("failed publish accepted")
	}
}

func TestLocalStun(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "public-ip")
	if err := os.WriteFile(path, []byte("8.8.8.8\n"), 0600); err != nil {
		t.Fatal(err)
	}
	old := publicIPFile
	publicIPFile = path
	t.Cleanup(func() { publicIPFile = old })
	t.Setenv("QZ_PUBLIC_IP", "auto")
	t.Setenv("QUIETZONE_STUN", "local")
	t.Setenv("STUN_PORT", "3479")
	if got := advertisedSTUN(); got != "stun:8.8.8.8:3479" {
		t.Fatalf("local stun %q", got)
	}
	if err := os.WriteFile(path, []byte("1.1.1.1\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if got := advertisedSTUN(); got != "stun:1.1.1.1:3479" {
		t.Fatalf("changed local stun %q", got)
	}
	t.Setenv("STUN_PORT", "")
	if got := advertisedSTUN(); got != "stun:1.1.1.1:3478" {
		t.Fatalf("default stun port %q", got)
	}
	t.Setenv("STUN_PORT", "65536")
	if got := advertisedSTUN(); got != "" {
		t.Fatalf("invalid stun port accepted %q", got)
	}
	t.Setenv("STUN_PORT", "3478")
	t.Setenv("QZ_PUBLIC_IP", "8.8.4.4")
	if got := advertisedSTUN(); got != "stun:8.8.4.4:3478" {
		t.Fatalf("fixed local stun %q", got)
	}
	t.Setenv("QUIETZONE_STUN", "stun:stun.example.com:19302")
	if got := advertisedSTUN(); got != "stun:stun.example.com:19302" {
		t.Fatalf("external stun %q", got)
	}
	t.Setenv("QUIETZONE_STUN", "")
	if got := advertisedSTUN(); got != "" {
		t.Fatalf("disabled stun %q", got)
	}
}

func TestPublicAddressModes(t *testing.T) {
	for _, tc := range []struct {
		ip, domain string
		ok         bool
	}{
		{"auto", "", true}, {"192.0.2.10", "voice.example.com", true}, {"auto", "voice.example.com:8444", false},
		{"voice.example.com", "", false}, {"auto", "https://example.com", false}, {"", "", false}, {"auto", "192.0.2.10", false},
	} {
		t.Setenv("QZ_PUBLIC_IP", tc.ip)
		t.Setenv("DOMAIN", tc.domain)
		if (validateAddressEnv() == nil) != tc.ok {
			t.Fatalf("unexpected validation %q %q", tc.ip, tc.domain)
		}
	}
}

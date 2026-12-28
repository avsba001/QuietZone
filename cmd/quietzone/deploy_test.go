package main

import (
	"crypto/tls"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeployCert(t *testing.T) {
	d := t.TempDir()
	load := func(host string) tls.Certificate {
		t.Helper()
		if e := selfSigned(d, host); e != nil {
			t.Fatal(e)
		}
		c, e := tls.LoadX509KeyPair(filepath.Join(d, "cert.pem"), filepath.Join(d, "key.pem"))
		if e != nil {
			t.Fatal(e)
		}
		if e = c.Leaf.VerifyHostname(host); e != nil {
			t.Fatal(e)
		}
		return c
	}
	a := load("192.0.2.1")
	b := load("192.0.2.1")
	if string(a.Certificate[0]) != string(b.Certificate[0]) {
		t.Fatal("certificate replaced")
	}
	load("test.example")
	if e := os.Remove(filepath.Join(d, "cert.pem")); e != nil {
		t.Fatal(e)
	}
	if selfSigned(d, "localhost") == nil {
		t.Fatal("must preserve incomplete pair")
	}
}
func TestDeployEmptyGuestPIN(t *testing.T) {
	a := app{admin: "manager", pin: "", sessions: map[string]*session{}, maxUsers: 10}
	for _, v := range []struct {
		pin    string
		status int
	}{{"", 200}, {"wrong", 403}, {"manager", 200}} {
		r := httptest.NewRequest("POST", "/api/join", strings.NewReader(`{"name":"member","password":"`+v.pin+`"}`))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		a.api(w, r)
		if w.Code != v.status {
			t.Fatalf("join %d", w.Code)
		}
	}
}

func TestDeployPIN(t *testing.T) {
	a := app{admin: "manager", pin: "member", sessions: map[string]*session{}, maxUsers: 10}
	for _, v := range []struct {
		pin    string
		status int
	}{{"", 403}, {"wrong", 403}, {"member", 200}, {"manager", 200}} {
		r := httptest.NewRequest("POST", "/api/join", strings.NewReader(`{"name":"member","password":"`+v.pin+`"}`))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		a.api(w, r)
		if w.Code != v.status {
			t.Fatalf("join %d", w.Code)
		}
	}
}

package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
)

func digest(path string) (string, error) {
	f, e := os.Open(path)
	if e != nil {
		return "", e
	}
	defer f.Close()
	h := sha256.New()
	if _, e = io.Copy(h, f); e != nil {
		return "", e
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}

func modelSources() (map[string]map[string]string, string, error) {
	sources := map[string]map[string]string{}
	origins := ""
	host := regexp.MustCompile("^[a-zA-Z0-9.:-]+$")
	for _, model := range []struct{ id, file, key string }{
		{"rn", "rn.wasm", "RNNOISE_MODEL_URL"}, {"gt", "gtcrn_simple.onnx", "GTCRN_MODEL_URL"}, {"dp", "dpdfnet_baseline.onnx", "DPDFNET_MODEL_URL"},
	} {
		raw := strings.TrimSpace(os.Getenv(model.key))
		if raw == "" {
			sources[model.id] = map[string]string{"url": model.file}
			continue
		}
		u, e := url.Parse(raw)
		if e != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || !host.MatchString(u.Hostname()) {
			return nil, "", fmt.Errorf("%s requires an HTTPS URL without userinfo or fragment", model.key)
		}
		hash, e := digest("lab/" + model.file)
		if e != nil {
			return nil, "", e
		}
		sources[model.id] = map[string]string{"url": raw, "sha256": hash}
		origins += " https://" + u.Host
	}
	return sources, origins, nil
}

func registerNoise(mux *http.ServeMux) {
	sources, origins, err := modelSources()
	if err != nil {
		log.Fatal(err)
	}
	mux.HandleFunc("GET /lab/model-sources.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(sources)
	})
	files := map[string]string{
		"voice-gate.js": "text/javascript", "ui.js": "text/javascript", "ort.webgpu.min.js": "text/javascript",
		"ort-wasm-simd-threaded.asyncify.mjs": "text/javascript", "ort-wasm-simd-threaded.asyncify.wasm": "application/wasm",
		"audio.js": "text/javascript", "engine.js": "text/javascript", "ort.wasm.min.js": "text/javascript",
		"rn.wasm": "application/wasm", "ort-wasm-simd-threaded.wasm": "application/wasm",
		"ort-wasm-simd-threaded.mjs": "text/javascript", "gtcrn_simple.onnx": "application/octet-stream", "dpdfnet_baseline.onnx": "application/octet-stream",
	}
	for name, mime := range files {
		mux.HandleFunc("GET /lab/"+name, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", mime)
			w.Header().Set("Cache-Control", "private,no-cache")
			if name == "engine.js" {
				w.Header().Set("Content-Security-Policy", "connect-src 'self' wss:"+origins+";")
				// Preserve the 05a worker bootstrap response, independent of model ETags.
				b, err := os.ReadFile("lab/engine.js")
				if err != nil {
					http.NotFound(w, r)
					return
				}
				w.Write(b)
				return
			}
			if strings.HasSuffix(name, ".wasm") || strings.HasSuffix(name, ".onnx") {
				f, err := os.Open("lab/" + name)
				if err != nil {
					http.NotFound(w, r)
					return
				}
				defer f.Close()
				info, err := f.Stat()
				if err != nil {
					http.Error(w, "asset unavailable", 500)
					return
				}
				hash, err := digest("lab/" + name)
				if err != nil {
					http.Error(w, "asset unavailable", 500)
					return
				}
				w.Header().Set("ETag", `"`+hash+`"`)
				http.ServeContent(w, r, name, info.ModTime(), f)
				return
			}
			http.ServeFile(w, r, "lab/"+name)
		})
	}
}

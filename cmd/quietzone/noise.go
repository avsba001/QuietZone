package main

import "net/http"

func registerNoise(mux *http.ServeMux) {
	mux.HandleFunc("GET /lab/model-sources.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write([]byte(`{"rn":{"url":"rn.wasm"},"gt":{"url":"gtcrn_simple.onnx"},"dp":{"url":"dpdfnet_baseline.onnx"}}`))
	})
	files := map[string]string{
		"ui.js": "text/javascript", "ort.webgpu.min.js": "text/javascript",
		"ort-wasm-simd-threaded.asyncify.mjs": "text/javascript", "ort-wasm-simd-threaded.asyncify.wasm": "application/wasm",
		"audio.js": "text/javascript", "engine.js": "text/javascript", "ort.wasm.min.js": "text/javascript",
		"rn.wasm": "application/wasm", "ort-wasm-simd-threaded.wasm": "application/wasm",
		"ort-wasm-simd-threaded.mjs": "text/javascript", "gtcrn_simple.onnx": "application/octet-stream", "dpdfnet_baseline.onnx": "application/octet-stream",
	}
	for name, mime := range files {
		mux.HandleFunc("GET /lab/"+name, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", mime)
			w.Header().Set("Cache-Control", "private, no-cache")
			http.ServeFile(w, r, "lab/"+name)
		})
	}
}

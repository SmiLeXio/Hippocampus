package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"time"
)

var errType = reflect.TypeOf((*error)(nil)).Elem()

// serveWeb runs the optional HTTP server mode: the same frontend, served as
// static files, calling the same service objects over a tiny JSON-RPC
// endpoint (/api/call). Meant to be deployed on the owner's own server.
func serveWeb(addr, distDir string, services map[string]any) error {
	absDist, err := filepath.Abs(distDir)
	if err != nil {
		return err
	}
	if st, err := os.Stat(filepath.Join(absDist, "index.html")); err != nil || st.IsDir() {
		return fmt.Errorf("web mode: %s/index.html not found — build the frontend first (bun run build:web)", absDist)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/call", func(w http.ResponseWriter, r *http.Request) {
		handleRPC(w, r, services)
	})
	mux.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	// static files with SPA fallback
	fs := http.FileServer(http.Dir(absDist))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		p := filepath.Join(absDist, filepath.Clean("/"+r.URL.Path))
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			if strings.HasSuffix(r.URL.Path, ".html") {
				w.Header().Set("Cache-Control", "no-store")
			}
			fs.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, filepath.Join(absDist, "index.html"))
	})

	srv := &http.Server{
		Addr:              addr,
		Handler:           securityHeaders(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("Hippocampus web mode listening on %s (dist: %s)", addr, absDist)
	return srv.ListenAndServe()
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

type rpcRequest struct {
	Method string            `json:"method"`
	Args   []json.RawMessage `json:"args"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func handleRPC(w http.ResponseWriter, r *http.Request, services map[string]any) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64<<20)
	var req rpcRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "bad_request"})
		return
	}
	svcName, method, ok := strings.Cut(req.Method, ".")
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "bad_method"})
		return
	}
	svc, ok := services[svcName]
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "unknown_service"})
		return
	}
	res, err := callReflect(svc, method, req.Args)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "result": res})
}

func callReflect(svc any, method string, args []json.RawMessage) (out any, err error) {
	defer func() {
		if rec := recover(); rec != nil {
			err = fmt.Errorf("panic: %v", rec)
		}
	}()
	mv := reflect.ValueOf(svc)
	m := mv.MethodByName(method)
	if !m.IsValid() {
		return nil, fmt.Errorf("unknown_method: %s", method)
	}
	mt := m.Type()
	if mt.IsVariadic() || len(args) != mt.NumIn() {
		return nil, fmt.Errorf("bad_args: %s expects %d", method, mt.NumIn())
	}
	in := make([]reflect.Value, mt.NumIn())
	for i := 0; i < mt.NumIn(); i++ {
		ptr := reflect.New(mt.In(i))
		if len(args[i]) > 0 {
			if err := json.Unmarshal(args[i], ptr.Interface()); err != nil {
				return nil, fmt.Errorf("bad_args[%d]: %v", i, err)
			}
		}
		in[i] = ptr.Elem()
	}
	outs := m.Call(in)
	if len(outs) == 0 {
		return nil, nil
	}
	last := outs[len(outs)-1]
	if len(outs) >= 1 && mt.Out(len(outs)-1).Implements(errType) {
		if !last.IsNil() {
			return nil, last.Interface().(error)
		}
		outs = outs[:len(outs)-1]
	}
	if len(outs) == 0 {
		return nil, nil
	}
	if !outs[0].IsValid() || (outs[0].Kind() == reflect.Interface && outs[0].IsNil()) {
		return nil, nil
	}
	return outs[0].Interface(), nil
}

var _ = io.Discard

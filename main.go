package main

import (
	"flag"
	"log"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"

	"hippocampus/internal/dict"
	"hippocampus/internal/vault"
)

// appDataDir mirrors MyGo's per-user application data directory without
// needing the app to be running yet (web mode runs without MyGo).
func appDataDir() string {
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		base = defaultDataDir()
	}
	return filepath.Join(base, "Hippocampus")
}

func main() {
	webAddr := flag.String("web", "", "serve the web version on this address, e.g. :8787")
	distDir := flag.String("dist", "dist", "frontend dist directory (web mode)")
	dataDir := flag.String("data", "", "vault directory (default: per-user app data dir)")
	flag.Parse()

	d, err := dict.Load()
	if err != nil {
		log.Fatalf("load dictionary: %v", err)
	}

	dir := *dataDir
	if dir == "" {
		if env := os.Getenv("HIPPO_DATA_DIR"); env != "" {
			dir = env
		}
	}
	if dir == "" {
		if *webAddr != "" {
			dir = defaultDataDir()
		} else {
			dir = appDataDir()
		}
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		log.Fatalf("create data dir: %v", err)
	}

	vlt, err := vault.Open(filepath.Join(dir, "vault.dat"), d)
	if err != nil {
		log.Fatalf("open vault: %v", err)
	}

	vaultSvc := &Vault{v: vlt}
	dataSvc := &Data{v: vlt}
	aiSvc := &AI{v: vlt}

	if *webAddr != "" {
		info := &AppInfo{mode: "web", dataDir: dir}
		if err := serveWeb(*webAddr, *distDir, map[string]any{
			"Vault": vaultSvc, "Data": dataSvc, "AI": aiSvc, "AppInfo": info,
		}); err != nil {
			log.Fatal(err)
		}
		return
	}

	mygo.Bind(vaultSvc, dataSvc, aiSvc, &AppInfo{mode: "desktop", dataDir: dir})
	// The window is frameless: the page draws its own title bar and window
	// buttons, which call minimize / toggleMaximize / close on this window.
	mygo.BindWindowControls()

	mygo.App.WhenReady(func() {
		mygo.NewWindow(mygo.WindowOptions{
			Title:           "Hippocampus",
			Width:           1320,
			Height:          860,
			MinWidth:        960,
			MinHeight:       620,
			Frameless:       true,
			CornerRadius:    12,
			BackgroundColor: "light-dark(#ffffff, #1a1a1e)",
			StateKey:        "main",
			URL:             "/",
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

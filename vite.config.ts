import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

// `vite` / `vite build`                -> desktop & default (mygo-runtime bindings)
// `vite --mode web` / `--mode web build` -> web server mode: mygo-runtime is
//   replaced by an HTTP JSON-RPC shim talking to `Hippocampus -web :8787`.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ["**/.mygo/**", "**/build/**"] },
  },
  resolve:
    mode === "web"
      ? {
          alias: {
            "mygo-runtime": fileURLToPath(new URL("./src/lib/web-runtime.ts", import.meta.url)),
          },
        }
      : undefined,
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1800,
  },
}));

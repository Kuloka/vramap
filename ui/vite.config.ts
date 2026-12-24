import { defineConfig } from "vite";

// The build goes to web/, which main.go embeds. File names are fixed so tools/demo.py can find them.
export default defineConfig({
  base: "./",
  build: {
    outDir: "../web",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    // The minifier moves font-variant-numeric before the font shorthand, which resets it, and the digits start to jump.
    cssMinify: false,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: { entryFileNames: "app.js", assetFileNames: "[name][extname]" },
    },
  },
  // "npm run dev" shows live data when gpuboard itself is running.
  server: { host: "127.0.0.1", proxy: { "/api": { target: "http://127.0.0.1:7070", changeOrigin: true } } },
});

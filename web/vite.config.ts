import { defineConfig } from 'vite';

// dist/ (raíz del repo) se sirve tal cual:
//   /engine/*  -> motor y cliente WASM (build/build-wasm.sh)
//   /packs/*   -> recursos .pk3 + manifest.json (tools/pack_assets.py, SOLO local)
export default defineConfig({
  appType: 'mpa', // una URL inexistente da 404 en lugar de index.html
  publicDir: '../dist',
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    // Señalización WebRTC -> zpl-proxy (docker compose, publicado solo en loopback)
    proxy: { '/rtc': 'http://127.0.0.1:8080', '/auth': 'http://127.0.0.1:8080', '/api': 'http://127.0.0.1:8080' },
  },
});

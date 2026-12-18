import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The backend (or `npm run mock`) runs on :8000 and serves this app at /admin in the demo.
// Always call relative URLs (`/api/...`).
// Set BACKEND_URL to use a shared backend, e.g. BACKEND_URL=https://xxxx.ngrok-free.app npm run dev
const backend = process.env.BACKEND_URL ?? 'http://localhost:8000'
const proxy = {
  target: backend,
  changeOrigin: true,
  headers: { 'ngrok-skip-browser-warning': '1' },
}

export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    port: 5174,
    proxy: { '/api': proxy, '/uploads': proxy },
  },
})

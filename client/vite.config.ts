import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The backend (or `npm run mock`) runs on :8000. Always call relative URLs
// (`/api/...`), so the same build works locally and behind ngrok.
// Set BACKEND_URL to use a shared backend, e.g. BACKEND_URL=https://xxxx.ngrok-free.app npm run dev
const backend = process.env.BACKEND_URL ?? 'http://localhost:8000'
const proxy = {
  target: backend,
  changeOrigin: true,
  headers: { 'ngrok-skip-browser-warning': '1' },
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: { '/api': proxy, '/uploads': proxy },
  },
})

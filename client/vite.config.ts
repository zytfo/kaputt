import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The backend (or `npm run mock`) runs on :8000. Always call relative URLs
// (`/api/...`), so the same build works locally and behind ngrok.
const backend = 'http://localhost:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: { '/api': backend, '/uploads': backend },
  },
})

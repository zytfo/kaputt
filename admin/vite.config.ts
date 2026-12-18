import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The backend (or `npm run mock`) runs on :8000 and serves this app at /admin in the demo.
// Always call relative URLs (`/api/...`).
const backend = 'http://localhost:8000'

export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    port: 5174,
    proxy: { '/api': backend, '/uploads': backend },
  },
})

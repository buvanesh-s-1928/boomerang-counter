import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: 0 },   // the server only allows files, never fonts packed into the stylesheet
  server: { proxy: { '/api': 'http://127.0.0.1:8000', '/b': 'http://127.0.0.1:8000', '/ws': { target: 'ws://127.0.0.1:8000', ws: true } } },
})

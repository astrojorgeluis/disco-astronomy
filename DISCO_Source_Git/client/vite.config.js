import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import accent from './accent.postcss.js'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  css: { postcss: { plugins: [accent()] } },
  // npm run dev uses the DISCO that is already running.
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
  build: {
    outDir: '../disco/static', 
    emptyOutDir: true,         
  }
})
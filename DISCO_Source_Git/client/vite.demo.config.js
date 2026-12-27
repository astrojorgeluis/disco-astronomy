import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import accent from './accent.postcss.js'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))

/** The same interface for a page without a server: see demo/backend.js. */
export default defineConfig({
  root: here('./demo'),
  base: './',
  publicDir: here('./public'),
  plugins: [react()],
  css: { postcss: { plugins: [accent()] } },
  assetsInclude: ['**/*.bin'],
  build: { outDir: here('../docs/public/app'), emptyOutDir: true },
})

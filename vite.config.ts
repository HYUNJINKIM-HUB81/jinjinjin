import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `base: './'` keeps every asset URL relative, so the same `dist/` works on
// GitHub Pages (project subpath), Vercel and Netlify without rewrites.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@ammora-protocol')) return 'ammora-sdk'
          if (id.includes('/viem/') || id.includes('node_modules/viem')) return 'viem'
          return undefined
        },
      },
    },
  },
})

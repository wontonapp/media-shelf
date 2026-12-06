import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const apiTarget = process.env.SHELF_API ?? 'http://127.0.0.1:3761'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: '架子',
        short_name: '架子',
        description: '相册、文件、音乐、影视，都在这一个地方',
        lang: 'zh-CN',
        theme_color: '#f7f7f8',
        background_color: '#f7f7f8',
        display: 'standalone',
        orientation: 'any',
        start_url: '/photos',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['index.html', 'assets/*.{js,css}', 'icon.svg', 'icon-192.png'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/m\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 3760,
    strictPort: true,
    proxy: {
      '/api': apiTarget,
      '/m': apiTarget,
      '/login': apiTarget,
    },
  },
  build: { target: 'es2022', sourcemap: false },
})

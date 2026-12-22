// Vercel builds the site only when a commit changes a file of the web app, like this one.
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Precaches the whole build so the solo workspace (/solo) opens offline after one visit. The worker
    // is still served at /sw.js and registered by lib/install.ts (production only), and the manifest
    // stays the hand-written one in public/. Updates apply once every Codehop tab is closed: no
    // skipWaiting, no clientsClaim, no prompt.
    VitePWA({
      strategies: 'generateSW',
      filename: 'sw.js',
      injectRegister: false,
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff,woff2,ttf,txt,wasm,json}'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        skipWaiting: false,
        clientsClaim: false,
        // Notification clicks (Android shows notifications through the worker).
        importScripts: ['sw-notify.js'],
      },
    }),
  ],
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      // y-monaco (last released 2024) imports Monaco's pre-0.56 path. Monaco's exports map now
      // serves that file as monaco-editor/editor/editor.api.js, so point the old path at it. Both
      // resolve to the same module, so there is a single Monaco instance.
      {
        find: /^monaco-editor\/esm\/vs\/editor\/editor\.api(\.js)?$/,
        replacement: 'monaco-editor/editor/editor.api.js',
      },
    ],
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
})

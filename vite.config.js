import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'FinanceOS — Budget, Debt & Savings Planner',
        id: '/',
        short_name: 'FinanceOS',
        description: 'Free, private personal finance planner. No ads, no tracking.',
        categories: ['finance'],
        orientation: 'any',
        theme_color: '#1B1815',
        background_color: '#1B1815',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell + static assets: cache-first so the app opens with no network.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Fonts ship with the app for every style. Precache the Latin files; other scripts
        // (Cyrillic, Greek, Vietnamese...) are fetched and cached the first time they're needed.
        globIgnores: ['**/*-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese,latin-ext}-*.woff2'],
        // Never let the service worker cache API calls — those must always
        // hit the network (or fail fast) so sync status stays accurate.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^\/api\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/assets\/.*\.woff2$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});

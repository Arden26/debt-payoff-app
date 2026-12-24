import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

// One version, from package.json, stamped into the app (APP_VERSION in src/lib/version.js),
// and a unique id per build so open apps can tell a new deploy is live (docs/RELEASES.md).
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const BUILD_ID = `${version}-${Date.now().toString(36)}`;

/** Writes /version.json = { version, build } into the build output. */
const versionFile = () => ({
  name: 'financeos-version-json',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ version, build: BUILD_ID })}\n` });
  },
});

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_ID__: JSON.stringify(BUILD_ID), // also stamps src/sw.js: a new worker and cache per deploy
  },
  plugins: [
    react(),
    versionFile(),
    VitePWA({
      // Our own worker (src/sw.js), registered by src/lib/updates.js, which decides when a new
      // build takes over. vite-plugin-pwa only builds it, fills in the file list, and writes
      // the manifest.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'FinanceOS — Budget, Debt & Savings Planner',
        id: '/',
        short_name: 'FinanceOS',
        description: 'Free, private personal finance planner. No ads, no tracking.',
        categories: ['finance'],
        orientation: 'any',
        theme_color: '#0D0B1E',
        background_color: '#0D0B1E',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // App shell + static assets, cached per build. Never version.json.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Fonts ship with the app for every style. Precache the Latin files; other scripts
        // (Cyrillic, Greek, Vietnamese...) are fetched and cached the first time they're needed.
        // Launch screens are read by iOS itself, one per phone: no need to hold all of them.
        globIgnores: ['**/*-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese,latin-ext}-*.woff2', 'sw.js', 'splash/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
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

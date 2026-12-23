import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/apex-fitness-tracker/',

  plugins: [
    react(),

    VitePWA({
      registerType: 'autoUpdate',

      includeAssets: [
        'favicon.svg',
        'icon-192.svg',
        'icon-512.svg'
      ],

      manifest: {
        name: 'APEX IRON — Personal Body & Fitness Tracker',
        short_name: 'APEX IRON',
        description: 'Premium offline-first fitness, nutrition, weight, and step tracking PWA.',
        theme_color: '#0B0B0D',
        background_color: '#0B0B0D',
        display: 'standalone',
        orientation: 'portrait',

        start_url: '/apex-fitness-tracker/',
        scope: '/apex-fitness-tracker/',

        icons: [
          {
            src: '/apex-fitness-tracker/icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          },
          {
            src: '/apex-fitness-tracker/icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      },

      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
        cleanupOutdatedCaches: true
      }
    })
  ]
});

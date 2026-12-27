import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { VitePWA } from 'vite-plugin-pwa';

function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /^sb_secret_/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ command }) => {
  // Never inline a misconfigured secret key or invalid URL into the browser bundle
  if (typeof process.env.VITE_SUPABASE_URL === 'string' && !isValidHttpUrl(process.env.VITE_SUPABASE_URL)) {
    delete process.env.VITE_SUPABASE_URL;
  }
  if (typeof process.env.VITE_SUPABASE_ANON_KEY === 'string' && /^sb_secret_/i.test(process.env.VITE_SUPABASE_ANON_KEY.trim())) {
    delete process.env.VITE_SUPABASE_ANON_KEY;
  }

  return {
  plugins: [
    react(),
    tailwindcss(),
    ...(command === 'build'
      ? [
          VitePWA({
            registerType: 'autoUpdate',
            includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg'],
            manifest: {
              id: '/',
              name: 'Sales App',
              short_name: 'Sales',
              description: 'Sales application for managing products, invoices, and delegates.',
              theme_color: '#ffffff',
              background_color: '#ffffff',
              display: 'standalone',
              start_url: '/',
              scope: '/',
              icons: [
                {
                  src: '/pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            },
            workbox: {
              importScripts: ['/sw-push.js'],
              globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
              runtimeCaching: [
                {
                  urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'google-fonts-cache',
                    expiration: {
                      maxEntries: 10,
                      maxAgeSeconds: 60 * 60 * 24 * 365,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
                {
                  urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'gstatic-fonts-cache',
                    expiration: {
                      maxEntries: 10,
                      maxAgeSeconds: 60 * 60 * 24 * 365,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
              ],
            },
            devOptions: {
              enabled: false,
            },
          }),
        ]
      : []),
  ],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  esbuild: {
    target: 'esnext',
    drop: command === 'build' ? ['debugger'] : [],
    pure: command === 'build' ? ['console.log', 'console.debug'] : [],
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'esnext',
    },
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'lucide-react',
      'clsx',
      'tailwind-merge',
      'xlsx',
      'leaflet',
      'firebase/app',
      'firebase/firestore',
      'firebase/storage',
      '@supabase/supabase-js',
      'jspdf',
      'jspdf-autotable',
      'html2canvas-pro',
      'recharts',
    ],
  },
  build: {
    target: 'esnext',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('xlsx')) {
              return 'vendor-xlsx';
            }
            if (id.includes('jspdf') || id.includes('html2canvas')) {
              return 'vendor-pdf';
            }
            if (id.includes('recharts')) {
              return 'vendor-charts';
            }
            if (id.includes('firebase')) {
              return 'vendor-firebase';
            }
          }
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    hmr: false,
    ws: false,
    allowedHosts: true,
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/App.tsx',
        './src/components/EntryScreen.tsx',
        './src/components/RoutesScreen.tsx',
        './src/components/ProductsScreen.tsx',
        './src/components/Report11Screen.tsx',
        './src/components/PenaltiesScreen.tsx',
        './src/components/DelegateEvaluationSection.tsx',
        './src/components/AdminScreen.tsx',
        './src/components/ReturnsScreen.tsx',
      ],
    },
  },
  };
});

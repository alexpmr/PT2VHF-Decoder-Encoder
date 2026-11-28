/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// No GitHub Pages o app é servido em /<nome-do-repositório>/.
// O workflow de deploy define BASE_PATH; localmente usamos a raiz.
const base = process.env.BASE_PATH ?? '/';

// `vite build --mode desktop`: build para o app Electron (Windows), em
// dist-desktop/, sem service worker (o app desktop é atualizado pelo instalador).
export default defineConfig(({ mode }) => ({
  base: mode === 'desktop' ? '/' : base,
  build: mode === 'desktop' ? { outDir: 'dist-desktop' } : {},
  plugins: [
    VitePWA({
      disable: mode === 'desktop',
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'PT2VHF Morse Decode & Sender',
        short_name: 'PT2VHF CW',
        description: 'Decodificador CW com waterfall, AFC e log ADIF',
        lang: 'pt-BR',
        theme_color: '#0b1320',
        background_color: '#0b1320',
        display: 'standalone',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
    }),
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Simulações de sinal (vários segundos de áudio por teste) são lentas nos runners do CI.
    testTimeout: 60000,
  },
}));

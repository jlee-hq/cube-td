import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

export default defineConfig({
  base: './',
  cacheDir: resolve(tmpdir(), 'vite-cube-td'),
  server: { port: 5199, strictPort: true },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        vanilla: resolve(import.meta.dirname, 'vanilla.html'),
        phaser: resolve(import.meta.dirname, 'phaser.html'),
      },
    },
  },
});

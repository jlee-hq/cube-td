import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

export default defineConfig({
  base: './',
  cacheDir: resolve(tmpdir(), 'vite-cube-td'),
  server: { port: 5199, strictPort: true },
  build: {
    // Local builds go to the OS temp dir: inside Dropbox, emptying dist/ fails with EBUSY/EPERM. CI (GitHub Pages) keeps dist/.
    outDir: process.env.CI ? 'dist' : resolve(tmpdir(), 'cube-td-dist'),
    emptyOutDir: true,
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

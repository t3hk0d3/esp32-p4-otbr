import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/ui/',
  plugins: [preact()],
  build: {
    outDir: 'dist/ui',
    assetsDir: 'a',
    // A stylesheet per lazy page chunk: the first screen does not carry the styles of pages nobody opened. The first
    // visit to such a page costs two requests, script and stylesheet.
    cssCodeSplit: true,
    // Vite's default, named because every stylesheet counts against the size budget.
    cssMinify: 'lightningcss',
    rollupOptions: {
      output: {
        chunkFileNames: 'a/[hash:8].js',
        entryFileNames: 'a/[hash:8].js',
        assetFileNames: 'a/[hash:8][extname]',
      },
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});

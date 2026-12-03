import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/ui/',
  plugins: [preact()],
  build: {
    outDir: 'dist/ui',
    assetsDir: 'a',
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

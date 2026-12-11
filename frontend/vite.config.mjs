import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  envPrefix: 'REACT_APP_',
  server: { host: 'localhost', port: 3000, strictPort: true },
  build: {
    outDir: 'build',
    assetsDir: 'static',
    manifest: 'asset-manifest.json',
    assetsInlineLimit: 0,
    license: { fileName: 'browser-licenses.md' },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/setupTests.js'],
  },
});

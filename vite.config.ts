import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { journalStoragePlugin } from './server/journalStoragePlugin.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    journalStoragePlugin(path.resolve(__dirname, 'data/journals')),
  ],
  server: {
    port: 5178,
    strictPort: false,
  },
});

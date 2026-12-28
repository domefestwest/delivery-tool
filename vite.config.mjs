import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Relative paths, because the app opens index.html straight from disk.
export default defineConfig({ base: './', plugins: [react()], build: { outDir: 'build', modulePreload: false, target: 'chrome140' } });

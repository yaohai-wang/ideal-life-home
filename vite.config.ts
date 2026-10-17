import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Only scan the live app, not archived playtest sites alongside it.
  optimizeDeps: { entries: ['index.html'] },
  server: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    proxy: { '/api': `http://127.0.0.1:${process.env.LIFE_API_PORT || '4174'}` },
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the API runs separately on :3001; Vite proxies /api to it so
// the browser sees one origin (as it does in production on Vercel).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' },
  },
});

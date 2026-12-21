import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // During `npm run dev`, forward API calls to the backend running locally
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});

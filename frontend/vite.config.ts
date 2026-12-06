import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: process.env.LIFE_QUEST_PREVIEW_HOST ? [process.env.LIFE_QUEST_PREVIEW_HOST] : [],
    proxy: { '/api': 'http://127.0.0.1:8004' },
  },
});

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  reporter: process.env.CI ? [['line'], ['github']] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    launchOptions: {
      chromiumSandbox: true,
      executablePath: process.env.LIFE_QUEST_CHROMIUM,
    },
  },
});

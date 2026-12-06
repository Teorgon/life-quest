import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

const password = 'browser test password 321';

async function codeFromMail(request: APIRequestContext, email: string) {
  let code = '';
  await expect.poll(async () => {
    const response = await request.get('http://127.0.0.1:8025/api/v1/messages');
    const messages = await response.json() as { messages: { ID: string; To: { Address: string }[] }[] | null };
    const message = messages.messages?.find((row) => row.To.some(({ Address }) => Address === email));
    if (!message) return false;
    const detail = await request.get('http://127.0.0.1:8025/api/v1/message/' + message.ID);
    code = (await detail.json() as { Text: string }).Text.match(/[a-f0-9-]{36}/)?.[0] ?? '';
    return Boolean(code);
  }).toBe(true);
  return code;
}

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByLabel('Электронная почта').fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('button', { name: '+ Задача' })).toBeVisible();
}

test('registers via local mail and refreshes the planner in another client', async ({ page, browser, request }) => {
  const email = `qa-${randomUUID()}@example.org`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Регистрация' }).click();
  await page.getByLabel('Электронная почта').fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Отправить' }).click();
  await page.getByLabel('Код из письма').fill(await codeFromMail(request, email));
  await page.getByRole('button', { name: 'Отправить' }).click();
  await expect(page.getByText('Почта подтверждена. Войдите в аккаунт.')).toBeVisible();
  await signIn(page, email);

  const other = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const second = await other.newPage();
    await signIn(second, email);
    const title = `Синхронизация ${randomUUID()}`;
    await page.getByLabel('Быстро добавить на сегодня').fill(title);
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(page.getByText(title)).toBeVisible();
    await second.reload();
    await expect(second.getByText(title)).toBeVisible();
    await second.getByRole('button', { name: 'Задачи', exact: true }).click();
    await second.getByRole('button', { name: 'Календарь', exact: true }).click();
    await second.getByRole('button', { name: 'Неделя', exact: true }).click();
    await expect(second.getByText(title)).toBeVisible();
  } finally {
    await other.close();
  }
});

test('production PWA caches a public offline page and leaves private API uncached', async ({ page }) => {
  await page.goto('/');
  const manifest = await page.request.get('/manifest.webmanifest');
  expect((await manifest.json()).display).toBe('standalone');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.getByRole('button', { name: 'Аккаунт 1' }).click();
  await expect(page.getByRole('button', { name: '+ Задача' })).toBeVisible();
  const cached = await page.evaluate(async () => {
    const cache = await caches.open('life-quest-offline-v1');
    return (await cache.keys()).map((entry) => new URL(entry.url).pathname);
  });
  expect(cached).toEqual(['/offline.html']);
  await page.context().setOffline(true);
  await expect(page.getByText('Нет подключения. Изменения не будут сохранены до восстановления сети.')).toBeVisible();
});

test('service worker shows the offline page when navigation loses its connection', async ({ page }) => {
  const script = await readFile('dist/sw.js');
  const offline = await readFile('dist/offline.html');
  let disconnected = false;
  const server = createServer((request, response) => {
    if (request.url === '/sw.js') {
      response.writeHead(200, { 'Content-Type': 'application/javascript' }).end(script);
    } else if (request.url === '/offline.html') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(offline);
    } else if (disconnected) {
      request.socket.destroy();
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' })
        .end("<script>navigator.serviceWorker.register('/sw.js')</script>");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No HTTP fixture port');
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    disconnected = true;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Нет подключения' })).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});

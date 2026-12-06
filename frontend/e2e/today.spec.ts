import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`persists a dated task at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Аккаунт 1' }).click();
    await page.getByRole('button', { name: '+ Задача' }).click();
    const title = `Проверка ${randomUUID()}`;
    await page.getByLabel('Название').fill(title);
    await page.getByLabel('Срок').selectOption('date');
    const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'));
    await page.getByLabel('Дата', { exact: true }).fill(today);
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(title)).toBeVisible();
    await page.reload();
    await expect(page.getByText(title)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath(`life-quest-${width}.png`), fullPage: true });
    }
  });
}

test('retains the draft when the network fails', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Аккаунт 2' }).click();
  await page.getByRole('button', { name: '+ Задача' }).click();
  await page.getByLabel('Название').fill('Черновик');
  await page.route('**/api/v1/tasks', (route) => route.abort());
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Название')).toHaveValue('Черновик');
});

test('rejects a stale draft when another tab switches accounts', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Аккаунт 1' }).click();
  await page.getByRole('button', { name: '+ Задача' }).click();

  const title = `Черновик ${randomUUID()}`;
  await page.getByLabel('Название').fill(title);
  const otherTab = await context.newPage();
  const response = await otherTab.request.post('/api/v1/session', {
    headers: { 'X-Life-Quest': '1' },
    data: { account: 'demo-b' },
  });
  expect(response.ok()).toBe(true);

  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('alert')).toContainText('Сессия изменилась');
  await expect(page.getByLabel('Название')).toHaveCount(0);

  const tasks = await otherTab.request.get('/api/v1/tasks', {
    headers: { 'X-Life-Quest-Account': 'demo-b' },
  });
  expect(tasks.ok()).toBe(true);
  expect(await tasks.json()).not.toContainEqual(expect.objectContaining({ title }));
});

import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`persists a dated task at ${width}px`, async ({ page }) => {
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

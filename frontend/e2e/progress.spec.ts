import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('creates a goal and updates its server progress from a linked task', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Аккаунт 1' }).click();
  await page.getByRole('button', { name: 'Цели', exact: true }).click();
  await page.getByRole('button', { name: 'Новая цель' }).click();
  const title = `Цель ${randomUUID()}`;
  await page.getByLabel('Название цели').fill(title);
  await page.getByRole('button', { name: 'Сохранить цель' }).click();
  const goal = page.locator('section').filter({ has: page.getByRole('heading', { name: title }) });
  await expect(goal.getByText('Нет шагов')).toBeVisible();
  await goal.getByRole('button', { name: 'Добавить задачу к цели' }).click();
  const step = `Шаг ${randomUUID()}`;
  const editor = page.getByRole('form', { name: 'Новая задача' });
  await editor.getByLabel('Название').fill(step);
  await editor.getByLabel('Статус', { exact: true }).selectOption('done');
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  await expect(goal.getByText('100% · 1 из 1 шагов')).toBeVisible();
  await goal.getByText('Связанные задачи').click();
  await expect(goal.getByText(step, { exact: false })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Цели', exact: true }).click();
  await expect(goal.getByText('100% · 1 из 1 шагов')).toBeVisible();
});

test('marks a scheduled habit from Today and persists it in another client', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Аккаунт 1' }).click();
  await page.getByRole('button', { name: 'Привычки', exact: true }).click();
  await page.getByRole('button', { name: 'Новая привычка' }).click();
  const title = `Привычка ${randomUUID()}`;
  await page.getByLabel('Название привычки').fill(title);
  await page.getByRole('button', { name: 'Сохранить привычку' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click();
  const habit = page.getByRole('listitem').filter({ hasText: title });
  await habit.getByRole('button', { name: 'Отметить выполнение' }).click();
  await expect(habit.getByRole('button', { name: 'Отменить отметку' })).toBeVisible();

  const peer = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const second = await peer.newPage();
    await second.goto('/');
    await second.getByRole('button', { name: 'Аккаунт 1' }).click();
    const mirrored = second.getByRole('listitem').filter({ hasText: title });
    await expect(mirrored.getByRole('button', { name: 'Отменить отметку' })).toBeVisible();
    await mirrored.getByRole('button', { name: 'Отменить отметку' }).click();
    await page.reload();
    await expect(habit.getByRole('button', { name: 'Отметить выполнение' })).toBeVisible();
  } finally {
    await peer.close();
  }
});

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`E2 sections fit a ${width}px viewport`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Аккаунт 1' }).click();
    for (const [section, file] of [['Цели', 'goals'], ['Привычки', 'habits']] as const) {
      await page.getByRole('button', { name: section, exact: true }).click();
      await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width === 390 || width === 1440) {
        await expect(page.getByRole('status')).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath(`life-quest-${file}-${width}.png`), fullPage: true });
      }
    }
    await page.getByRole('button', { name: 'Сегодня', exact: true }).click();
    await page.getByRole('button', { name: 'Статистика', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Завершения за эту неделю' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath(`life-quest-statistics-${width}.png`), fullPage: true });
    }
  });
}

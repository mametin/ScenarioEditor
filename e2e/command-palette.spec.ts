import { expect, test } from './fixtures';
import { cards, createProject, graphWithNodes, openScreen } from './helpers';

const palette = (page: import('@playwright/test').Page) => page.locator('.command-search');

test.describe('コマンドパレット', () => {
  test('Ctrl+Shift+Pで開き、「>」付きのコマンドモードになる', async ({ page }) => {
    await createProject(page);
    await page.keyboard.press('Control+Shift+P');
    await expect(palette(page)).toBeVisible();
    await expect(palette(page).getByRole('searchbox')).toHaveValue(/^>/);
    await expect(palette(page).getByRole('listbox', { name: 'コマンド' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette(page)).toHaveCount(0);
  });

  test('F1でも開ける', async ({ page }) => {
    await createProject(page);
    await page.keyboard.press('F1');
    await expect(palette(page).getByRole('listbox', { name: 'コマンド' })).toBeVisible();
  });

  test('グラフのコマンドを名前で探して実行できる', async ({ page }) => {
    await graphWithNodes(page, 1);
    await page.keyboard.press('Control+Shift+P');
    await page.keyboard.type('ノードを追加');
    await page.keyboard.press('Enter');
    await expect(palette(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(2);
  });

  test('コマンドで画面を切り替えられる', async ({ page }) => {
    await createProject(page);
    await openScreen(page, 'グラフ');
    await page.keyboard.press('F1');
    await page.keyboard.type('執筆');
    const option = palette(page).getByRole('option').first();
    await expect(option).toContainText('執筆');
    await page.keyboard.press('Enter');
    await expect(page.locator('.activity-bar').getByRole('button', { name: '執筆', exact: true })).toHaveAttribute('aria-current', 'page');
  });
});

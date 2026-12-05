import { expect, test } from './fixtures';
import { cards, center, emptyPoint, graphWithNodes } from './helpers';

test.describe('右クリックメニューと名前の変更', () => {
  test.beforeEach(async ({ page }) => { await graphWithNodes(page, 2); });

  test('カードの右クリックでカードのメニューが開き、複製できる', async ({ page }) => {
    const card = await center(cards(page).first());
    await page.mouse.click(card.x, card.y, { button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /本文パネルで編集/ })).toBeVisible();
    await menu.getByRole('menuitem', { name: /複製/ }).click();
    await expect(menu).toHaveCount(0);
    await expect(cards(page)).toHaveCount(3);
  });

  test('空白の右クリックでキャンバスのメニューが開き、Escで閉じる', async ({ page }) => {
    const point = await emptyPoint(page);
    await page.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /ここにノードを追加/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /自動整列/ })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });

  test('キャンバスのメニューから、その位置にノードを追加する', async ({ page }) => {
    const point = await emptyPoint(page);
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await page.getByRole('menuitem', { name: /ここにノードを追加/ }).click();
    await expect(cards(page)).toHaveCount(3);
  });

  test('Shift+F10でカードのメニューを開ける', async ({ page }) => {
    await cards(page).first().click();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu').getByRole('menuitem', { name: /複製/ })).toBeVisible();
  });

  test('ノード一覧でF2を押すと名前を変更できる', async ({ page }) => {
    const row = page.getByRole('treeitem').first();
    await row.click();
    await page.keyboard.press('F2');
    const input = page.getByRole('textbox', { name: '新しいノード名' });
    await expect(input).toBeFocused();
    await input.fill('酒場での出会い');
    await input.press('Enter');
    await expect(page.getByRole('treeitem').filter({ hasText: '酒場での出会い' })).toHaveCount(1);
    await expect(cards(page).filter({ hasText: '酒場での出会い' })).toHaveCount(1);
  });

  test('ノード一覧の右クリックメニューから名前を変更し、Escで取り消せる', async ({ page }) => {
    const row = page.getByRole('treeitem').first();
    const original = (await row.innerText()).trim();
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /名前を変更/ }).click();
    const input = page.getByRole('textbox', { name: '新しいノード名' });
    await input.fill('取り消される名前');
    await input.press('Escape');
    await expect(page.getByText('取り消される名前')).toHaveCount(0);
    await expect(page.getByRole('treeitem').first()).toContainText(original.split('\n')[0]);
  });
});

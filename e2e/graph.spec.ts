import { expect, test } from './fixtures';
import { cards, center, drag, emptyPoint, graphWithNodes, openScreen, transform } from './helpers';

test.describe('グラフのモードなし操作', () => {
  test.beforeEach(async ({ page }) => { await graphWithNodes(page, 3); });

  test('ノードをドラッグするとノードだけが動く', async ({ page }) => {
    const card = cards(page).first();
    const before = await center(card);
    const view = await transform(page);
    await drag(page, before, { x: before.x + 120, y: before.y + 80 });
    const after = await center(card);
    expect(after.x - before.x).toBeGreaterThan(100);
    expect(after.y - before.y).toBeGreaterThan(60);
    expect(await transform(page)).toEqual(view);
    // The move is one undo step.
    await page.keyboard.press('Control+z');
    await expect.poll(async () => Math.round((await center(card)).x)).toBe(Math.round(before.x));
  });

  test('空白をドラッグすると画面が動き、ノードの位置は変わらない', async ({ page }) => {
    const card = cards(page).first();
    const nodeStyle = await card.evaluate(el => (el as HTMLElement).style.transform);
    const selected = await page.locator('.react-flow__node.selected').count();
    const before = await transform(page);
    const start = await emptyPoint(page);
    await drag(page, start, { x: start.x + 150, y: start.y + 60 });
    const after = await transform(page);
    expect(after.x - before.x).toBeCloseTo(150, -1);
    expect(after.y - before.y).toBeCloseTo(60, -1);
    expect(await card.evaluate(el => (el as HTMLElement).style.transform)).toBe(nodeStyle);
    // Panning is not a click on the canvas, so it keeps the selection.
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(selected);
  });

  test('右ボタンのドラッグでも画面が動き、メニューは開かない', async ({ page }) => {
    const before = await transform(page);
    const start = await emptyPoint(page);
    await drag(page, start, { x: start.x + 100, y: start.y + 40 }, { button: 'right' });
    expect((await transform(page)).x - before.x).toBeCloseTo(100, -1);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('Shift＋ドラッグで範囲選択する', async ({ page }) => {
    const boxes = await cards(page).evaluateAll(els => els.map(el => el.getBoundingClientRect()).map(r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })));
    const left = Math.min(...boxes.map(b => b.left)) - 30, top = Math.min(...boxes.map(b => b.top)) - 30;
    const right = Math.max(...boxes.map(b => b.right)) + 30, bottom = Math.max(...boxes.map(b => b.bottom)) + 30;
    const before = await transform(page);
    await page.keyboard.down('Shift');
    await drag(page, { x: left, y: top }, { x: right, y: bottom });
    await page.keyboard.up('Shift');
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(3);
    expect(await transform(page)).toEqual(before);
    // Esc on the canvas clears the selection.
    await page.keyboard.press('Escape');
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
  });

  test('ホイール（2本指スクロール）で画面が動き、ズームはしない', async ({ page }) => {
    const before = await transform(page);
    const point = await emptyPoint(page);
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(40, 120);
    await expect.poll(async () => Math.round((await transform(page)).y)).toBe(Math.round(before.y - 120));
    const after = await transform(page);
    expect(after.x).toBeCloseTo(before.x - 40, 0);
    expect(after.zoom).toBe(before.zoom);
  });

  test('Ctrl＋ホイール（ピンチ）でズームする', async ({ page }) => {
    const before = await transform(page);
    const point = await emptyPoint(page);
    await page.mouse.move(point.x, point.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -200);
    await expect.poll(async () => (await transform(page)).zoom).toBeGreaterThan(before.zoom);
    const zoomed = (await transform(page)).zoom;
    await page.mouse.wheel(0, 400);
    await expect.poll(async () => (await transform(page)).zoom).toBeLessThan(zoomed);
    await page.keyboard.up('Control');
  });

  test('空白のダブルクリックでノードを追加する', async ({ page }) => {
    const point = await emptyPoint(page);
    await page.mouse.dblclick(point.x, point.y);
    await expect(cards(page)).toHaveCount(4);
  });

  test('自動整列で重なりのない配置になり、Undoで戻せる', async ({ page }) => {
    // Pile the cards on top of each other first.
    const first = await center(cards(page).nth(0));
    for (const index of [1, 2]) {
      const card = await center(cards(page).nth(index));
      await drag(page, card, { x: first.x + 10 * index, y: first.y + 10 * index });
    }
    const piled = await cards(page).evaluateAll(els => els.map(el => (el as HTMLElement).style.transform));
    await page.locator('.graph-toolbar').getByRole('button', { name: '自動整列' }).click();
    await expect.poll(async () => {
      const rects = await cards(page).evaluateAll(els => els.map(el => el.getBoundingClientRect()).map(r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom })));
      return rects.some((a, i) => rects.some((b, j) => i < j && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b));
    }, { message: 'cards still overlap after auto-arrange' }).toBe(false);
    await page.locator('.graph-toolbar').getByRole('button', { name: '↶ Undo' }).click();
    await expect.poll(() => cards(page).evaluateAll(els => els.map(el => (el as HTMLElement).style.transform))).toEqual(piled);
  });
});

test.describe('画面を切り替えたときのグラフの状態', () => {
  test('ほかの画面から戻っても、表示位置・拡大率とUndoの履歴が残る', async ({ page }) => {
    await graphWithNodes(page, 3);
    const card = cards(page).first();
    const start = await center(card);
    await drag(page, start, { x: start.x + 120, y: start.y + 60 });
    const moved = await center(card);
    const from = await emptyPoint(page);
    await drag(page, from, { x: from.x - 90, y: from.y + 40 });
    await page.locator('.react-flow__controls-zoomout').click();
    await page.waitForTimeout(400);
    const view = await transform(page);
    await openScreen(page, '概要');
    await expect(cards(page)).toHaveCount(0);
    await openScreen(page, 'グラフ');
    await expect(cards(page)).toHaveCount(3);
    await page.waitForTimeout(300);
    const back = await transform(page);
    expect(back.zoom).toBeCloseTo(view.zoom, 3);
    expect(back.x).toBeCloseTo(view.x, 0);
    expect(back.y).toBeCloseTo(view.y, 0);
    await expect(page.locator('.graph-toolbar').getByRole('button', { name: '↶ Undo' })).toBeEnabled();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => Math.round((await center(card)).x)).not.toBe(Math.round(moved.x));
  });
});

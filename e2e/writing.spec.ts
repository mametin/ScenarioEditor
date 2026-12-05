import { expect, test } from './fixtures';
import { graphWithNodes, openScreen } from './helpers';

test('執筆画面で長い本文をホイールでスクロールでき、書式ツールバーは上に残る', async ({ page }) => {
  await graphWithNodes(page, 1);
  await openScreen(page, '執筆');
  const editor = page.locator('.writing-page .ProseMirror');
  await expect(editor).toBeVisible();
  await editor.click();
  for (let i = 0; i < 60; i++) await page.keyboard.type(`第${i + 1}段落。探索者たちは霧の中を進む。`), await page.keyboard.press('Enter');
  // Find the element that actually scrolls the writing page.
  const scroller = await page.evaluateHandle(() => {
    let el: HTMLElement | null = document.querySelector('.writing-page .ProseMirror');
    while (el && !(el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    return el;
  });
  expect(await scroller.evaluate(el => !!el)).toBe(true);
  const toolbar = page.getByRole('toolbar', { name: '本文の書式' });
  await scroller.evaluate(el => { (el as HTMLElement).scrollTop = 0; });
  const box = (await editor.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, Math.min(box.y + 200, 700));
  await page.mouse.wheel(0, 1200);
  await expect.poll(() => scroller.evaluate(el => (el as HTMLElement).scrollTop)).toBeGreaterThan(300);
  // The page around the workbench does not scroll: the title bar and status bar stay in view.
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
  await expect(page.locator('.statusbar')).toBeInViewport();
  await expect(toolbar).toBeInViewport();
  const toolbarTop = (await toolbar.boundingBox())!.y;
  expect(toolbarTop).toBeGreaterThanOrEqual(((await scroller.evaluate(el => (el as HTMLElement).getBoundingClientRect().top))) - 1);
});

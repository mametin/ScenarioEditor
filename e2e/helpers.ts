import { expect, type Locator, type Page } from '@playwright/test';

export const cards = (page: Page) => page.locator('.react-flow__node');
export const viewport = (page: Page) => page.locator('.react-flow__viewport');
export const pane = (page: Page) => page.locator('.react-flow__pane');

/** Opens the app with empty browser storage and creates a new project. */
export async function createProject(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: '＋ 新規プロジェクト' }).click();
  await expect(page.locator('.activity-bar')).toBeVisible();
}

export async function openScreen(page: Page, name: string) {
  await page.locator('.activity-bar').getByRole('button', { name, exact: true }).click();
}

/** Creates a project, opens the graph and adds `count` nodes with the toolbar button. */
export async function graphWithNodes(page: Page, count: number) {
  await createProject(page);
  await openScreen(page, 'グラフ');
  const add = page.locator('.graph-toolbar').getByRole('button', { name: '＋ ノード' });
  for (let i = 1; i <= count; i++) {
    await add.click();
    await expect(cards(page)).toHaveCount(i);
  }
  // Let React Flow measure the cards and any reveal animation settle.
  await page.waitForTimeout(400);
}

export async function center(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('element has no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

/** Parses React Flow's viewport transform: translate(x, y) scale(z). */
export async function transform(page: Page) {
  const style = await viewport(page).evaluate(el => (el as HTMLElement).style.transform);
  const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(style);
  if (!match) throw new Error(`unexpected transform: ${style}`);
  return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) };
}

/** A point on the empty canvas: inside the pane, away from every card and from the controls and minimap. */
export async function emptyPoint(page: Page) {
  const area = (await pane(page).boundingBox())!;
  const boxes = await cards(page).evaluateAll(els => els.map(el => el.getBoundingClientRect()).map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
  for (let y = area.y + 40; y < area.y + area.height - 200; y += 30) {
    for (let x = area.x + 80; x < area.x + area.width - 240; x += 30) {
      if (boxes.every(b => x < b.x - 20 || x > b.x + b.w + 20 || y < b.y - 20 || y > b.y + b.h + 20)) {
        const hit = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('react-flow__pane'), [x, y]);
        if (hit) return { x, y };
      }
    }
  }
  throw new Error('no empty point on the canvas');
}

export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, options: { button?: 'left' | 'middle' | 'right' } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: options.button });
  await page.mouse.move(from.x + (to.x - from.x) / 3, from.y + (to.y - from.y) / 3, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up({ button: options.button });
}

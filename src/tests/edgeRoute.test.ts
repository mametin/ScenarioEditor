import { describe, expect, it } from 'vitest';
import { edgeRoute, roundedPolyline, rowSpaceFor, type CardBox } from '../components/graph/edgeRoute';

/** Every point written in the path, in order. A rounded corner lists its corner point, so consecutive points form the route. */
const points = (path: string) => {
  const numbers = path.match(/-?[\d.]+/g)!.map(Number);
  return Array.from({ length: numbers.length / 2 }, (_, index) => [numbers[index * 2], numbers[index * 2 + 1]] as const);
};
/** True when some straight piece of a routed path passes through the inside of the card. */
const crosses = (path: string, card: CardBox) => points(path).some(([x1, y1], index, all) => {
  const next = all[index + 1];
  if (!next) return false;
  const [x2, y2] = next;
  return Math.max(x1, x2) > card.left && Math.min(x1, x2) < card.right && Math.max(y1, y2) > card.top && Math.min(y1, y2) < card.bottom;
});
/** A 260×128 card at (x, y), with its handles' outer ends 16px outside its left and right edges, as on the canvas. */
const card = (x: number, y: number) => ({ box: { left: x, right: x + 260, top: y, bottom: y + 128 }, out: [x + 276, y + 64] as const, in: [x - 16, y + 64] as const });

describe('接続線の経路', () => {
  it('右のカードへの接続はこれまでどおり緩やかな曲線', () => {
    expect(edgeRoute(260, 64, 544, 64).path).toBe('M 260 64 Q 402 64 544 64');
    // A card to the lower right keeps the curve too.
    const a = card(0, 0); const b = card(356, 400);
    const route = edgeRoute(...a.out, ...b.in, { source: a.box, target: b.box });
    expect(route.routed).toBe(false);
    expect(route.path).toContain(' Q ');
  });

  it('真下のカードへの接続は、2枚のカードの間を通る', () => {
    const a = card(0, 0); const b = card(0, 176);
    const route = edgeRoute(...a.out, ...b.in, { source: a.box, target: b.box });
    expect(route.routed).toBe(true);
    expect(crosses(route.path, a.box) || crosses(route.path, b.box)).toBe(false);
    // In the lower part of the 48px space between the cards, since it goes down.
    expect(points(route.path).some(([, y]) => y === 164)).toBe(true);
    expect(route.labelY).toBe(164);
  });

  it('同じ高さの左のカードへの接続は、両方のカードの上を回る', () => {
    const a = card(0, 0); const b = card(356, 0);
    const route = edgeRoute(...b.out, ...a.in, { source: b.box, target: a.box });
    expect(crosses(route.path, a.box) || crosses(route.path, b.box)).toBe(false);
    expect(Math.min(...points(route.path).map(([, y]) => y))).toBeLessThan(0);
    expect(route.path.startsWith('M 632 64')).toBe(true);
    expect(route.path.endsWith('L -16 64')).toBe(true);
  });

  it('戻る接続の曲がり角は、隣に並んだカードにかからない', () => {
    // Three cards in a row with the spacing new cards get: the link from the right one back to the middle one turns in the
    // space between the cards instead of inside the left one.
    const left = card(-356, 0); const middle = card(0, 0); const right = card(356, 0);
    const route = edgeRoute(...right.out, ...middle.in, { source: right.box, target: middle.box });
    expect([left, middle, right].some(item => crosses(route.path, item.box))).toBe(false);
  });

  it('間に別の段があっても、その段のカードを横切らない', () => {
    // An auto-arranged grid (columns 120px apart, rows 48px apart): a link from the bottom row back to the top left passes
    // between the rows and columns instead of through the middle row.
    const target = card(0, 0); const source = card(380, 352); const between = [card(0, 176), card(380, 176)];
    const route = edgeRoute(...source.out, ...target.in, { source: source.box, target: target.box });
    expect([target, source, ...between].some(item => crosses(route.path, item.box))).toBe(false);
    const back = edgeRoute(...target.out, ...source.in, { source: target.box, target: source.box });
    expect(back.routed).toBe(false);
  });

  it('同じ段の間を通る上向きと下向きの線は離れて通る', () => {
    // A hub in the top row, a card below it to the right, and a card further right on the top row (as auto-arrange lays out
    // a hub the players return to): the link from the lower card up to the hub and the one from the right card down to the
    // lower card cross the same space between the rows.
    // The same with a taller hub, or a taller row above, which leaves more space between the rows.
    for (const [hubHeight, lowerTop] of [[128, 176], [152, 200], [128, 192], [152, 224]]) {
      const hub = card(380, 0); hub.box.bottom = hubHeight;
      const lower = card(760, lowerTop); const right = card(1140, 0);
      const up = edgeRoute(...lower.out, ...hub.in, { source: lower.box, target: hub.box });
      const down = edgeRoute(...right.out, ...lower.in, { source: right.box, target: lower.box });
      // A card further right on the lower row links back to the lower card, after a link forward to it (its second link).
      const next = card(1140, lowerTop);
      const over = edgeRoute(...next.out, ...lower.in, { track: 1, tracks: 2, way: 0, ways: 1, source: next.box, target: lower.box });
      const heights = [up.labelY, over.labelY, down.labelY];
      expect(heights[1] - heights[0]).toBeGreaterThanOrEqual(12);
      expect(heights[2] - heights[1]).toBeGreaterThanOrEqual(12);
      for (const route of [up, down, over]) expect([hub, lower, right, next].some(item => crosses(route.path, item.box))).toBe(false);
    }
  });

  it('往復する複数の接続でも、上向きの線はすべて下向きの線より上を通る', () => {
    // Links between two stacked cards, in the order they were made, numbered as the graph numbers them.
    const a = card(0, 0); const b = card(0, 176);
    for (const order of [['down', 'down', 'up'], ['down', 'down', 'down', 'up'], ['down', 'up', 'down', 'up'], ['up', 'up', 'down', 'down']]) {
      const runs = order.map((direction, track) => {
        const options = { track, tracks: order.length, way: order.slice(0, track).filter(item => item === direction).length, ways: order.filter(item => item === direction).length };
        const route = direction === 'down' ? edgeRoute(...a.out, ...b.in, { ...options, source: a.box, target: b.box }) : edgeRoute(...b.out, ...a.in, { ...options, source: b.box, target: a.box });
        return { direction, y: route.labelY };
      });
      const heights = (direction: string) => runs.filter(run => run.direction === direction).map(run => run.y);
      expect(Math.max(...heights('up')) + 8).toBeLessThanOrEqual(Math.min(...heights('down')));
      expect(new Set(runs.map(run => run.y)).size).toBe(order.length);
      for (const run of runs) expect(run.y > 128 && run.y < 176).toBe(true);
    }
    // Two cards on one row that overlap side to side send links both ways over the top; those keep apart too.
    const left = card(0, 0); const right = card(200, 0);
    const there = edgeRoute(...left.out, ...right.in, { track: 0, tracks: 2, way: 0, ways: 1, source: left.box, target: right.box });
    const back = edgeRoute(...right.out, ...left.in, { track: 1, tracks: 2, way: 0, ways: 1, source: right.box, target: left.box });
    expect(there.routed && back.routed).toBe(true);
    expect(Math.abs(there.labelY - back.labelY)).toBeGreaterThanOrEqual(8);
  });

  it('左下・右上にずれて重なるカードの間も、カードを横切らない', () => {
    const a = card(0, 0); const b = card(120, 200);
    for (const route of [edgeRoute(...a.out, ...b.in, { source: a.box, target: b.box }), edgeRoute(...b.out, ...a.in, { source: b.box, target: a.box })]) {
      expect(route.routed).toBe(true);
      expect(crosses(route.path, a.box) || crosses(route.path, b.box)).toBe(false);
    }
  });

  it('同じカードの間の複数の接続は、別の経路を通り、ラベルも重ならない', () => {
    const a = card(0, 0); const b = card(356, 0);
    const one = edgeRoute(...b.out, ...a.in, { track: 0, tracks: 2, source: b.box, target: a.box });
    const two = edgeRoute(...b.out, ...a.in, { track: 1, tracks: 2, source: b.box, target: a.box });
    expect(one.path).not.toBe(two.path);
    expect(Math.abs(one.labelX - two.labelX)).toBeGreaterThan(60);
  });

  it('上下に並んだカードの往復は、間の同じ所を通らない', () => {
    const a = card(0, 0); const b = card(0, 176);
    const down = edgeRoute(...a.out, ...b.in, { lane: -28, track: 0, tracks: 2, source: a.box, target: b.box });
    const up = edgeRoute(...b.out, ...a.in, { lane: -28, track: 1, tracks: 2, source: b.box, target: a.box });
    expect(down.labelY).not.toBe(up.labelY);
    expect(Math.abs(down.labelX - up.labelX)).toBeGreaterThan(60);
  });

  it('多くの接続が並んでも、2枚のカードの間からはみ出さない', () => {
    const a = card(0, 0); const b = card(0, 176); const above = card(0, -176);
    for (let track = 0; track < 5; track++) {
      const route = edgeRoute(...a.out, ...b.in, { track, tracks: 5, source: a.box, target: b.box });
      expect(route.labelY > 128 && route.labelY < 176).toBe(true);
      expect([a, b].some(item => crosses(route.path, item.box))).toBe(false);
    }
    // Links back on one row pass above it, below the row above.
    const c = card(356, 0);
    for (let track = 0; track < 3; track++) {
      const route = edgeRoute(...c.out, ...a.in, { track, tracks: 3, source: c.box, target: a.box });
      expect([a, c, above].some(item => crosses(route.path, item.box))).toBe(false);
    }
  });

  it('ほとんど隙間のない左右のカードでも、矢印が逆を向かない', () => {
    // Cards 10px apart on different rows: the handles overlap, so the line goes around instead of doubling back.
    const a = card(0, 300); const b = card(270, 0);
    const route = edgeRoute(...a.out, ...b.in, { source: a.box, target: b.box });
    expect(route.routed).toBe(true);
    expect(route.path.endsWith(`L ${b.in[0]} ${b.in[1]}`)).toBe(true);
    const [last, beforeLast] = [points(route.path).at(-1)!, points(route.path).at(-2)!];
    expect(last[0]).toBeGreaterThan(beforeLast[0]);
    expect([a, b].some(item => crosses(route.path, item.box))).toBe(false);
  });

  it('角は丸め、短い区間では丸めすぎない', () => {
    expect(roundedPolyline([[0, 0], [10, 0], [10, 100]], 12)).toBe('M 0 0 L 5 0 Q 10 0 10 5 L 10 100');
  });

  it('同じ2枚の間の4本以上の接続も、段の間で重ならずに通る', () => {
    /** Heights where `up` links going up and `down` links coming down cross between two stacked cards `space` apart. */
    const runs = (up: number, down: number, space: number) => {
      const a = card(0, 0); const b = card(0, 128 + space);
      const order = [...Array(down).fill('down'), ...Array(up).fill('up')] as string[];
      return order.map((direction, track) => {
        const options = { track, tracks: order.length, way: order.slice(0, track).filter(item => item === direction).length, ways: order.filter(item => item === direction).length };
        const route = direction === 'down' ? edgeRoute(...a.out, ...b.in, { ...options, source: a.box, target: b.box }) : edgeRoute(...b.out, ...a.in, { ...options, source: b.box, target: a.box });
        expect([a, b].some(item => crosses(route.path, item.box))).toBe(false);
        return { direction, y: route.labelY };
      });
    };
    const closest = (ys: number[]) => Math.min(...[...ys].sort((x, y) => x - y).slice(1).map((y, index, all) => y - [...ys].sort((p, q) => p - q)[index]));
    for (const [up, down] of [[4, 0], [0, 4], [4, 4], [6, 2], [2, 6], [5, 5]]) {
      // In the space auto-arrange leaves for them, the links run the usual distance apart, ups above downs.
      const space = rowSpaceFor(up, down);
      const wide = runs(up, down, space);
      expect(closest(wide.map(run => run.y))).toBeGreaterThanOrEqual(8);
      for (const run of wide) expect(run.y > 128 && run.y < 128 + space).toBe(true);
      const ups = wide.filter(run => run.direction === 'up').map(run => run.y); const downs = wide.filter(run => run.direction === 'down').map(run => run.y);
      if (ups.length && downs.length) expect(Math.max(...ups)).toBeLessThan(Math.min(...downs));
      // The line over the top of the lower row (24px above it) stays clear of them.
      for (const run of wide) expect(Math.abs(run.y - (128 + space - 24))).toBeGreaterThanOrEqual(4);
      // In the usual space, as a user may place the cards, they close up but never run together.
      const narrow = runs(up, down, 48);
      expect(closest(narrow.map(run => run.y))).toBeGreaterThanOrEqual(4);
      for (const run of narrow) expect(run.y > 128 && run.y < 176).toBe(true);
    }
    // Up to three each way keep the usual space.
    expect(rowSpaceFor(3, 3)).toBe(48);
    expect(rowSpaceFor(4, 0)).toBeGreaterThan(48);
  });
});

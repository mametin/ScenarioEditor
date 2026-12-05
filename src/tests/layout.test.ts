import { describe, expect, it } from 'vitest';
import { createProject } from '../domain/project';
import { connect, createNode } from '../domain/graph';
import { autoArrangeGraph, crossingCount, orderToReduceCrossings } from '../domain/layout';
import { edgeRoute, type CardBox } from '../components/graph/edgeRoute';
import { toFlowEdges } from '../components/graph/adapter';
import type { Snapshot } from '../domain/schema';

/** A scenario with the given scenes and links, each scene an empty 260×128 card. */
function scenario(titles: string[], links: Array<[number, number]>) {
  const project = createProject('テスト');
  const ids = titles.map((title, index) => createNode(project, { x: index * 10, y: 0 }, title));
  for (const [from, to] of links) connect(project, ids[from], ids[to], 'progression');
  return { project, ids };
}
const boxes = (snapshot: Snapshot) => new Map(snapshot.nodes.map(node => [node.id, { left: node.position.x, right: node.position.x + 260, top: node.position.y, bottom: node.position.y + 128 }]));
const crosses = (path: string, card: CardBox) => {
  const numbers = path.match(/-?[\d.]+/g)!.map(Number);
  const points = Array.from({ length: numbers.length / 2 }, (_, index) => [numbers[index * 2], numbers[index * 2 + 1]]);
  return points.some(([x1, y1], index) => {
    const next = points[index + 1];
    if (!next) return false;
    const [x2, y2] = next;
    return Math.max(x1, x2) > card.left && Math.min(x1, x2) < card.right && Math.max(y1, y2) > card.top && Math.min(y1, y2) < card.bottom;
  });
};

describe('自動整列', () => {
  it('ループのあるシナリオも左から右へ並べる', () => {
    // 1 → 2 → 3 → 1: the scenes used to pile up in one column, with every link drawn behind the cards.
    const { project, ids } = scenario(['導入', '調査', '対決'], [[0, 1], [1, 2], [2, 0]]);
    const arranged = autoArrangeGraph(project);
    const x = ids.map(id => arranged.nodes.find(node => node.id === id)!.position.x);
    expect(x[0]).toBeLessThan(x[1]);
    expect(x[1]).toBeLessThan(x[2]);
  });

  it('何度も戻ってくる拠点は、行き先より左に置く', () => {
    const { project, ids } = scenario(['導入', '拠点', '図書館', '屋敷', '結末'], [[0, 1], [1, 2], [2, 1], [1, 3], [3, 1], [3, 4]]);
    const arranged = autoArrangeGraph(project);
    const at = (index: number) => arranged.nodes.find(node => node.id === ids[index])!.position;
    expect(at(0).x).toBeLessThan(at(1).x);
    expect(at(1).x).toBeLessThan(at(2).x);
    expect(at(2).x).toBe(at(3).x);
    expect(at(3).x).toBeLessThan(at(4).x);
  });

  it('始まりの場面を後から作っても、そこから右へ並べる', () => {
    // The ending was made first; the opening, which nothing leads to, still comes first.
    const { project, ids } = scenario(['結末', '導入', '調査'], [[1, 2], [2, 0], [0, 2]]);
    const arranged = autoArrangeGraph(project);
    const x = ids.map(id => arranged.nodes.find(node => node.id === id)!.position.x);
    expect(x[1]).toBeLessThan(x[2]);
    expect(x[2]).toBeLessThan(x[0]);
  });

  it('始まりの分からないループは、いちばん左のカードから並べ、2回整列しても変わらない', () => {
    // A loop with no way in: the card the user put furthest left leads.
    const { project, ids } = scenario(['結末', '導入', '調査'], [[1, 2], [2, 0], [0, 1]]);
    project.nodes.find(node => node.id === ids[1])!.position = { x: -500, y: 0 };
    const once = autoArrangeGraph(project);
    const x = ids.map(id => once.nodes.find(node => node.id === id)!.position.x);
    expect(x[1]).toBeLessThan(x[2]);
    expect(x[2]).toBeLessThan(x[0]);
    expect(autoArrangeGraph(once).nodes.map(node => node.position)).toEqual(once.nodes.map(node => node.position));
  });

  it('背の高いグループがあっても、ほかの列に大きな隙間を作らない', () => {
    // a → b → c and b → d → e, with c as tall as a large group: it shares column 2 with d.
    const { project, ids } = scenario(['a', 'b', 'c', 'd', 'e'], [[0, 1], [1, 2], [1, 3], [3, 4]]);
    const group = project.nodes.find(node => node.id === ids[2])!;
    group.size = { width: 600, height: 900 };
    const arranged = autoArrangeGraph(project);
    const at = (index: number) => arranged.nodes.find(node => node.id === ids[index])!.position;
    // d goes below c in their column; e, in the next column, stays in the top row instead of far below.
    expect(at(3).y).toBeGreaterThanOrEqual(at(2).y + 900);
    expect(at(4).y - at(1).y).toBeLessThan(400);
  });

  it('列の中の順番を、線が交差しないように並べ替える', () => {
    // a → c and b → d, with d made before c: kept in the order made, the two links would cross.
    const { project, ids } = scenario(['a', 'b', 'd', 'c'], [[0, 3], [1, 2]]);
    const arranged = autoArrangeGraph(project);
    const y = ids.map(id => arranged.nodes.find(node => node.id === id)!.position.y);
    expect(y[3]).toBe(y[0]);
    expect(y[2]).toBe(y[1]);
  });

  it('並べ替えで交差が増えるときは元の順番のままにする', () => {
    // On small random graphs with links across one or two columns, the barycentre sweeps alone end with more crossings
    // than they started with in about 1.5% of cases; the order kept never has more.
    let seed = 11;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let trial = 0; trial < 3000; trial++) {
      const width = 3 + Math.floor(random() * 3);
      const columns = Array.from({ length: width }, (_, column) => Array.from({ length: 1 + Math.floor(random() * 4) }, (_, index) => ({ id: `${column}-${index}` })));
      const rank = new Map(columns.flatMap((column, index) => column.map(card => [card.id, index] as const)));
      const links: Array<[string, string]> = [];
      for (let count = 1 + Math.floor(random() * 9); count > 0; count--) {
        const from = Math.floor(random() * (width - 1)); const to = from + 1 + Math.floor(random() * Math.min(2, width - 1 - from));
        links.push([columns[from][Math.floor(random() * columns[from].length)].id, columns[to][Math.floor(random() * columns[to].length)].id]);
      }
      const rows = Math.max(...columns.map(column => column.length));
      const firstRow = columns.map(column => Math.floor((rows - column.length) / 2));
      const rowsOf = () => new Map(columns.flatMap((column, index) => column.map((card, row) => [card.id, firstRow[index] + row] as const)));
      const before = crossingCount(rowsOf(), links, rank);
      orderToReduceCrossings(columns, firstRow, links, rank);
      expect(crossingCount(rowsOf(), links, rank)).toBeLessThanOrEqual(before);
    }
  });

  it('段は列をまたいでそろい、カードは重ならない', () => {
    // Columns of 1, 3, 2 and 1 cards.
    const { project } = scenario(['a', 'b', 'c', 'd', 'e', 'f', 'g'], [[0, 1], [0, 2], [0, 3], [1, 4], [2, 5], [4, 6]]);
    const arranged = autoArrangeGraph(project);
    const rowTops = new Set(arranged.nodes.map(node => node.position.y));
    // Three rows (the widest column holds three cards), shared by every column.
    expect(rowTops.size).toBe(3);
    const cards = [...boxes(arranged).values()];
    cards.forEach((a, index) => cards.slice(index + 1).forEach(b => {
      expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).toBe(false);
    }));
  });

  it('整列後、カードを回り込む接続はどのカードの裏も通らない', () => {
    const { project } = scenario(['導入', '拠点', '図書館', '屋敷', '地下', '対決', '結末'],
      [[0, 1], [1, 2], [2, 1], [1, 3], [3, 4], [4, 1], [3, 5], [5, 3], [5, 6], [6, 0]]);
    const arranged = autoArrangeGraph(project);
    const cards = boxes(arranged);
    let routed = 0;
    // Drawn as on the canvas: handles end 16px outside the card, and links between the same two cards get their own track.
    for (const edge of toFlowEdges(arranged, new Set(cards.keys()), new Set(arranged.edgeTypes.map(type => type.id)))) {
      const from = cards.get(edge.source)!; const to = cards.get(edge.target)!;
      const route = edgeRoute(from.right + 16, from.top + 64, to.left - 16, to.top + 64, { ...edge.data, source: from, target: to });
      if (!route.routed) continue;
      routed++;
      for (const card of cards.values()) expect(crosses(route.path, card)).toBe(false);
    }
    expect(routed).toBeGreaterThanOrEqual(3);
  });

  it('同じ2枚の間に多くの戻る接続があると、段の間を広げて線を離す', () => {
    // 開始 leads to two scenes stacked in the next column; the lower one links back to 開始 four times, through the space
    // between the two rows.
    const { project, ids } = scenario(['開始', '上', '下', '結末'], [[0, 1], [0, 2], [1, 3], [2, 3], [2, 0], [2, 0], [2, 0], [2, 0]]);
    const arranged = autoArrangeGraph(project);
    const box = boxes(arranged);
    const [start, , lower] = ids.map(id => box.get(id)!);
    expect(lower.top - start.bottom).toBeGreaterThan(48);
    const heights = [0, 1, 2, 3].map(way => edgeRoute(lower.right + 16, (lower.top + lower.bottom) / 2, start.left - 16, (start.top + start.bottom) / 2, { track: way + 1, tracks: 5, way, ways: 4, source: lower, target: start }).labelY).sort((a, b) => a - b);
    heights.slice(1).forEach((y, index) => expect(y - heights[index]).toBeGreaterThanOrEqual(8));
    for (const y of heights) expect(y > start.bottom && y < lower.top).toBe(true);
    // With a single link back, the rows keep the usual space.
    const one = scenario(['開始', '上', '下', '結末'], [[0, 1], [0, 2], [1, 3], [2, 3], [2, 0]]);
    const usual = boxes(autoArrangeGraph(one.project));
    expect(usual.get(one.ids[2])!.top - usual.get(one.ids[0])!.bottom).toBe(48);
  });
});

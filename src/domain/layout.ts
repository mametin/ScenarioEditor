import { parseSnapshot, type ScenarioNode, type Snapshot } from './schema';
import { resolveReference } from './project';
import { rowSpace, rowSpaceFor } from '../components/graph/edgeRoute';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type ContainerLayout = { positions: Map<string, Point>; width: number; height: number };

function documentText(items: Snapshot['documents'][number]['content'], snapshot: Snapshot): string {
  return items.map(item => {
    if (item.kind === 'text' || item.kind === 'nodeLink') return item.text;
    if (item.kind === 'entity') return resolveReference(item.reference, snapshot).text;
    if (item.style === 'divider') return '';
    return documentText(item.children, snapshot);
  }).join(' ');
}

/**
 * Puts each node in a left-to-right layer, one after the furthest node that leads to it.
 *
 * Links that go back to an earlier scene would make that impossible, so they are found first, by following the links
 * depth first: a link to a node still being followed closes a loop and is left out. A loop such as a hub the players keep
 * coming back to then spreads out left to right like the rest of the scenario instead of piling up in one column, and its
 * links back are drawn around the cards. The search starts from the scenes nothing leads to, where a scenario starts, and
 * then from the rest, each time from the card furthest left as the user has laid them out, so arranging twice gives the
 * same result.
 */
function layersFor(ids: string[], links: Array<[string, string]>, leftOf: ReadonlyMap<string, number>): Map<string, number> {
  const outgoing = new Map(ids.map(id => [id, [] as string[]]));
  const reached = new Set<string>();
  for (const [source, target] of links) if (source !== target) { outgoing.get(source)?.push(target); reached.add(target); }
  const roots = [...ids].sort((a, b) => Number(reached.has(a)) - Number(reached.has(b)) || (leftOf.get(a) ?? 0) - (leftOf.get(b) ?? 0));
  const forward = new Map(ids.map(id => [id, [] as string[]]));
  const state = new Map<string, 'open' | 'done'>();
  // Followed with an explicit stack, so a long chain of scenes cannot overflow the call stack.
  for (const root of roots) {
    if (state.has(root)) continue;
    state.set(root, 'open');
    const stack: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const targets = outgoing.get(top.id)!;
      if (top.next >= targets.length) { state.set(top.id, 'done'); stack.pop(); continue; }
      const target = targets[top.next++];
      const seen = state.get(target);
      if (seen === 'open') continue;
      forward.get(top.id)!.push(target);
      if (!seen) { state.set(target, 'open'); stack.push({ id: target, next: 0 }); }
    }
  }
  const indegree = new Map(ids.map(id => [id, 0]));
  for (const targets of forward.values()) for (const target of targets) indegree.set(target, indegree.get(target)! + 1);
  const rank = new Map(ids.map(id => [id, 0]));
  const ready = ids.filter(id => indegree.get(id) === 0);
  for (let index = 0; index < ready.length; index++) {
    const id = ready[index];
    for (const target of forward.get(id)!) {
      rank.set(target, Math.max(rank.get(target)!, rank.get(id)! + 1));
      indegree.set(target, indegree.get(target)! - 1);
      if (indegree.get(target) === 0) ready.push(target);
    }
  }
  return rank;
}

/**
 * How many pairs of links to the right cross, taking each as a straight line between the rows of its two cards. Links back
 * are left out, since they are drawn around the cards.
 */
export function crossingCount(rowOf: ReadonlyMap<string, number>, links: ReadonlyArray<[string, string]>, rank: ReadonlyMap<string, number>): number {
  const lines = links.filter(([source, target]) => rank.get(source)! < rank.get(target)!)
    .map(([source, target]) => ({ from: rank.get(source)!, to: rank.get(target)!, start: rowOf.get(source)!, end: rowOf.get(target)! }));
  const rowAt = (line: typeof lines[number], column: number) => line.start + (line.end - line.start) * (column - line.from) / (line.to - line.from);
  let count = 0;
  lines.forEach((a, index) => lines.slice(index + 1).forEach(b => {
    const from = Math.max(a.from, b.from); const to = Math.min(a.to, b.to);
    if (from < to && (rowAt(a, from) - rowAt(b, from)) * (rowAt(a, to) - rowAt(b, to)) < 0) count++;
  }));
  return count;
}

/**
 * Reorders the cards within each column so the links between columns cross less: each card moves towards the average row
 * of the cards it is linked with in the columns already ordered, sweeping left to right and back a few times (the usual
 * barycentre method). A card linked to nothing on that side is sorted by the row it is in. The sweeps can make things
 * worse, so the order with the fewest crossings seen, starting with the order the cards were made in, is the one kept.
 */
export function orderToReduceCrossings<Card extends { id: string }>(columns: Card[][], firstRow: readonly number[], links: ReadonlyArray<[string, string]>, rank: ReadonlyMap<string, number>) {
  const linked = new Map<string, string[]>();
  for (const [source, target] of links) {
    linked.set(source, [...(linked.get(source) ?? []), target]);
    linked.set(target, [...(linked.get(target) ?? []), source]);
  }
  const rowOf = new Map<string, number>();
  const place = (column: number) => columns[column].forEach((node, index) => rowOf.set(node.id, firstRow[column] + index));
  columns.forEach((_, column) => place(column));
  let best = columns.map(column => [...column]); let fewest = crossingCount(rowOf, links, rank);
  for (let pass = 0; pass < 4 && fewest > 0; pass++) {
    const rightward = pass % 2 === 0;
    for (let step = 1; step < columns.length; step++) {
      const column = rightward ? step : columns.length - 1 - step;
      const keyed = columns[column].map((node, index) => {
        const rowsLinked = (linked.get(node.id) ?? []).filter(other => rightward ? rank.get(other)! < column : rank.get(other)! > column).map(other => rowOf.get(other)!);
        return { node, key: rowsLinked.length ? rowsLinked.reduce((sum, row) => sum + row, 0) / rowsLinked.length : firstRow[column] + index };
      });
      keyed.sort((a, b) => a.key - b.key);
      columns[column] = keyed.map(item => item.node);
      place(column);
    }
    const count = crossingCount(rowOf, links, rank);
    if (count < fewest) { fewest = count; best = columns.map(column => [...column]); }
  }
  best.forEach((column, index) => { columns[index] = column; });
}

/** The most a single card or group adds to the height of a row in the auto-arrange grid. */
const tallestRow = 256;

/** Arrange siblings into left-to-right relationship layers while keeping group children relative to their parent. */
export function autoArrangeGraph(snapshot: Snapshot): Snapshot {
  const data = structuredClone(snapshot);
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  const children = new Map<string | null, ScenarioNode[]>();
  for (const node of data.nodes) children.set(node.parentGroupId, [...(children.get(node.parentGroupId) ?? []), node]);
  const sizes = new Map<string, Size>();
  const layouts = new Map<string | null, ContainerLayout>();
  const now = new Date().toISOString();

  function ownHeight(node: ScenarioNode) {
    const document = data.documents.find(item => item.id === node.documentId);
    const length = document ? Array.from(documentText(document.content, data).trim()).length : 0;
    const previewLines = Math.min(4, Math.ceil(length / 12));
    return Math.max(128, 100 + previewLines * 26 + (node.tagIds.length ? 28 : 0));
  }

  function immediateChild(nodeId: string, parentId: string | null): string | undefined {
    let node = byId.get(nodeId);
    if (!node) return undefined;
    while (node.parentGroupId !== parentId) {
      if (!node.parentGroupId) return undefined;
      node = byId.get(node.parentGroupId);
      if (!node) return undefined;
    }
    return node.id;
  }

  function measureNode(node: ScenarioNode): Size {
    if (sizes.has(node.id)) return sizes.get(node.id)!;
    const own = ownHeight(node);
    const nested = children.get(node.id) ?? [];
    if (!nested.length) {
      const size = { width: Math.max(260, node.size?.width ?? 0), height: Math.max(own, node.size?.height ?? 0) };
      sizes.set(node.id, size); return size;
    }
    const content = measureContainer(node.id);
    const size = {
      width: Math.max(260, node.size?.width ?? 0, content.width + 32),
      height: Math.max(own, node.size?.height ?? 0, content.height + 24),
    };
    sizes.set(node.id, size); return size;
  }

  function measureContainer(parentId: string | null): ContainerLayout {
    const siblings = children.get(parentId) ?? [];
    const gapX = parentId ? 88 : 120;
    const gapY = parentId ? 28 : 48;
    const startX = parentId ? 40 : 72;
    const startY = parentId ? 68 : 72;
    const itemSizes = new Map(siblings.map(node => [node.id, measureNode(node)]));
    const links = new Map<string, number>();
    const mapped: Array<[string, string]> = [];
    for (const edge of data.edges) {
      const source = immediateChild(edge.sourceId, parentId);
      const target = immediateChild(edge.targetId, parentId);
      if (!source || !target || source === target) continue;
      const key = `${source}:${target}`;
      if (!links.has(key)) mapped.push([source, target]);
      links.set(key, (links.get(key) ?? 0) + 1);
    }

    const positions = new Map<string, Point>();
    if (!mapped.length) {
      const columns = Math.max(1, Math.ceil(Math.sqrt(siblings.length)));
      const widths = Array.from({ length: Math.min(columns, siblings.length) }, () => 0);
      const rows = Math.ceil(siblings.length / columns);
      const heights = Array.from({ length: rows }, () => 0);
      siblings.forEach((node, index) => {
        const column = index % columns; const row = Math.floor(index / columns); const size = itemSizes.get(node.id)!;
        widths[column] = Math.max(widths[column], size.width); heights[row] = Math.max(heights[row], size.height);
      });
      const columnX: number[] = []; let nextX = startX;
      widths.forEach(width => { columnX.push(nextX); nextX += width + gapX; });
      const rowY: number[] = []; let nextY = startY;
      heights.forEach(height => { rowY.push(nextY); nextY += height + gapY; });
      siblings.forEach((node, index) => positions.set(node.id, { x: columnX[index % columns], y: rowY[Math.floor(index / columns)] }));
      const layout = { positions, width: nextX - gapX + 32, height: nextY - gapY + 32 };
      layouts.set(parentId, layout); return layout;
    }

    const rank = layersFor(siblings.map(node => node.id), mapped, new Map(siblings.map(node => [node.id, node.position.x])));
    const maxRank = Math.max(0, ...rank.values());
    const columns = Array.from({ length: maxRank + 1 }, () => [] as ScenarioNode[]);
    siblings.forEach(node => columns[rank.get(node.id) ?? 0].push(node));
    const columnWidths = columns.map(column => Math.max(0, ...column.map(node => itemSizes.get(node.id)!.width)));
    // Cards sit on a grid: rows line up across the columns, and a shorter column is centred by whole rows (a column one
    // row short lines up with the top). The space between rows and columns then stays clear, which is where connections
    // routed around the cards run. A tall group does not stretch its row in every column; it pushes the cards below it in
    // its own column down instead.
    const rows = Math.max(0, ...columns.map(column => column.length));
    const firstRow = columns.map(column => Math.floor((rows - column.length) / 2));
    orderToReduceCrossings(columns, firstRow, mapped, rank);
    const rowHeights = Array.from({ length: rows }, () => 0);
    columns.forEach((column, columnIndex) => column.forEach((node, index) => {
      const row = firstRow[columnIndex] + index;
      rowHeights[row] = Math.max(rowHeights[row], Math.min(itemSizes.get(node.id)!.height, tallestRow));
    }));
    // Links between a card and one in the next row that is not to its right are drawn through the space between the two
    // rows, side by side. Where more of them run between two cards than the usual space holds, that space grows to fit.
    const rowOf = new Map<string, number>(); const columnOf = new Map<string, number>();
    columns.forEach((column, columnIndex) => column.forEach((node, index) => { rowOf.set(node.id, firstRow[columnIndex] + index); columnOf.set(node.id, columnIndex); }));
    const spaceAfter = rowHeights.map((): number => gapY);
    const pairs = new Set(mapped.map(([a, b]) => rowOf.get(a)! < rowOf.get(b)! ? `${a}:${b}` : `${b}:${a}`));
    for (const pair of pairs) {
      const [upper, lower] = pair.split(':');
      if (rowOf.get(lower) !== rowOf.get(upper)! + 1) continue;
      const up = links.get(`${lower}:${upper}`) ?? 0; const down = links.get(`${upper}:${lower}`) ?? 0;
      // A link to a card further right is a curve, not drawn through the space between the rows.
      const upRouted = up > 0 && columnOf.get(upper)! <= columnOf.get(lower)!;
      const downRouted = down > 0 && columnOf.get(lower)! <= columnOf.get(upper)!;
      if (!upRouted && !downRouted) continue;
      const space = rowSpaceFor(upRouted ? up : 0, downRouted ? down : 0);
      if (space > rowSpace) spaceAfter[rowOf.get(upper)!] = Math.max(spaceAfter[rowOf.get(upper)!], space);
    }
    const rowY: number[] = []; let nextY = startY;
    rowHeights.forEach((height, row) => { rowY.push(nextY); nextY += height + spaceAfter[row]; });
    let x = startX; let bottom = nextY - gapY;
    columns.forEach((column, columnIndex) => {
      let below = -Infinity;
      column.forEach((node, index) => {
        const y = Math.max(rowY[firstRow[columnIndex] + index], below + gapY);
        positions.set(node.id, { x, y });
        below = y + itemSizes.get(node.id)!.height;
      });
      bottom = Math.max(bottom, below);
      x += columnWidths[columnIndex] + gapX;
    });
    const layout = { positions, width: x - gapX + 32, height: bottom + 32 };
    layouts.set(parentId, layout); return layout;
  }

  measureContainer(null);
  function applyPositions(parentId: string | null, parentPosition: Point = { x: 0, y: 0 }) {
    const layout = layouts.get(parentId);
    if (!layout) return;
    for (const node of children.get(parentId) ?? []) {
      const offset = layout.positions.get(node.id)!;
      const position = { x: parentPosition.x + offset.x, y: parentPosition.y + offset.y };
      if (node.position.x !== position.x || node.position.y !== position.y) { node.position = position; node.updatedAt = now; }
      applyPositions(node.id, node.position);
    }
  }
  applyPositions(null);
  data.project.updatedAt = now;
  return parseSnapshot(data);
}

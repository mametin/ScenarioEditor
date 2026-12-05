import { MarkerType, type Node, type Edge } from '@xyflow/react';
import { type Content, type ScenarioEdge, type Snapshot } from '../../domain/schema';
import { resolveReference } from '../../domain/project';

export type ResizeNodeEnd = (id: string, params: { x: number; y: number; width: number; height: number }) => void;
export type ResizeNodeStart = (id: string) => void;
export type PreviewPart = { kind: 'text'; text: string } | { kind: 'break' } | { kind: 'entity'; entityId: string; text: string };
export type CardNode = Node<{ title: string; preview: string; previewParts: PreviewPart[]; typeName: string; color: string; tags: string[]; children: number; match: boolean; minWidth: number; minHeight: number; resizable: boolean; onResizeStart?: ResizeNodeStart; onResizeEnd?: ResizeNodeEnd }, 'scenario'>;
/**
 * `lane` bends a curve away from the others between the same two cards; it flips with the direction of the connection, so a
 * curve there and one back bow apart. `track` is the connection's place among the `tracks` connections between the two
 * cards whatever its direction, for lines routed around the cards, which use the same space both ways. `way` is its place
 * among the `ways` of those that run the same way, for the stretch between two rows, where each direction has its own lane.
 */
export type ScenarioFlowEdge = Edge<{ lane: number; track: number; tracks: number; way: number; ways: number }, 'scenario'>;
function plainText(content: Content[], snapshot: Snapshot): string {
  return content.map(item => {
    if (item.kind === 'text') return item.text;
    if (item.kind === 'entity') return resolveReference(item.reference, snapshot).text;
    if (item.kind === 'nodeLink') return item.text;
    if (item.style === 'divider') return '────────';
    if (item.style === 'bulletList' || item.style === 'orderedList') return item.children.map((child, index) => `${item.style === 'bulletList' ? '•' : `${index + 1}.`} ${plainText([child], snapshot)}`).join('\n');
    const children = item.children.map(child => plainText([child], snapshot));
    return children.join(item.children.some(child => child.kind === 'block') ? '\n' : '');
  }).join('');
}
function previewText(content: Content[], snapshot: Snapshot): string {
  return content.map(item => plainText([item], snapshot)).filter(Boolean).join('\n').replace(/\r\n?/g, '\n').trim();
}
function previewParts(content: Content[], snapshot: Snapshot): PreviewPart[] {
  const parts: PreviewPart[] = [];
  const addText = (text: string) => { if (!text) return; const previous = parts.at(-1); if (previous?.kind === 'text') previous.text += text; else parts.push({ kind: 'text', text }); };
  const addBreak = () => { if (parts.length && parts.at(-1)?.kind !== 'break') parts.push({ kind: 'break' }); };
  const visitInline = (items: Content[]) => items.forEach(item => {
    if (item.kind === 'text') addText(item.text);
    else if (item.kind === 'entity') { const display = resolveReference(item.reference, snapshot); parts.push({ kind: 'entity', entityId: item.reference.entityId, text: display.text }); }
    else if (item.kind === 'nodeLink') addText(item.text);
    else if (item.style === 'divider') addText('────────');
    else visitInline(item.children);
  });
  const visitListItem = (items: Content[]) => {
    let hasBlock = false;
    for (const item of items) {
      if (item.kind !== 'block') { visitInline([item]); continue; }
      if (item.style === 'bulletList' || item.style === 'orderedList') {
        if (hasBlock) addBreak();
        visitList(item);
      } else {
        if (hasBlock) addBreak();
        visitInline(item.children);
      }
      hasBlock = true;
    }
  };
  const visitList = (list: Extract<Content, { kind: 'block' }>) => {
    list.children.forEach((child, index) => {
      if (index) addBreak();
      addText(list.style === 'bulletList' ? '• ' : `${index + 1}. `);
      visitListItem(child.kind === 'block' && child.style === 'listItem' ? child.children : [child]);
    });
  };
  const visit = (items: Content[]) => items.forEach(item => {
    if (item.kind !== 'block') { visitInline([item]); return; }
    if (item.style === 'bulletList' || item.style === 'orderedList') { addBreak(); visitList(item); }
    else if (item.style === 'listItem') { addBreak(); visitListItem(item.children); }
    else { addBreak(); visitInline(item.children); }
  });
  visit(content);
  return parts;
}
export function toFlowNodes(data: Snapshot, matches: Set<string>, selected: Set<string>, groupColors: Record<string, string> = {}, onResizeStart?: ResizeNodeStart, onResizeEnd?: ResizeNodeEnd, resizable = true): CardNode[] {
  const byId = new Map(data.nodes.map(n => [n.id, n]));
  const included = new Set(matches);
  for (const id of matches) { let parent = byId.get(id)?.parentGroupId; while (parent) { included.add(parent); parent = byId.get(parent)?.parentGroupId; } }
  const depth = (id: string): number => { const parent = byId.get(id)?.parentGroupId; return parent ? depth(parent) + 1 : 0; };
  const sizes = new Map<string, { width: number; height: number }>();
  const minimums = new Map<string, { width: number; height: number }>();
  for (const n of [...data.nodes].sort((a,b) => depth(b.id) - depth(a.id))) {
    const children = data.nodes.filter(c => c.parentGroupId === n.id);
    const doc = data.documents.find(d => d.id === n.documentId);
    const preview = doc ? previewText(doc.content, data) : '';
    const previewLines = Math.min(4, Math.ceil(Array.from(preview).length / 12));
    const ownHeight = Math.max(128, 100 + previewLines * 26 + (n.tagIds.length ? 28 : 0));
    const minimum = { width: children.length ? Math.max(260, ...children.map(c => c.position.x - n.position.x + (sizes.get(c.id)?.width ?? 260) + 32)) : 160, height: children.length ? Math.max(ownHeight, ...children.map(c => c.position.y - n.position.y + (sizes.get(c.id)?.height ?? 100) + 32)) : ownHeight };
    minimums.set(n.id, minimum);
    sizes.set(n.id, { width: Math.max(minimum.width, n.size?.width ?? 260), height: Math.max(minimum.height, n.size?.height ?? ownHeight) });
  }
  return [...data.nodes].sort((a,b) => depth(a.id) - depth(b.id)).map(n => {
    const parent = n.parentGroupId ? byId.get(n.parentGroupId) : undefined;
    const type = data.nodeTypes.find(t => t.id === n.typeId)!;
    const children = data.nodes.filter(c => c.parentGroupId === n.id).length;
    const doc = data.documents.find(d => d.id === n.documentId);
    return { id: n.id, type: 'scenario', position: parent ? { x: n.position.x - parent.position.x, y: n.position.y - parent.position.y } : { ...n.position }, parentId: parent?.id, selected: selected.has(n.id), hidden: !included.has(n.id), style: sizes.get(n.id), data: { title: n.title, preview: doc ? previewText(doc.content, data) : '', previewParts: doc ? previewParts(doc.content, data) : [], typeName: type.name, color: children > 0 ? groupColors[n.id] ?? type.color : type.color, tags: n.tagIds.map(id => data.tags.find(t => t.id === id)?.name ?? ''), children, match: matches.has(n.id), minWidth: minimums.get(n.id)!.width, minHeight: minimums.get(n.id)!.height, resizable, onResizeStart, onResizeEnd } };
  });
}
/**
 * Carries the measured size of existing nodes over to freshly built nodes. React Flow hides a node and drops its
 * handle positions until it has been measured, so rebuilding nodes without this makes cards and edges flicker
 * (and swallows clicks) for a frame after every selection or data change. The previous measurement is kept even
 * when the card's explicit size changed (resize, undo, auto-arrange): React Flow re-measures a node, including its
 * handle positions, only when the rendered size differs from `measured`, so overwriting it with the new size would
 * leave edges attached to the old handle positions.
 */
export function keepMeasurements(next: CardNode[], previous: readonly CardNode[]): CardNode[] {
  const measured = new Map(previous.map(item => [item.id, item.measured]));
  return next.map(item => {
    const size = measured.get(item.id);
    return size?.width && size.height ? { ...item, measured: { width: size.width, height: size.height } } : item;
  });
}
/**
 * `selectedId` is the selected connection, drawn thickest. Connections to and from the `selectedNodes` are drawn a little
 * thicker too, so the ones that belong to the selected card stand out where several lines run close together. Both are
 * listed last, so they are drawn over the others, and keep arrowheads of the usual size (an arrowhead grows with its line).
 */
export function toFlowEdges(data: Snapshot, matches: Set<string>, kinds: Set<string>, selectedId?: string, selectedNodes: ReadonlySet<string> = new Set()): ScenarioFlowEdge[] {
  const pairs = new Map<string, string[]>(); const ways = new Map<string, string[]>();
  const add = (groups: Map<string, string[]>, key: string, id: string) => groups.set(key, [...(groups.get(key) ?? []), id]);
  for (const edge of data.edges) { add(pairs, [edge.sourceId, edge.targetId].sort().join(':'), edge.id); add(ways, `${edge.sourceId}:${edge.targetId}`, edge.id); }
  const emphasis = (edge: ScenarioEdge) => edge.id === selectedId ? 2 : selectedNodes.has(edge.sourceId) || selectedNodes.has(edge.targetId) ? 1 : 0;
  return [...data.edges].sort((a, b) => emphasis(a) - emphasis(b)).map(e => {
    const pair = pairs.get([e.sourceId, e.targetId].sort().join(':'))!;
    const track = pair.indexOf(e.id); const way = ways.get(`${e.sourceId}:${e.targetId}`)!;
    const offset = e.sourceId === e.targetId ? track * 40 : (track - (pair.length - 1) / 2) * 56 * (e.sourceId > e.targetId ? -1 : 1);
    const type = data.edgeTypes.find(item => item.id === e.kind);
    const color = type?.color ?? 'var(--accent)';
    const typeName = type?.name ?? e.kind;
    const strokeWidth = [1.8, 2.6, 3][emphasis(e)]; const arrow = 12.5 * 1.8 / strokeWidth;
    return { id: e.id, source: e.sourceId, target: e.targetId, type: 'scenario', label: e.label, selected: e.id === selectedId, hidden: !matches.has(e.sourceId) || !matches.has(e.targetId) || !kinds.has(e.kind), markerEnd: { type: MarkerType.ArrowClosed, color, width: arrow, height: arrow }, style: { stroke: color, strokeWidth, strokeDasharray: e.kind === 'reference' ? '4 5' : e.kind === 'dependency' ? '10 4' : undefined }, data: { lane: offset, track, tracks: pair.length, way: way.indexOf(e.id), ways: way.length }, ariaLabel: `${e.label || '接続'} (${typeName})` };
  });
}

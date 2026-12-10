'use client';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ReactFlow, Background, Controls, MiniMap, Handle, Position, BaseEdge, NodeResizeControl, applyNodeChanges, useInternalNode, type NodeProps, type EdgeProps, type NodeChange, type NodeSelectionChange, type EdgeSelectionChange, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './graph.css';
import { type ScenarioEdge, type Snapshot } from '../../domain/schema';
import { graphSession } from './session';
import { addNodesToGroup, changeGraph, changeNodesTag, connect, createNode, deleteNodes, duplicateNode, filterNodes, groupNodes, moveNodes, moveNodesToParent, reorderNode, resizeNode, ungroup, updateNode } from '../../domain/graph';
import { autoArrangeGraph } from '../../domain/layout';
import { findOpenPosition, type PlacementRect } from '../../domain/placement';
import { createOrganizerFolder, deleteOrganizerFolder, moveNodesToOrganizerFolder, renameOrganizerFolder } from '../../domain/organization';
import { keepMeasurements, toFlowEdges, toFlowNodes, type CardNode, type ResizeNodeEnd, type ResizeNodeStart, type ScenarioFlowEdge } from './adapter';
import { edgeRoute, type CardBox } from './edgeRoute';
import ColorPicker from '../ColorPicker';
import { useScreenCommands, type PaletteCommand } from '../workbench/commands';
import ContextMenu, { type ContextMenuItem } from '../workbench/ContextMenu';
import RichTextEditor from '../editor/RichTextEditor';
import FloatingPanel, { type PanelPosition } from './FloatingPanel';
import { showEntityHover, hideEntityHover } from '../entities/entity-hover';
import ScenarioExplorer, { useExplorerPreferences } from '../explorer/ScenarioExplorer';

function NodeCard({ id, data, selected }: NodeProps<CardNode>) {
  return <div className={`node-card ${data.children ? 'group-card' : ''} ${selected ? 'chosen' : ''} ${data.match ? '' : 'context-node'}`} style={{ '--node-color': data.color } as CSSProperties}>
    {selected && data.resizable && resizeHandles.map(({ position, direction }) => <NodeResizeControl key={position} position={position} resizeDirection={direction} minWidth={data.minWidth} minHeight={data.minHeight} maxWidth={1800} maxHeight={1800} color="var(--accent)" autoScale={false} style={{ width: 8, height: 8, minWidth: 8, minHeight: 8, boxSizing: 'border-box', border: '1px solid var(--paper)', borderRadius: 2 }} onResizeStart={() => data.onResizeStart?.(id)} onResizeEnd={(_, params) => data.onResizeEnd?.(id, params)}/>)}
    <Handle type="target" position={Position.Left} aria-label="接続先" />
    <div className="node-content">
      <div className="node-heading"><small>{data.typeName}</small><strong>{data.title || '無題'}</strong></div>
      {data.preview && <p className="node-preview">{data.previewParts.map((part, index) => part.kind === 'break' ? <br key={index}/> : part.kind === 'entity' ? <button key={index} type="button" className="entity-preview-reference nodrag" aria-label={`${part.text}の設定資料詳細`} aria-haspopup="dialog" onPointerEnter={event => showEntityHover(part.entityId, event.currentTarget)} onPointerLeave={() => hideEntityHover(part.entityId)} onFocus={event => showEntityHover(part.entityId, event.currentTarget)} onBlur={() => hideEntityHover(part.entityId)} onClick={event => { event.stopPropagation(); showEntityHover(part.entityId, event.currentTarget, true); }}>{part.text}</button> : <span key={index}>{part.text}</span>)}</p>}
      {data.tags.length > 0 && <div className="node-tags">{data.tags.join(' · ')}</div>}
    </div>
    <Handle type="source" position={Position.Right} aria-label="接続元" />
  </div>;
}
/** Where a card sits on the canvas, for routing connections around it. */
function cardBox(node: ReturnType<typeof useInternalNode>): CardBox | undefined {
  if (!node) return undefined;
  const { x, y } = node.internals.positionAbsolute;
  const width = node.measured.width ?? (Number(node.style?.width) || 260); const height = node.measured.height ?? (Number(node.style?.height) || 128);
  return { left: x, right: x + width, top: y, bottom: y + height };
}
function FlowEdge({ id, source, target, sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, markerEnd, style, label, data }: EdgeProps<ScenarioFlowEdge>) {
  const lane = data?.lane ?? 0;
  const loop = source === target;
  const sourceNode = useInternalNode(source); const targetNode = useInternalNode(target);
  const height = 120 + Math.abs(lane);
  const route = loop
    ? { path: `M ${sx} ${sy} C ${sx + 90} ${sy - height}, ${tx - 90} ${ty - height}, ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: sy - height * .75 - 20, routed: false }
    : edgeRoute(sx, sy, tx, ty, { lane, track: data?.track, tracks: data?.tracks, way: data?.way, ways: data?.ways, source: cardBox(sourceNode), target: cardBox(targetNode) });
  return <BaseEdge id={id} path={route.path} markerEnd={markerEnd} style={style} label={label} labelX={route.labelX} labelY={route.labelY} labelShowBg={route.routed}
    labelBgStyle={{ fill: 'var(--paper)', fillOpacity: .92 }} labelBgPadding={[5, 2]} labelBgBorderRadius={3} labelStyle={{ fill: 'var(--ink)', fontSize: 14 }} interactionWidth={24} />;
}
const nodeTypes = { scenario: NodeCard }; const edgeTypes = { scenario: FlowEdge };
const resizeHandles = [
  { position: 'top-left', direction: undefined }, { position: 'top', direction: 'vertical' }, { position: 'top-right', direction: undefined },
  { position: 'right', direction: 'horizontal' }, { position: 'bottom-right', direction: undefined }, { position: 'bottom', direction: 'vertical' },
  { position: 'bottom-left', direction: undefined }, { position: 'left', direction: 'horizontal' },
] as const;

// React Flow passes these to every node and edge, which re-render when one changes identity: keep them constant.
const panButtons = [0, 1, 2]; const multiSelectionKeys = ['Control', 'Meta']; const zoomKeys = ['Meta'];
const initialFit = { padding: 0.2, maxZoom: 1 }; const controlsFit = { padding: 0.2, maxZoom: 1, duration: 300 };
const miniMapColor = (node: CardNode) => node.data.color as string;
/**
 * Returns `stable(key, handler)`, which gives the same function for a key on every render, always calling the latest handler.
 * React Flow memoizes each node and edge on its props, and handlers created inline on every render (for example during a
 * node drag, which renders on each frame) made all 150 cards and their connections re-render with them.
 */
function useStableHandlers() {
  const handlers = useRef(new Map<string, (...args: never[]) => unknown>());
  const wrappers = useRef(new Map<string, (...args: never[]) => unknown>());
  return useCallback(<T extends (...args: never[]) => unknown>(key: string, handler: T): T => {
    handlers.current.set(key, handler);
    let wrapper = wrappers.current.get(key);
    if (!wrapper) { wrapper = (...args: never[]) => handlers.current.get(key)!(...args); wrappers.current.set(key, wrapper); }
    return wrapper as T;
  }, []);
}
/**
 * Skips re-rendering its children while a node drag is in progress. A drag updates the node positions on every frame,
 * and redrawing the node list and inspector (hundreds of rows and options) each time made dragging slow on large graphs.
 * Nothing can be clicked in them during the drag, and the first render after the drop brings them up to date.
 */
const FreezeWhileDragging = memo(function FreezeWhileDragging({ children }: { frozen: boolean; children: ReactNode }) { return <>{children}</>; }, (previous, next) => previous.frozen && next.frozen);

function ResizeHandle({ side, width, onResize }: { side: 'left' | 'right'; width: number; onResize: (width: number) => void }) {
  return <div className="pane-resizer" role="separator" aria-label={side === 'left' ? '一覧の幅' : '詳細の幅'} aria-orientation="vertical" aria-valuenow={width} aria-valuemin={200} aria-valuemax={440} tabIndex={0}
    onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); onResize(Math.min(440, Math.max(200, width + (e.key === 'ArrowRight' ? 20 : -20) * (side === 'left' ? 1 : -1)))); } }}
    onPointerDown={e => { const element = e.currentTarget; element.setPointerCapture(e.pointerId); const start = e.clientX; const initial = width; const move = (event: PointerEvent) => onResize(Math.min(440, Math.max(200, initial + (event.clientX - start) * (side === 'left' ? 1 : -1)))); const stop = () => { element.removeEventListener('pointermove', move); element.removeEventListener('pointerup', stop); element.removeEventListener('pointercancel', stop); }; element.addEventListener('pointermove', move); element.addEventListener('pointerup', stop); element.addEventListener('pointercancel', stop); }} />;
}

export default function GraphEditor({ snapshot, onChange, onWriteNode, onOpenEntity, onOpenOutline, initialSelectedNodeId, sessionKey, disabled = false }: { snapshot: Snapshot; sessionKey?: string; onChange: (snapshot: Snapshot) => void; disabled?: boolean; onWriteNode?: (id: string) => void; onOpenEntity?: (id: string) => void; onOpenOutline?: (itemId?: string, nodeId?: string) => void; initialSelectedNodeId?: string }) {
  const latest = useRef(snapshot); latest.current = snapshot;
  const stable = useStableHandlers();
  const [session] = useState(() => graphSession(sessionKey ?? snapshot.project.id));
  const history = useRef(session.history);
  const { preferences: explorerPreferences, setPreferences: setExplorerPreferences } = useExplorerPreferences(snapshot.project.id, snapshot);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(explorerPreferences.selectedNodeIds.length ? explorerPreferences.selectedNodeIds : [initialSelectedNodeId ?? explorerPreferences.selectedNodeId ?? snapshot.nodes[0]?.id].filter((id): id is string => !!id)));
  const selectedRef = useRef(selected); selectedRef.current = selected;
  const [spacePanning, setSpacePanning] = useState(false);
  const [locked, setLocked] = useState(false);
  const [editorPanelOpen, setEditorPanelOpen] = useState(false);
  const [editorPanelPosition, setEditorPanelPosition] = useState<PanelPosition>({ x: 650, y: 210 });
  const [edgeId, setEdgeId] = useState<string>();
  const [kinds, setKinds] = useState(new Set<string>(snapshot.edgeTypes.map(type => type.id)));
  const [kind, setKind] = useState<ScenarioEdge['kind']>(snapshot.edgeTypes[0]?.id ?? 'progression');
  const [connecting, setConnecting] = useState(false); const [sourceId, setSourceId] = useState<string>();
  const [error, setError] = useState(''); const [newTag, setNewTag] = useState('');
  const [left, setLeft] = useState(true); const [right, setRight] = useState(true); const [rightWidth, setRightWidth] = useState(288);
  const [mobileTab, setMobileTab] = useState('graph');
  /** The open right-click menu: where it opened and what it is for (a card, a connection, or the empty canvas). */
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'node' | 'edge' | 'pane'; id?: string } | null>(null);
  const menuReturnFocus = useRef<HTMLElement | null>(null);
  /** Where the right button went down, to tell a right-click (menu) from a right-drag (pan). */
  const rightPress = useRef<{ x: number; y: number; target: Element } | null>(null);
  /** A node added while the canvas was hidden (the small-screen list or details tab), to bring into view once the canvas shows again. */
  const pendingReveal = useRef<string | undefined>(undefined);
  const [groupColors, setGroupColors] = useState<Record<string, string>>({});
  const groupColorKey = `scenario-editor-group-colors:${snapshot.project.id}`;
  const panelPositionKey = `scenario-editor-floating-panels:${snapshot.project.id}`;
  const flow = useRef<ReactFlowInstance<CardNode, ScenarioFlowEdge> | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  // Whether focus last moved by pointer (click) rather than by Tab. Chromium reports :focus-visible during any keydown, so it cannot tell these apart.
  const focusByPointer = useRef(true);
  const keyboardRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const initialFocusApplied = useRef<string | undefined>(session.focusedNodeId);
  const dragging = useRef(false);
  const matches = useMemo(() => filterNodes(snapshot, explorerPreferences.query, explorerPreferences.typeId, explorerPreferences.tagIds, explorerPreferences.tagMode), [snapshot, explorerPreferences.query, explorerPreferences.typeId, explorerPreferences.tagIds, explorerPreferences.tagMode]);
  const [nodes, setNodes] = useState<CardNode[]>(() => toFlowNodes(snapshot, matches, selected, {}, undefined, undefined, !disabled && !connecting));
  const nodesRef = useRef(nodes); nodesRef.current = nodes;
  const resizing = useRef(false);
  const resizeStart = useRef<ResizeNodeStart>(() => {});
  const resizeEnd = useRef<ResizeNodeEnd>(() => {});
  const edges = useMemo(() => toFlowEdges(snapshot, matches, kinds, edgeId, selected), [snapshot, matches, kinds, edgeId, selected]);
  useEffect(() => {
    if (!initialSelectedNodeId || initialFocusApplied.current === initialSelectedNodeId || !snapshot.nodes.some(item => item.id === initialSelectedNodeId)) return;
    initialFocusApplied.current = initialSelectedNodeId; session.focusedNodeId = initialSelectedNodeId;
    setEdgeId(undefined); setSelected(new Set([initialSelectedNodeId]));
    setExplorerPreferences(current => ({ ...current, selectedNodeId: initialSelectedNodeId, selectedNodeIds: [] }));
    const frame = window.requestAnimationFrame(() => flow.current?.fitView({ nodes: [{ id: initialSelectedNodeId }], duration: 450, padding: 0.38, maxZoom: 1 }));
    return () => window.cancelAnimationFrame(frame);
  }, [initialSelectedNodeId, snapshot, setExplorerPreferences]);
  useEffect(() => {
    if (!explorerPreferences.selectedNodeId && snapshot.nodes[0]) setExplorerPreferences(current => ({ ...current, selectedNodeId: snapshot.nodes[0].id }));
  }, [explorerPreferences.selectedNodeId, snapshot.nodes, setExplorerPreferences]);
  useEffect(() => {
    // Graph shortcuts listen on the window so they also work after clicking the empty canvas, which does not take focus.
    const keydown = (event: KeyboardEvent) => keyboardRef.current(event);
    const keyup = (event: KeyboardEvent) => { if (event.code === 'Space') setSpacePanning(false); };
    const reset = () => setSpacePanning(false);
    // Remember where the pointer is so Space can check what is under it (the canvas may be covered by a panel or hidden).
    const pointer = (event: PointerEvent) => { lastPointer.current = { x: event.clientX, y: event.clientY }; };
    const pointerDown = (event: PointerEvent) => { pointer(event); focusByPointer.current = true; };
    const tabKey = (event: KeyboardEvent) => { if (event.key === 'Tab') focusByPointer.current = false; };
    window.addEventListener('keydown', tabKey, true);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', reset);
    window.addEventListener('pointermove', pointer, { passive: true });
    window.addEventListener('pointerdown', pointerDown, { capture: true, passive: true });
    return () => {
      window.removeEventListener('keydown', tabKey, true); window.removeEventListener('keydown', keydown); window.removeEventListener('keyup', keyup); window.removeEventListener('blur', reset);
      window.removeEventListener('pointermove', pointer); window.removeEventListener('pointerdown', pointerDown, true);
    };
  }, []);
  useEffect(() => {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(groupColorKey) ?? '{}');
      const valid = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter(([, color]) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) : {};
      setGroupColors(valid);
    } catch { setGroupColors({}); }
  }, [groupColorKey]);
  useEffect(() => {
    try {
      const fallback = window.innerWidth <= 700 ? { x: 12, y: 210 } : { x: 650, y: 210 };
      setEditorPanelPosition(fallback);
      const value: unknown = JSON.parse(localStorage.getItem(panelPositionKey) ?? 'null');
      const point = value && typeof value === 'object' ? (value as Record<string, Record<string, unknown> | undefined>).editor : undefined;
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) setEditorPanelPosition({ x: Number(point.x), y: Number(point.y) });
    } catch { /* Keep the default panel position when local preferences are unavailable. */ }
  }, [panelPositionKey]);
  // revealNode reads the flow instance and the canvas when it runs, so only the tab change matters here.
  useEffect(() => {
    if (mobileTab !== 'graph' || !pendingReveal.current) return;
    // Wait a frame so the canvas has its size again before the view is measured.
    const frame = window.requestAnimationFrame(() => { const id = pendingReveal.current; pendingReveal.current = undefined; if (id) revealNode(id); });
    return () => window.cancelAnimationFrame(frame);
  }, [mobileTab]);
  const handleResizeStart = useCallback<ResizeNodeStart>(id => resizeStart.current(id), []);
  const handleResizeEnd = useCallback<ResizeNodeEnd>((id, params) => resizeEnd.current(id, params), []);
  useEffect(() => { if (!dragging.current) setNodes(current => keepMeasurements(toFlowNodes(snapshot, matches, selected, groupColors, handleResizeStart, handleResizeEnd, !disabled && !connecting), current)); }, [snapshot, matches, selected, groupColors, handleResizeStart, handleResizeEnd, disabled, connecting]);
  const node = snapshot.nodes.find(n => selected.has(n.id));
  const edge = snapshot.edges.find(e => e.id === edgeId);
  const selectedGroups = snapshot.nodes.filter(item => selected.has(item.id) && snapshot.nodes.some(child => child.parentGroupId === item.id));
  const addTargetGroupId = selectedGroups.length === 1 ? selectedGroups[0].id : undefined;
  const canAddToGroup = !!addTargetGroupId && [...selected].some(id => id !== addTargetGroupId && snapshot.nodes.some(item => item.id === id && item.parentGroupId !== addTargetGroupId));

  function setGroupColor(id: string, color?: string) {
    setGroupColors(current => {
      const next = { ...current };
      if (color) next[id] = color;
      else delete next[id];
      try { localStorage.setItem(groupColorKey, JSON.stringify(next)); } catch { setError('グループ色をこのブラウザに保存できませんでした。'); }
      return next;
    });
  }
  function moveEditorPanel(position: PanelPosition) {
    setEditorPanelPosition(position);
    try { localStorage.setItem(panelPositionKey, JSON.stringify({ editor: position })); } catch { /* Panel positions are a convenience; editing remains available. */ }
  }

  function commit(change: (draft: Snapshot) => void) {
    if (disabled) return;
    try { const before = latest.current; const next = changeGraph(before, change); history.current.record(before); latest.current = next; onChange(next); setError(''); } catch (e) { setError(e instanceof Error ? e.message : '変更できませんでした'); }
  }
  resizeEnd.current = (id, params) => {
    resizing.current = false;
    const target = latest.current.nodes.find(item => item.id === id);
    if (!target) return;
    const parent = target.parentGroupId ? latest.current.nodes.find(item => item.id === target.parentGroupId) : undefined;
    const position = { x: params.x + (parent?.position.x ?? 0), y: params.y + (parent?.position.y ?? 0) };
    commit(draft => resizeNode(draft, id, position, { width: params.width, height: params.height }));
  };
  resizeStart.current = () => { resizing.current = true; };
  function travel(direction: 'undo' | 'redo') {
    if (disabled) return;
    const next = history.current[direction](latest.current);
    if (next) { next.project.updatedAt = new Date().toISOString(); latest.current = next; onChange(next); setSelected(new Set()); setEdgeId(undefined); setSourceId(undefined); setError(''); }
  }
  function selectNode(id: string) {
    setSelected(new Set([id])); setEdgeId(undefined);
    setExplorerPreferences(current => ({ ...current, selectedNodeId: id, selectedNodeIds: [] }));
    if (connecting) {
      if (!sourceId) setSourceId(id);
      else { commit(d => { connect(d, sourceId, id, kind); }); setSourceId(undefined); setConnecting(false); }
    }
  }
  function occupiedRects(): PlacementRect[] {
    const rendered = new Map(nodesRef.current.map(item => [item.id, item]));
    return latest.current.nodes.map(item => {
      const flowNode = rendered.get(item.id);
      return { x: item.position.x, y: item.position.y, width: flowNode?.measured?.width || Number(flowNode?.style?.width) || 260, height: flowNode?.measured?.height || Number(flowNode?.style?.height) || 128 };
    });
  }
  /** True when the element under the pointer belongs to the canvas (not a panel over it, and not a hidden canvas). */
  function pointerIsOverCanvas() {
    const point = lastPointer.current; const canvas = canvasRef.current;
    if (!point || !canvas) return false;
    const hit = document.elementFromPoint(point.x, point.y);
    return !!hit && canvas.contains(hit);
  }
  /** Adds a node centred on a screen point (the visible canvas centre by default) without covering existing nodes. */
  function addNode(screenPoint?: { x: number; y: number }) {
    const rect = canvasRef.current?.getBoundingClientRect();
    // The canvas is hidden (zero-sized) on the small-screen list and details tabs, so fall back to the window centre there.
    const shown = rect && rect.width && rect.height ? rect : undefined;
    const target = screenPoint ?? (shown ? { x: shown.left + shown.width / 2, y: shown.top + shown.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const center = target && flow.current ? flow.current.screenToFlowPosition(target) : { x: 210, y: 144 };
    // A free spot the user can already see beats a nearer one off screen, so the canvas does not have to scroll to it.
    let within: PlacementRect | undefined;
    if (shown && flow.current && !screenPoint) {
      const margin = 24;
      const topLeft = flow.current.screenToFlowPosition({ x: shown.left + margin, y: shown.top + margin });
      const bottomRight = flow.current.screenToFlowPosition({ x: shown.right - margin, y: shown.bottom - margin });
      within = { ...topLeft, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
    }
    const point = findOpenPosition(center, { width: 260, height: 128 }, screenPoint ? [] : occupiedRects(), { within });
    let id = '';
    commit(d => { id = createNode(d, point, `ノード ${d.nodes.length + 1}`, explorerPreferences.typeId || d.nodeTypes[0].id); });
    if (!id) return;
    setSelected(new Set([id])); setExplorerPreferences(current => ({ ...current, selectedNodeId: id, query: '', tagIds: [] })); setEdgeId(undefined);
    // When the view has no room left, the new card lands just outside it: scroll only that far, so the cards already in view stay there.
    if (shown && !screenPoint) revealArea({ ...point, width: 260, height: 128 }, 'nearest');
    else if (!shown) pendingReveal.current = id;
  }
  /**
   * Scrolls the canvas so a flow-space rectangle is fully visible, keeping the current zoom: to the middle for a jump to a node
   * elsewhere (`center`), or only as far as needed (`nearest`). Does nothing while the canvas is hidden or the area is in view.
   */
  function revealArea({ x, y, width, height }: PlacementRect, mode: 'center' | 'nearest' = 'center') {
    const instance = flow.current; const rect = canvasRef.current?.getBoundingClientRect();
    if (!instance || !rect?.width || !rect.height) return;
    const topLeft = instance.flowToScreenPosition({ x, y });
    const bottomRight = instance.flowToScreenPosition({ x: x + width, y: y + height });
    if (topLeft.x >= rect.left && topLeft.y >= rect.top && bottomRight.x <= rect.right && bottomRight.y <= rect.bottom) return;
    if (mode === 'center') { void instance.setCenter(x + width / 2, y + height / 2, { zoom: instance.getZoom(), duration: 300 }); return; }
    const margin = 24;
    // Screen distance to move along one axis: none when that side is in view, else enough to leave a margin (the start edge wins when the area is too big).
    const shift = (start: number, end: number, min: number, max: number) => start >= min && end <= max ? 0 : start < min || end - start > max - min - 2 * margin ? min + margin - start : max - margin - end;
    const viewport = instance.getViewport();
    void instance.setViewport({ x: viewport.x + shift(topLeft.x, bottomRight.x, rect.left, rect.right), y: viewport.y + shift(topLeft.y, bottomRight.y, rect.top, rect.bottom), zoom: viewport.zoom }, { duration: 300 });
  }
  /** Scrolls the canvas to a node that is outside the visible area, keeping the current zoom. */
  function revealNode(id: string) {
    const internal = flow.current?.getInternalNode(id);
    if (!internal || internal.hidden) return;
    revealArea({ ...internal.internals.positionAbsolute, width: internal.measured.width ?? (Number(internal.style?.width) || 260), height: internal.measured.height ?? (Number(internal.style?.height) || 128) });
  }
  function openNodeFromList(id: string) { selectNode(id); if (!connecting) window.requestAnimationFrame(() => revealNode(id)); }
  function selectAllNodes() {
    const ids = nodesRef.current.filter(item => !item.hidden).map(item => item.id);
    setEdgeId(undefined); setSelected(new Set(ids));
    setExplorerPreferences(current => ({ ...current, selectedNodeIds: ids }));
  }
  keyboardRef.current = event => {
    if (event.isComposing) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('input,textarea,select,[contenteditable="true"],[role="textbox"],dialog,[role="dialog"],[role="menu"],[role="menubar"]')) return;
    // Graph shortcuts need focus inside the graph screen, or nowhere in particular (the page body).
    const onPage = !target || target === document.body || target === document.documentElement;
    const inGraph = onPage || !!(target && sectionRef.current?.contains(target));
    // Select all, Delete and Esc act on the canvas, so they need the canvas or its toolbar to have focus, as in VS Code.
    const atCanvas = !!target?.closest('.flow-canvas,.graph-toolbar');
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    // React Flow also listens for Space (pan activation) and may already have called preventDefault, so check Space first.
    if (event.code === 'Space' && !command && !event.altKey) {
      // Space pans only while the pointer is over the visible canvas; elsewhere it keeps scrolling lists and pressing buttons.
      if (!pointerIsOverCanvas()) return;
      // A control or card reached with Tab keeps Space (to press or select it). One that merely kept focus after a click
      // (a toolbar or status bar button anywhere on the page, or a clicked card) hands focus to the canvas so Space pans
      // instead of pressing it again, and the canvas shortcuts keep working afterwards.
      const control = target?.closest<HTMLElement>('button,a,summary,.react-flow__node');
      if (control ? !focusByPointer.current : !(atCanvas || onPage)) return;
      event.preventDefault();
      if (control) canvasRef.current?.focus({ preventScroll: true });
      if (!event.repeat) setSpacePanning(true);
      return;
    }
    if (!inGraph || event.defaultPrevented) return;
    if (command && !event.altKey && (key === 'z' || key === 'y')) { event.preventDefault(); travel(key === 'y' || event.shiftKey ? 'redo' : 'undo'); return; }
    if (!atCanvas) return;
    if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && !command && !event.altKey) {
      const pane = canvasRef.current?.querySelector('.react-flow__pane');
      const item = target?.closest<HTMLElement>('.react-flow__node,.react-flow__edge');
      const box = (item ?? pane)?.getBoundingClientRect();
      // Open over the card's lower left, or in the middle of the canvas, where a pointer would have been.
      if (box && openContextMenu(item ?? pane!, item ? box.left + Math.min(24, box.width / 2) : box.left + box.width / 2, item ? box.top + Math.min(box.height - 8, 40) : box.top + box.height / 2)) event.preventDefault();
      return;
    }
    if (command && !event.altKey && !event.shiftKey && key === 'a') { if (!locked) { event.preventDefault(); selectAllNodes(); } return; }
    if (command || event.altKey) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { if (!disabled && !locked && (edge || selected.size)) { event.preventDefault(); removeSelection(); } return; }
    if (event.key === 'Escape') {
      if (connecting) { setConnecting(false); setSourceId(undefined); return; }
      if (selected.size || edge) clearSelection();
    }
  };
  function autoArrange() {
    if (snapshot.nodes.length < 2) return;
    commit(draft => { draft.nodes = autoArrangeGraph(draft).nodes; });
    setSelected(new Set()); setEdgeId(undefined); setConnecting(false); setSourceId(undefined);
    window.requestAnimationFrame(() => flow.current?.fitView({ duration: 450, padding: 0.12, maxZoom: 1 }));
  }
  function removeSelection() {
    if (disabled) return;
    if (edge) { if (confirm('この接続を削除しますか？Undoで戻せます。')) { commit(d => { d.edges = d.edges.filter(e => e.id !== edge.id); }); setEdgeId(undefined); } return; }
    if (!selected.size) return;
    const count = snapshot.edges.filter(e => selected.has(e.sourceId) || selected.has(e.targetId)).length;
    if (confirm(`${selected.size}件のノードと関連する${count}件の接続を削除しますか？子ノードと本文データは保持します。Undoまたは保存履歴から復元できます。`)) {
      commit(d => deleteNodes(d, selected)); setSelected(new Set());
      // A deleted card may have had focus, which would drop it to the page and switch off the canvas shortcuts.
      if (canvasRef.current?.contains(document.activeElement) || document.activeElement === document.body) canvasRef.current?.focus({ preventScroll: true });
    }
  }
  function patchEdge(patch: Partial<Pick<ScenarioEdge, 'sourceId' | 'targetId' | 'kind' | 'label' | 'condition'>>) { if (edge) commit(d => Object.assign(d.edges.find(e => e.id === edge.id)!, patch)); }
  function finishMove(changes?: NodeChange<CardNode>[]) {
    const all = changes ? applyNodeChanges(changes, nodesRef.current) : nodesRef.current;
    const absolute = (id: string): { x: number; y: number } => { const n = all.find(n => n.id === id)!; if (!n.parentId) return n.position; const p = absolute(n.parentId); return { x: p.x + n.position.x, y: p.y + n.position.y }; };
    const positions = new Map<string, { x: number; y: number }>();
    for (const n of all) { const old = latest.current.nodes.find(x => x.id === n.id); const p = absolute(n.id); if (old && (old.position.x !== p.x || old.position.y !== p.y)) positions.set(n.id, p); }
    dragging.current = false;
    if (positions.size) commit(d => moveNodes(d, positions));
  }
  /**
   * Canvas selection follows the select changes React Flow reports for user actions (click, Ctrl+click, Shift+drag).
   * Reading these instead of onSelectionChange avoids echoing our own controlled updates back, which could make
   * the two selection states chase each other forever.
   */
  function applyCanvasSelection(changes: NodeSelectionChange[]) {
    const next = new Set(selectedRef.current);
    for (const change of changes) { if (change.selected) next.add(change.id); else next.delete(change.id); }
    if (next.size === selectedRef.current.size && [...next].every(id => selectedRef.current.has(id))) return;
    selectedRef.current = next;
    setSelected(next);
    if (next.size) setEdgeId(undefined);
    setExplorerPreferences(current => ({ ...current, selectedNodeIds: [...next] }));
  }
  const toggleNodeSelection = (id: string, checked: boolean) => { setEdgeId(undefined); setSelected(old => { const next = new Set(old); if (checked) next.add(id); else next.delete(id); return next; }); setExplorerPreferences(current => ({ ...current, selectedNodeId: checked ? id : current.selectedNodeId, selectedNodeIds: checked ? [...new Set([...current.selectedNodeIds, id])] : current.selectedNodeIds.filter(selectedId => selectedId !== id) })); };
  const reorderExplorerNode = (sourceId: string, targetId: string, before: boolean) => commit(draft => reorderNode(draft, sourceId, targetId, before));
  function groupSelection() {
    let id = ''; commit(d => { id = groupNodes(d, selected); });
    if (id) { setSelected(new Set([id])); setExplorerPreferences(current => ({ ...current, selectedNodeId: id })); }
  }
  function clearSelection() { setSelected(new Set()); setEdgeId(undefined); setExplorerPreferences(current => ({ ...current, selectedNodeIds: [] })); }
  function toggleConnecting() { setConnecting(!connecting); setSourceId(undefined); }
  function duplicateNodeById(id: string) {
    let copy = ''; commit(d => { copy = duplicateNode(d, id); });
    if (copy) setSelected(new Set([copy]));
  }
  /**
   * Opens the right-click menu for what `element` belongs to: a card, a connection or the empty canvas. A card outside the
   * selection becomes the selection, as in VS Code's explorer; one inside it keeps the selection, so the menu acts on all.
   */
  function openContextMenu(element: Element, x: number, y: number): boolean {
    if (connecting || locked) return false;
    // After Shift+drag, React Flow lays a box over the picked cards; a right-click there is meant for those cards.
    const overSelection = element.closest('.react-flow__nodesselection') ? [...selectedRef.current][0] : undefined;
    const nodeId = element.closest<HTMLElement>('.react-flow__node')?.dataset.id ?? overSelection;
    const edgeId = nodeId ? undefined : element.closest<HTMLElement>('.react-flow__edge')?.dataset.id;
    const kind = nodeId ? 'node' : edgeId ? 'edge' : element.closest('.react-flow__pane') ? 'pane' : undefined;
    if (!kind) return false;
    const active = document.activeElement;
    menuReturnFocus.current = active instanceof HTMLElement && active !== document.body ? active : canvasRef.current;
    if (nodeId && !selectedRef.current.has(nodeId)) {
      selectedRef.current = new Set([nodeId]); setSelected(selectedRef.current); setEdgeId(undefined);
      setExplorerPreferences(current => ({ ...current, selectedNodeId: nodeId, selectedNodeIds: [] }));
    }
    if (edgeId) { setEdgeId(edgeId); setSelected(new Set()); }
    setMenu({ x, y, kind, id: nodeId ?? edgeId });
    return true;
  }
  function closeContextMenu(restoreFocus: boolean) {
    // Close before an item runs, so a confirmation it shows is not drawn over a menu that is still on screen.
    flushSync(() => setMenu(null));
    const previous = menuReturnFocus.current; menuReturnFocus.current = null;
    if (restoreFocus) (previous?.isConnected ? previous : canvasRef.current)?.focus({ preventScroll: true });
  }
  function contextMenuItems(): ContextMenuItem[] {
    if (!menu) return [];
    const ctrl = 'Ctrl / ⌘';
    if (menu.kind === 'node') {
      const target = snapshot.nodes.find(item => item.id === menu.id);
      if (!target) return [];
      const many = selected.size > 1;
      const single: ContextMenuItem[] = [
        { label: '本文パネルで編集', action: () => setEditorPanelOpen(true), shortcut: 'ダブルクリック' },
        ...(onWriteNode ? [{ label: '執筆画面で編集', action: () => onWriteNode(target.id) }] : []),
        'separator',
        { label: 'ここから接続', action: () => { setConnecting(true); setSourceId(target.id); }, disabled },
        { label: '複製', action: () => duplicateNodeById(target.id), disabled },
      ];
      return [
        ...(many ? [{ label: `${selected.size}件をグループ化`, action: groupSelection, disabled }] : single),
        'separator',
        { label: many ? `${selected.size}件を削除` : '削除', action: removeSelection, disabled, shortcut: 'Delete', danger: true },
      ];
    }
    if (menu.kind === 'edge') return [
      { label: '接続を編集', action: () => { setRight(true); setMobileTab('details'); window.requestAnimationFrame(() => document.querySelector<HTMLElement>('.graph-inspector select')?.focus()); } },
      'separator',
      { label: '接続を削除', action: removeSelection, disabled, shortcut: 'Delete', danger: true },
    ];
    return [
      { label: 'ここにノードを追加', action: () => addNode({ x: menu.x, y: menu.y }), disabled, shortcut: 'ダブルクリック' },
      { label: 'すべてのノードを選択', action: selectAllNodes, disabled: !nodes.some(item => !item.hidden), shortcut: `${ctrl} A` },
      'separator',
      { label: '全体を表示', action: () => void flow.current?.fitView({ padding: 0.2, maxZoom: 1, duration: 300 }) },
      { label: '自動整列', action: autoArrange, disabled: disabled || snapshot.nodes.length < 2 },
      'separator',
      { label: '元に戻す', action: () => travel('undo'), disabled: disabled || !history.current.canUndo, shortcut: `${ctrl} Z` },
      { label: 'やり直す', action: () => travel('redo'), disabled: disabled || !history.current.canRedo, shortcut: `${ctrl} Shift Z` },
    ];
  }
  // Graph commands for the command palette (Ctrl/⌘+Shift+P), offered only when they can run.
  useScreenCommands(() => {
    const list: PaletteCommand[] = [];
    const add = (id: string, label: string, run: () => void, extra: Partial<PaletteCommand> = {}) => list.push({ id: `graph:${id}`, category: 'グラフ', label, run, ...extra });
    if (!disabled) add('add-node', 'ノードを追加', () => addNode(), { keywords: '新規 作成 カード シーン' });
    if (!disabled && snapshot.nodes.length >= 2) add('auto-arrange', '自動整列', autoArrange, { keywords: 'レイアウト 整理 並べる' });
    add('fit-view', '全体を表示', () => void flow.current?.fitView({ padding: 0.2, maxZoom: 1, duration: 300 }), { keywords: 'ズーム フィット 画面' });
    if (!disabled) add('connect', connecting ? '接続モードを終了' : '接続モードを開始', toggleConnecting, { keywords: '接続 線 矢印 リンク エッジ' });
    if (!locked && nodes.some(item => !item.hidden)) add('select-all', 'すべてのノードを選択', selectAllNodes, { shortcut: 'Ctrl / ⌘ A' });
    if (selected.size || edge) add('clear-selection', '選択を解除', clearSelection, { shortcut: 'Esc' });
    if (!disabled && selected.size) add('group', '選択したノードをグループ化', groupSelection, { keywords: 'まとめる' });
    if (!disabled && !locked && (selected.size || edge)) add('delete', edge ? '選択した接続を削除' : '選択したノードを削除', removeSelection, { shortcut: 'Delete' });
    if (!disabled && history.current.canUndo) add('undo', '元に戻す', () => travel('undo'), { shortcut: 'Ctrl / ⌘ Z', keywords: 'undo' });
    if (!disabled && history.current.canRedo) add('redo', 'やり直す', () => travel('redo'), { shortcut: 'Ctrl / ⌘ Shift Z', keywords: 'redo' });
    if (node) add('text-panel', editorPanelOpen ? '本文パネルを閉じる' : '本文パネルを開く', () => setEditorPanelOpen(value => !value), { keywords: '本文 編集 エディター' });
    add('toggle-list', left ? 'ノード一覧を隠す' : 'ノード一覧を表示', () => setLeft(value => !value), { keywords: 'サイドバー エクスプローラー' });
    add('toggle-details', right ? '詳細パネルを隠す' : '詳細パネルを表示', () => setRight(value => !value), { keywords: 'インスペクター プロパティ' });
    return list;
  });
  const selectionActions = <>
    <button type="button" disabled={!selected.size || disabled} title="選択したノードを新しいグループにまとめます" onClick={groupSelection}>グループ化</button>
    {canAddToGroup && <button type="button" disabled={disabled} title="選択中の既存グループに、ほかの選択ノードを加えます" onClick={() => { if (!addTargetGroupId) return; commit(d => addNodesToGroup(d, addTargetGroupId, selected)); setSelected(new Set([addTargetGroupId])); setExplorerPreferences(current => ({ ...current, selectedNodeId: addTargetGroupId })); }}>既存グループに追加</button>}
  </>;
  const explorerExtras = <div className="graph-explorer-tools">
    <details><summary>接続の表示</summary>{snapshot.edgeTypes.map(type => <label className="check" key={type.id}><input type="checkbox" checked={kinds.has(type.id)} onChange={e => setKinds(old => { const next = new Set(old); if (e.target.checked) next.add(type.id); else next.delete(type.id); return next; })}/>{type.name}</label>)}</details>
    <details><summary>接続一覧（{snapshot.edges.length}）</summary>{snapshot.edges.map(e => <button className="connection-row" key={e.id} onClick={() => { setEdgeId(e.id); setSelected(new Set()); setMobileTab('details'); }}>{snapshot.nodes.find(n => n.id === e.sourceId)?.title} → {snapshot.nodes.find(n => n.id === e.targetId)?.title}<small>{snapshot.edgeTypes.find(type => type.id === e.kind)?.name ?? e.kind} · {e.label || 'ラベルなし'}</small></button>)}</details>
  </div>;
  return <section ref={sectionRef} className={`graph-workbench mobile-${mobileTab}${connecting ? ' is-connecting' : ''}${spacePanning ? ' is-space-panning' : ''}${locked || disabled ? ' is-locked' : ''}`} style={{ '--left-width': left ? `${explorerPreferences.width}px` : '0px', '--right-width': right ? `${rightWidth}px` : '0px' } as CSSProperties}>
    <div className="graph-toolbar">
      <div className="graph-actions">
        <button type="button" disabled={disabled} className="primary" title="表示中の場所の空いた位置にノードを追加（空白のダブルクリックでも追加できます）" onClick={() => addNode()}>＋ ノード</button>
        <button type="button" disabled={disabled || snapshot.nodes.length < 2} title="接続関係とグループを保ってノードを整列します。Undoで戻せます。" onClick={autoArrange}>自動整列</button>
        <span className="graph-toolbar__divider" aria-hidden="true"/>
        <button type="button" disabled={!history.current.canUndo || disabled} title="元に戻す (Ctrl/⌘+Z)" onClick={() => travel('undo')}>↶ Undo</button>
        <button type="button" disabled={!history.current.canRedo || disabled} title="やり直す (Ctrl/⌘+Shift+Z)" onClick={() => travel('redo')}>↷ Redo</button>
        <span className="graph-toolbar__divider" aria-hidden="true"/>
        <label className="graph-toolbar__field">新規接続<select aria-label="新規接続の種類" value={kind} disabled={disabled} onChange={e => setKind(e.target.value)}>{snapshot.edgeTypes.map(type => <option value={type.id} key={type.id}>{type.name}</option>)}</select></label>
        <button type="button" disabled={disabled} aria-pressed={connecting} title="接続元と接続先のカードを順にクリックして接続します（Escで終了）" onClick={toggleConnecting}>{connecting ? '接続モードを終了' : '接続モードを開始'}</button>
      </div>
      <div className="graph-actions graph-actions--panes">
        <button type="button" disabled={!node} aria-pressed={editorPanelOpen} title="選択中のノードの本文を独立パネルで編集（ノードのダブルクリックでも開きます）" onClick={() => setEditorPanelOpen(value => !value)}>本文パネル</button>
        <button type="button" className="graph-pane-toggle" aria-pressed={left} title="左のノード一覧の表示を切り替え" onClick={() => setLeft(!left)}>一覧</button>
        <button type="button" className="graph-pane-toggle" aria-pressed={right} title="右の詳細パネルの表示を切り替え" onClick={() => setRight(!right)}>詳細</button>
      </div>
    </div>
    <nav className="graph-mobile-tabs" aria-label="グラフの画面">{[['list','ノード一覧'],['graph','グラフ'],['details','編集']].map(([id,label]) => <button key={id} aria-pressed={mobileTab === id} onClick={() => setMobileTab(id)}>{label}</button>)}</nav>
    {error && <div className="graph-error" role="alert">{error}</div>}
    <div className="graph-panes">
      <FreezeWhileDragging frozen={dragging.current}><ScenarioExplorer snapshot={snapshot} preferences={explorerPreferences} setPreferences={setExplorerPreferences} selectedIds={selected} onToggleNode={toggleNodeSelection} onOpenNode={openNodeFromList} onCreateNode={() => addNode()} onRenameNode={(id, title) => commit(d => updateNode(d, id, { title }))} onReorder={reorderExplorerNode} onBulkTag={(ids, tagId, action) => commit(d => changeNodesTag(d, new Set(ids), tagId, action))} onBulkMove={(ids, parentId) => commit(d => moveNodesToParent(d, parentId, new Set(ids)))} onCreateFolder={(name, parentId) => commit(d => Object.assign(d, createOrganizerFolder(d, name, parentId)))} onRenameFolder={(id, name) => commit(d => Object.assign(d, renameOrganizerFolder(d, id, name)))} onDeleteFolder={id => commit(d => Object.assign(d, deleteOrganizerFolder(d, id)))} onBulkFolderMove={(ids, folderId) => commit(d => Object.assign(d, moveNodesToOrganizerFolder(d, ids, folderId)))} disabled={disabled} className={`graph-list ${left ? '' : 'pane-collapsed'}`} title="ノード" selectionActions={selectionActions}>{explorerExtras}</ScenarioExplorer></FreezeWhileDragging>
      <div className="graph-center">
        <div ref={canvasRef} className="flow-canvas" aria-label="シナリオグラフ" tabIndex={-1} onPointerDownCapture={event => { const target = event.target as HTMLElement; rightPress.current = event.button === 2 ? { x: event.clientX, y: event.clientY, target } : null; if (!target.closest('input,textarea,select,button,[contenteditable="true"]') && !canvasRef.current?.contains(document.activeElement)) canvasRef.current?.focus({ preventScroll: true }); }}
          onPointerUpCapture={event => {
            // A right-click opens the menu; a right-drag pans the canvas instead. The menu opens on release for both, because
            // macOS and Linux send contextmenu as soon as the button goes down, before a drag can be told apart.
            const press = rightPress.current;
            if (event.button !== 2 || !press) return;
            rightPress.current = null;
            if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 4) openContextMenu(press.target, event.clientX, event.clientY);
          }} onContextMenu={event => {
            event.preventDefault();
            // A long press on a touch screen or pen, or Ctrl+click on a Mac, asks for the menu without the right button.
            if (event.button === 0 && !rightPress.current) openContextMenu(event.target as Element, event.clientX, event.clientY);
          }} onDoubleClick={event => { if (!disabled && !locked && !connecting && (event.target as HTMLElement).classList.contains('react-flow__pane')) addNode({ x: event.clientX, y: event.clientY }); }}>
          <ReactFlow<CardNode, ScenarioFlowEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={stable('onInit', instance => { flow.current = instance; })} fitView={!session.viewport} defaultViewport={session.viewport} onMove={stable('onMove', (_, viewport) => { session.viewport = viewport; })} fitViewOptions={initialFit} minZoom={0.15} maxZoom={2} deleteKeyCode={null} selectionKeyCode="Shift" multiSelectionKeyCode={multiSelectionKeys} panActivationKeyCode="Space" panOnDrag={panButtons} selectionOnDrag={false} zoomOnDoubleClick={false} panOnScroll panOnScrollSpeed={1} zoomActivationKeyCode={zoomKeys} nodesDraggable={!disabled && !spacePanning && !locked} nodesConnectable={!disabled && !locked} elementsSelectable={!locked} connectOnClick onPaneContextMenu={stable('onPaneContextMenu', event => event.preventDefault())}
            onNodesChange={stable('onNodesChange', incoming => { const changes = connecting ? incoming.filter(change => change.type !== 'select') : incoming; setNodes(old => { const next = applyNodeChanges(changes, old); nodesRef.current = next; return next; }); const selections = changes.filter((change): change is NodeSelectionChange => change.type === 'select'); if (selections.length) applyCanvasSelection(selections); if (changes.some(c => c.type === 'position' && c.position && c.dragging === undefined) && !dragging.current && !resizing.current) finishMove(changes); })}
            onNodeDragStart={stable('onNodeDragStart', () => { dragging.current = true; })} onNodeDragStop={stable('onNodeDragStop', (_, moved, movedNodes) => finishMove((movedNodes.length ? movedNodes : [moved]).map(n => ({ type: 'position' as const, id: n.id, position: n.position }))))}
            onNodeClick={stable('onNodeClick', (event, n) => { if (connecting) selectNode(n.id); else { setEdgeId(undefined); if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !selectedRef.current.has(n.id)) { selectedRef.current = new Set([n.id]); setSelected(selectedRef.current); } if (selectedRef.current.has(n.id)) setExplorerPreferences(current => ({ ...current, selectedNodeId: n.id })); } })}
            onNodeDoubleClick={stable('onNodeDoubleClick', (event, n) => { if (connecting || (event.target as HTMLElement).closest('.react-flow__handle,.react-flow__resize-control')) return; setEdgeId(undefined); setSelected(new Set([n.id])); setExplorerPreferences(current => ({ ...current, selectedNodeId: n.id, selectedNodeIds: [] })); setEditorPanelOpen(true); })}
            onEdgeClick={stable('onEdgeClick', (_, e) => { setEdgeId(e.id); setSelected(new Set()); })}
            onEdgesChange={stable('onEdgesChange', changes => { const picked = changes.find((change): change is EdgeSelectionChange => change.type === 'select' && change.selected); if (picked && !connecting && selectedRef.current.size === 0) setEdgeId(picked.id); })}
            onConnect={stable('onConnect', connection => { commit(d => { connect(d, connection.source, connection.target, kind); }); setConnecting(false); setSourceId(undefined); })}
            onConnectEnd={stable('onConnectEnd', (event, state) => {
              // Dropping a connection anywhere on another card connects to it, so the small connection point does not have to be hit exactly.
              if (disabled || state.isValid || !state.fromNode) return;
              const point = 'changedTouches' in event ? event.changedTouches[0] : event;
              const targetId = point ? document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('.react-flow__node')?.dataset.id : undefined;
              if (!targetId || targetId === state.fromNode.id) return;
              const fromSource = state.fromHandle?.type !== 'target';
              commit(d => { connect(d, fromSource ? state.fromNode!.id : targetId, fromSource ? targetId : state.fromNode!.id, kind); });
              setConnecting(false); setSourceId(undefined);
            })}
            onPaneClick={stable('onPaneClick', () => { if (!connecting) { setSelected(new Set()); setEdgeId(undefined); } })}
            ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': '拡大', 'controls.zoomOut.ariaLabel': '縮小', 'controls.fitView.ariaLabel': '全体を表示', 'controls.interactive.ariaLabel': 'ノードの固定を切り替え' }}>
            <Background color="#c9d3c8" gap={22}/><Controls fitViewOptions={controlsFit} onInteractiveChange={stable('onInteractiveChange', (interactive: boolean) => setLocked(!interactive))}/><MiniMap pannable zoomable nodeColor={miniMapColor} ariaLabel="グラフ全体図"/>
          </ReactFlow>
          {snapshot.nodes.length === 0 && <div className="graph-empty"><span>◈</span><h2>物語を、つないでいく。</h2><p>最初のノードを作成しましょう。</p><button className="primary" onClick={() => addNode()}>＋ 最初のノード</button></div>}
        </div><div className={`canvas-caption${connecting ? ' is-connecting' : ''}`}><span className="canvas-caption__count">{snapshot.nodes.length} ノード · {snapshot.edges.length} 接続</span><span className="canvas-caption__status" role="status">{connecting ? sourceId ? '接続先のカードをクリックするか、接続点をドラッグしてください。Escで終了します。' : '接続元のカードをクリックするか、接続点をドラッグしてください。Escで終了します。' : ''}</span>{!connecting && <span className="canvas-hints"><span><kbd>ドラッグ</kbd>ノード移動</span><span><kbd>空白をドラッグ</kbd>画面移動</span><span><kbd>ダブルクリック</kbd>ノード追加・本文</span><span><kbd>右端の点</kbd>をドラッグで接続</span><span><kbd>Shift</kbd>＋ドラッグ 範囲選択</span><span><kbd>ホイール・2本指</kbd>画面移動</span><span><kbd>Ctrl/⌘</kbd>＋ホイール・ピンチ ズーム</span></span>}</div>
      </div>
      {right && <ResizeHandle side="right" width={rightWidth} onResize={setRightWidth}/>}
      <FreezeWhileDragging frozen={dragging.current}><aside className={`graph-inspector ${right ? '' : 'pane-collapsed'}`}><div className="eyebrow">INSPECTOR</div>
        {edge ? <><h2>接続を編集</h2><label>接続元<select value={edge.sourceId} disabled={disabled} onChange={e => patchEdge({ sourceId: e.target.value })}>{snapshot.nodes.map(n => <option key={n.id} value={n.id}>{n.title || '無題'}</option>)}</select></label><label>接続先<select value={edge.targetId} disabled={disabled} onChange={e => patchEdge({ targetId: e.target.value })}>{snapshot.nodes.map(n => <option key={n.id} value={n.id}>{n.title || '無題'}</option>)}</select></label><label>種類<select value={edge.kind} disabled={disabled} onChange={e => patchEdge({ kind: e.target.value })}>{snapshot.edgeTypes.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}</select></label><label>ラベル<input value={edge.label} disabled={disabled} onChange={e => patchEdge({ label: e.target.value })}/></label><label>条件テキスト<textarea value={edge.condition} disabled={disabled} onChange={e => patchEdge({ condition: e.target.value })}/></label><p className="muted">条件の自動評価は行いません。</p><button className="danger wide" disabled={disabled} onClick={removeSelection}>接続を削除</button></> : node ? <><h2>ノードを編集</h2>{selected.size > 1 && <p className="inspector-note">{selected.size}件選択中 · 項目編集は先頭のノード</p>}<label>ノードタイトル<input value={node.title} disabled={disabled} onChange={e => commit(d => updateNode(d, node.id, { title: e.target.value }))}/></label>
          <div className="inspector-pair"><label>ノードタイプ<select value={node.typeId} disabled={disabled} onChange={e => commit(d => updateNode(d, node.id, { typeId: e.target.value }))}>{snapshot.nodeTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><label>制作状態<select value={node.productionStatus} disabled={disabled} onChange={e => commit(d => updateNode(d, node.id, { productionStatus: e.target.value as typeof node.productionStatus }))}><option value="draft">下書き</option><option value="review">要確認</option><option value="ready">完成</option></select></label></div>
          {/* The text is what is edited most, so its two ways in come right after the basics. */}
          <div className="inspector-actions"><button type="button" title="本文をグラフの上の独立パネルで編集します（ノードのダブルクリックでも開きます）" onClick={() => setEditorPanelOpen(true)}>本文パネルで編集</button>{onWriteNode && <button type="button" title="執筆画面で本文とタイプ別フィールドを編集します" onClick={() => onWriteNode(node.id)}>執筆画面で編集</button>}</div>
          <section className="node-outline-links"><h3>アウトライン</h3>{snapshot.outline.filter(item => item.nodeId === node.id).length ? snapshot.outline.filter(item => item.nodeId === node.id).map(item => <button type="button" key={item.id} onClick={() => onOpenOutline?.(item.id)}>{item.title || '無題の章'} ↗</button>) : <p className="muted">このノードはアウトラインに配置されていません。</p>}<button type="button" className="wide" onClick={() => onOpenOutline?.(snapshot.outline.find(item => item.nodeId === node.id)?.id, node.id)}>{snapshot.outline.some(item => item.nodeId === node.id) ? 'アウトラインで配置箇所を確認' : 'アウトラインに配置する'}</button></section>
          {snapshot.nodes.some(item => item.parentGroupId === node.id) && <div className="group-color-setting"><ColorPicker label="グループ色" value={groupColors[node.id] ?? snapshot.nodeTypes.find(t => t.id === node.typeId)?.color ?? '#657e6d'} onChange={color => setGroupColor(node.id, color)}/><p className="muted">この色はプロジェクトごとにこのブラウザへ保存されます。</p><button type="button" onClick={() => setGroupColor(node.id)}>タイプ色に戻す</button></div>}
          <fieldset><legend>タグ</legend>{snapshot.tags.map(t => <label className="check" key={t.id}><input type="checkbox" checked={node.tagIds.includes(t.id)} disabled={disabled} onChange={e => commit(d => updateNode(d, node.id, { tagIds: e.target.checked ? [...node.tagIds,t.id] : node.tagIds.filter(id => id !== t.id) }))}/>{t.name}</label>)}<div className="new-tag"><input aria-label="新しいタグ名" value={newTag} onChange={e => setNewTag(e.target.value)} placeholder="タグ名"/><button disabled={!newTag.trim() || disabled} onClick={() => { commit(d => { const tag = d.tags.find(t => t.name === newTag.trim()) ?? { id: crypto.randomUUID(), name: newTag.trim(), color: '#657e6d' }; if (!d.tags.some(t => t.id === tag.id)) d.tags.push(tag); const n = d.nodes.find(n => n.id === node.id)!; if (!n.tagIds.includes(tag.id)) n.tagIds.push(tag.id); }); setNewTag(''); }}>追加</button></div></fieldset>
          <div className="coordinate-fields">{(['x','y'] as const).map(axis => <label key={axis}>{axis.toUpperCase()}<input type="number" aria-label={`${axis.toUpperCase()}座標`} value={Math.round(node.position[axis] * 100)/100} disabled={disabled} onChange={e => { const value = e.target.valueAsNumber; if (Number.isFinite(value)) commit(d => moveNodes(d, new Map([[node.id, { ...node.position, [axis]: value }]]))); }}/></label>)}</div>
          <p className="inspector-note">カードの四隅か辺の中央をドラッグすると、大きさを変えられます。</p>
          <div className="inspector-actions">
            <button type="button" disabled={disabled} title="本文もコピーした複製を作ります" onClick={() => duplicateNodeById(node.id)}>ノードを複製</button>
            {snapshot.nodes.some(n => n.parentGroupId === node.id) && <button type="button" disabled={disabled} title="グループを解除します（親ノードは残ります）" onClick={() => commit(d => ungroup(d, node.id))}>グループを解除</button>}
            {node.parentGroupId && <button type="button" disabled={disabled} onClick={() => commit(d => { d.nodes.find(n => n.id === node.id)!.parentGroupId = null; })}>グループから外す</button>}
            <button type="button" className="danger" disabled={disabled} title="選択中のノードと、その接続を削除します（確認あり、Undoで戻せます）" onClick={removeSelection}>{selected.size > 1 ? `${selected.size}件を削除` : 'ノードを削除'}</button>
          </div>
        </> : <div className="inspector-empty"><h2>物語の一片を選択</h2><p>ノードや接続を選ぶと、ここで編集できます。</p><p>Ctrl/⌘＋クリックやShift＋ドラッグで複数選択すると、一覧の下の選択バーからグループ化やタグの一括変更ができます。</p></div>}
      </aside></FreezeWhileDragging>
    </div>
    {menu && <ContextMenu x={menu.x} y={menu.y} label={menu.kind === 'node' ? 'ノードの操作' : menu.kind === 'edge' ? '接続の操作' : 'グラフの操作'} items={contextMenuItems()} onClose={closeContextMenu}/>}
    {editorPanelOpen && node && <FloatingPanel title={`本文：${node.title || '無題'}`} className="graph-text-panel" position={editorPanelPosition} onPositionChange={moveEditorPanel} onClose={() => setEditorPanelOpen(false)} zIndex={41}><RichTextEditor key={node.documentId} snapshot={snapshot} documentId={node.documentId} onChange={onChange} onOpenEntity={onOpenEntity} onOpenNode={openNodeFromList} disabled={disabled}/></FloatingPanel>}
  </section>;
}


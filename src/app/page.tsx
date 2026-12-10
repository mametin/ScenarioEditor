'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { createProject } from '../domain/project';
import { parseSnapshot, type Snapshot } from '../domain/schema';
import { ProjectRepository, ScenarioDatabase, type RevisionInfo, type Stored } from '../storage/database';
import { Autosave, type SaveStatus } from '../storage/autosave';
import ColorPicker from '../components/ColorPicker';
import CommandSearch from '../components/CommandSearch';
import { screenCommands, type PaletteCommand } from '../components/workbench/commands';
import EditorTabs from '../components/workbench/EditorTabs';
import ApplicationMenu, { type ApplicationMenuGroup } from '../components/workbench/ApplicationMenu';
import PinnedReferencePanel from '../components/entities/PinnedReferencePanel';
import { closeEditorTab, editorTargetKey, emptyEditorTabs, openEditorTab, pinEditorTab, readEditorTabs, writeEditorTabs, type EditorTab, type EditorTarget, type EditorTabsState } from '../components/workbench/session';
import { connectGoogleDrive, createGoogleDriveFile, disconnectGoogleDrive, googleDriveConfig, loadGoogleDriveSnapshot, pickGoogleDriveFile, prepareGoogleDrive, readDriveBinding, updateGoogleDriveFile, writeDriveBinding, type DriveBinding, type DriveCredential } from '../storage/google-drive';
const GraphEditor = dynamic(() => import('../components/graph/GraphEditor'), { ssr: false, loading: () => <p>グラフを読み込んでいます…</p> });

const RichTextEditor = dynamic(() => import('../components/editor/RichTextEditor'), { ssr: false });
const WritingWorkspace = dynamic(() => import('../components/WritingWorkspace'), { ssr: false });
const EntityManager = dynamic(() => import('../components/entities/EntityManager'), { ssr: false });
const NodeTypeManager = dynamic(() => import('../components/types/NodeTypeManager'), { ssr: false });
const ConnectionTypeManager = dynamic(() => import('../components/types/ConnectionTypeManager'), { ssr: false });
const TagManager = dynamic(() => import('../components/types/TagManager'), { ssr: false });
const OutlineWorkspace = dynamic(() => import('../components/OutlineWorkspace'), { ssr: false });
const EntityHoverCard = dynamic(() => import('../components/entities/EntityHoverCard'), { ssr: false });
const AIAssistantPanel = dynamic(() => import('../components/AIAssistantPanel'), { ssr: false });

const HISTORY_PAGE_SIZE = 20;
const labels = { saved: 'ローカル保存済み', pending: '未保存の変更あり', saving: '保存中…', error: '保存できませんでした' };
const screens = [
  { id: 'overview', label: '概要', icon: '◫' }, { id: 'graph', label: 'グラフ', icon: '⠿' },
  { id: 'writing', label: '執筆', icon: '¶' }, { id: 'entities', label: '設定資料', icon: '◈' },
  { id: 'outline', label: 'アウトライン', icon: '☷' }, { id: 'types', label: 'タイプ', icon: '▤' }, { id: 'tags', label: 'タグ', icon: '#' },
] as const;
const screenLabels = Object.fromEntries(screens.map(screen => [screen.id, screen.label])) as Record<(typeof screens)[number]['id'], string>;
function darkenHex(hex: string, amount: number) { return `#${[1, 3, 5].map(index => Math.round(parseInt(hex.slice(index, index + 2), 16) * (1 - amount)).toString(16).padStart(2, '0')).join('')}`; }
function mixHex(first: string, second: string, amount: number) { return `#${[1, 3, 5].map(index => Math.round(parseInt(first.slice(index, index + 2), 16) * (1 - amount) + parseInt(second.slice(index, index + 2), 16) * amount).toString(16).padStart(2, '0')).join('')}`; }
function luminance(hex: string) { const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4); return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722; }
function contrastRatio(first: string, second: string) { const [bright, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a); return (bright + .05) / (dark + .05); }
function formatBytes(bytes: number) { if (bytes < 1024) return `${bytes} B`; const units = ['KB', 'MB', 'GB']; let value = bytes / 1024; let unit = 0; while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; } return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`; }
export default function Home() {
  const [projects, setProjects] = useState<Stored[]>([]);
  const [active, setActive] = useState<Snapshot>();
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  const [history, setHistory] = useState<RevisionInfo[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [focus, setFocus] = useState(false);
  const [online, setOnline] = useState(true);
  const [view, setView] = useState<'overview' | 'graph' | 'writing' | 'entities' | 'types' | 'tags' | 'outline'>('overview');
  const [openedEntity, setOpenedEntity] = useState<string>();
  const [entityRevealRequest, setEntityRevealRequest] = useState(0);
  const [openedNode, setOpenedNode] = useState<string>();
  const [editorTabs, setEditorTabs] = useState<EditorTabsState>(emptyEditorTabs);
  const [tabsProjectId, setTabsProjectId] = useState<string>();
  const [backHistory, setBackHistory] = useState<EditorTarget[]>([]);
  const [forwardHistory, setForwardHistory] = useState<EditorTarget[]>([]);
  const [pinnedReferenceId, setPinnedReferenceId] = useState<string | null>(null);
  const [graphFocusNodeId, setGraphFocusNodeId] = useState<string>();
  const [focusOutlineItemId, setFocusOutlineItemId] = useState<string>();
  const [outlineTargetNodeId, setOutlineTargetNodeId] = useState<string>();
  const [editorSession, setEditorSession] = useState(0);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [themeColor, setThemeColor] = useState('#476955');
  const [backgroundColor, setBackgroundColor] = useState('#f5f4ef');
  const [uiFont, setUiFont] = useState<'mono' | 'sans'>('mono');
  const [bodyFont, setBodyFont] = useState<'sans' | 'serif' | 'mono'>('sans');
  const [bodyFontSize, setBodyFontSize] = useState(18);
  const [themeReady, setThemeReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // Each opening starts a fresh dialog, so Ctrl/⌘+Shift+P inside the search switches it to commands as in VS Code.
  const [quickOpen, setQuickOpen] = useState({ query: '', session: 0 });
  const [navExpanded, setNavExpanded] = useState(false);
  const [navigationVisible, setNavigationVisible] = useState(true);
  const menuImport = useRef<HTMLInputElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string>();
  const [lastSavedAt, setLastSavedAt] = useState<string>();
  const [storageEstimate, setStorageEstimate] = useState<{ usage: number; quota?: number }>();
  const [driveCredential, setDriveCredential] = useState<DriveCredential>();
  const [driveBinding, setDriveBinding] = useState<DriveBinding>();
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiSelection, setAiSelection] = useState<{ documentId: string; updatedAt: string; from: number; to: number; text: string; safeForReplacement: boolean }>();
  useEffect(() => { setAiSelection(undefined); }, [active?.project.id, openedNode, view]);
  useEffect(() => { if (googleDriveConfig()) void prepareGoogleDrive().catch(() => { /* Retry on the user's explicit Drive action. */ }); }, []);
  const repo = useRef<ProjectRepository | undefined>(undefined);
  const saver = useRef<Autosave | undefined>(undefined);
  const lastSaveState = useRef<SaveStatus>('saved');
  const tabId = useRef(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()));
  const saveChannel = useRef<BroadcastChannel | undefined>(undefined);
  const followOtherTabRef = useRef<(projectId: string, revision?: number) => Promise<void>>(async () => {});
  const current = useRef<Snapshot | undefined>(undefined);
  function report(e: unknown) { setError(e instanceof Error ? e.message : '処理に失敗しました'); }
  useEffect(() => {
    let initial: 'light' | 'dark' = 'light';
    let color = '#476955';
    let background = '#f5f4ef';
    let initialUiFont: 'mono' | 'sans' = 'mono';
    let initialBodyFont: 'sans' | 'serif' | 'mono' = 'sans';
    let initialBodyFontSize = 18;
    try {
      if (localStorage.getItem('scenario-editor-theme') === 'dark') initial = 'dark';
      const savedColor = localStorage.getItem('scenario-editor-theme-color');
      if (savedColor && /^#[0-9a-f]{6}$/i.test(savedColor)) color = savedColor;
      const savedBackground = localStorage.getItem('scenario-editor-background-color');
      if (savedBackground && /^#[0-9a-f]{6}$/i.test(savedBackground)) background = savedBackground;
      const savedUiFont = localStorage.getItem('scenario-editor-ui-font');
      if (savedUiFont === 'mono' || savedUiFont === 'sans') initialUiFont = savedUiFont;
      const savedBodyFont = localStorage.getItem('scenario-editor-body-font');
      if (savedBodyFont === 'sans' || savedBodyFont === 'serif' || savedBodyFont === 'mono') initialBodyFont = savedBodyFont;
      const savedBodySize = Number(localStorage.getItem('scenario-editor-body-font-size'));
      if (Number.isInteger(savedBodySize) && savedBodySize >= 14 && savedBodySize <= 24) initialBodyFontSize = savedBodySize;
    } catch { /* Appearance is a preference; the app remains usable when storage is blocked. */ }
    document.documentElement.dataset.theme = initial;
    document.documentElement.style.setProperty('--accent', color);
    document.documentElement.style.setProperty('--theme-background', background);
    document.documentElement.style.setProperty('--ui-font', initialUiFont === 'mono' ? "Consolas, 'Courier New', monospace" : "Arial, 'Yu Gothic', Meiryo, sans-serif");
    document.documentElement.style.setProperty('--scenario-font', initialBodyFont === 'serif' ? "'Yu Mincho', 'Hiragino Mincho ProN', serif" : initialBodyFont === 'mono' ? "Consolas, 'Courier New', monospace" : "'Yu Gothic', 'Hiragino Kaku Gothic ProN', Meiryo, sans-serif");
    document.documentElement.style.setProperty('--scenario-font-size', `${initialBodyFontSize}px`);
    setTheme(initial); setThemeColor(color); setBackgroundColor(background); setUiFont(initialUiFont); setBodyFont(initialBodyFont); setBodyFontSize(initialBodyFontSize); setThemeReady(true);
  }, []);
  useEffect(() => {
    if (!themeReady) return;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? darkenHex(backgroundColor, .88) : backgroundColor);
    try { localStorage.setItem('scenario-editor-theme', theme); } catch { /* Keep the current-session choice even if it cannot be persisted. */ }
  }, [theme, themeReady, backgroundColor]);
  useEffect(() => {
    if (!themeReady) return;
    document.documentElement.style.setProperty('--accent', themeColor);
    try { localStorage.setItem('scenario-editor-theme-color', themeColor); } catch { /* Keep the current-session choice even if it cannot be persisted. */ }
  }, [themeColor, themeReady]);
  useEffect(() => {
    if (!themeReady) return;
    document.documentElement.style.setProperty('--theme-background', backgroundColor);
    try { localStorage.setItem('scenario-editor-background-color', backgroundColor); } catch { /* Keep the current-session choice even if it cannot be persisted. */ }
  }, [backgroundColor, themeReady]);
  useEffect(() => {
    if (!themeReady) return;
    const value = uiFont === 'mono' ? "Consolas, 'Courier New', monospace" : "Arial, 'Yu Gothic', Meiryo, sans-serif";
    document.documentElement.style.setProperty('--ui-font', value);
    try { localStorage.setItem('scenario-editor-ui-font', uiFont); } catch { /* Keep this session's preference when browser storage is unavailable. */ }
  }, [uiFont, themeReady]);
  useEffect(() => {
    if (!themeReady) return;
    const value = bodyFont === 'serif' ? "'Yu Mincho', 'Hiragino Mincho ProN', serif" : bodyFont === 'mono' ? "Consolas, 'Courier New', monospace" : "'Yu Gothic', 'Hiragino Kaku Gothic ProN', Meiryo, sans-serif";
    document.documentElement.style.setProperty('--scenario-font', value);
    try { localStorage.setItem('scenario-editor-body-font', bodyFont); } catch { /* Keep this session's preference when browser storage is unavailable. */ }
  }, [bodyFont, themeReady]);
  useEffect(() => {
    if (!themeReady) return;
    document.documentElement.style.setProperty('--scenario-font-size', `${bodyFontSize}px`);
    try { localStorage.setItem('scenario-editor-body-font-size', String(bodyFontSize)); } catch { /* Keep this session's preference when browser storage is unavailable. */ }
  }, [bodyFontSize, themeReady]);
  useEffect(() => {
    try {
      setNavExpanded(localStorage.getItem('scenario-editor-nav-expanded') === 'true');
      setNavigationVisible(localStorage.getItem('scenario-editor-activity-bar') !== 'hidden');
    } catch { setNavExpanded(false); }
  }, []);
  function toggleActivityBar() {
    const next = !navigationVisible;
    setNavigationVisible(next);
    try { localStorage.setItem('scenario-editor-activity-bar', next ? 'visible' : 'hidden'); } catch { /* Keep the current-session setting when browser storage is unavailable. */ }
  }
  useEffect(() => {
    if (!active) { setLastBackupAt(undefined); return; }
    try { setLastBackupAt(localStorage.getItem(`scenario-editor-last-json-download:${active.project.id}`) ?? undefined); }
    catch { setLastBackupAt(undefined); }
  }, [active?.project.id]);
  useEffect(() => {
    if (!active || status !== 'saved' || !navigator.storage?.estimate) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void navigator.storage.estimate().then(estimate => {
        if (!cancelled && typeof estimate.usage === 'number') setStorageEstimate({ usage: estimate.usage, ...(typeof estimate.quota === 'number' ? { quota: estimate.quota } : {}) });
      }).catch(() => { if (!cancelled) setStorageEstimate(undefined); });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [active?.project.id, active?.project.updatedAt, status]);
  useEffect(() => {
    if (!active) return;
    const restored = readEditorTabs(active.project.id, active);
    setEditorTabs(restored); setTabsProjectId(active.project.id); setBackHistory([]); setForwardHistory([]);
    const activeTab = restored.tabs.find(tab => editorTargetKey(tab) === restored.activeKey);
    if (activeTab) {
      if (activeTab.kind === 'node') { setOpenedNode(activeTab.id); setView('writing'); }
      else { setOpenedEntity(activeTab.id); setView('entities'); }
    }
    try {
      const pinned = localStorage.getItem(`scenario-editor-pinned-reference:${active.project.id}`);
      setPinnedReferenceId(pinned && active.entities.some(entity => entity.id === pinned) ? pinned : null);
    } catch { setPinnedReferenceId(null); }
  }, [active?.project.id]);
  useEffect(() => {
    if (!active || tabsProjectId !== active.project.id) return;
    const timer = window.setTimeout(() => writeEditorTabs(active.project.id, editorTabs), 120);
    return () => window.clearTimeout(timer);
  }, [active?.project.id, tabsProjectId, editorTabs]);
  useEffect(() => {
    if (!active || tabsProjectId !== active.project.id) return;
    try {
      const key = `scenario-editor-pinned-reference:${active.project.id}`;
      if (pinnedReferenceId && active.entities.some(entity => entity.id === pinnedReferenceId)) localStorage.setItem(key, pinnedReferenceId);
      else { localStorage.removeItem(key); if (pinnedReferenceId) setPinnedReferenceId(null); }
    } catch { /* A fixed reference is a display preference; it must not interrupt editing. */ }
  }, [active?.project.id, active?.entities, tabsProjectId, pinnedReferenceId]);
  useEffect(() => {
    if (!active) return;
    setEditorTabs(current => {
      const tabs = current.tabs.filter(tab => tab.kind === 'node' ? active.nodes.some(node => node.id === tab.id) : active.entities.some(entity => entity.id === tab.id));
      if (tabs.length === current.tabs.length) return current;
      const activeKey = tabs.some(tab => editorTargetKey(tab) === current.activeKey) ? current.activeKey : tabs.at(-1) ? editorTargetKey(tabs.at(-1)!) : null;
      return { tabs, activeKey };
    });
  }, [active?.nodes, active?.entities]);
  /** Opens quick open: project search, or the command palette when the query starts with ">". */
  function openQuickOpen(query: '' | '>') {
    setQuickOpen(value => ({ query, session: value.session + 1 }));
    setSearchOpen(true);
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey) return;
      const command = event.ctrlKey || event.metaKey;
      // Command palette: Ctrl/⌘+Shift+P or F1, as in VS Code. It also works while typing, but not over a modal dialog.
      // On layouts without Latin letters (Russian, Greek…) the key gives another character, so fall back to the physical key.
      const key = event.key.toLowerCase();
      const latinOrCode = (letter: string) => key === letter || (event.code === `Key${letter.toUpperCase()}` && !/^[a-z]$/.test(key));
      if ((command && event.shiftKey && latinOrCode('p')) || (event.key === 'F1' && !command && !event.shiftKey)) {
        if (busyRef.current || document.querySelector('dialog[open]')) return;
        // Holding the keys must not reopen the palette over and over (which would drop what was typed).
        event.preventDefault(); if (!event.repeat) openQuickOpen('>'); return;
      }
      if (!current.current || !command || !latinOrCode('k')) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]')) return;
      event.preventDefault(); if (!event.repeat) openQuickOpen('');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function select(row: Stored) {
    setEditorSession(value => value + 1);
    current.current = row.snapshot; setActive(row.snapshot); setHistory([]); setError(''); setStatus('saved'); setLastSavedAt(row.savedAt);
    lastSaveState.current = 'saved';
    const autosave: Autosave = new Autosave(repo.current!, row.revision, (state, message) => {
      setStatus(state); if (message) setError(message);
      else if (state === 'saved') { setError(''); if (lastSaveState.current === 'saving') { setLastSavedAt(new Date().toISOString()); saveChannel.current?.postMessage({ tab: tabId.current, projectId: row.id, revision: autosave.revision }); } }
      lastSaveState.current = state;
    });
    saver.current = autosave;
  }
  /** Loads the newest save of the open project when another tab saved it and this tab has nothing unsaved. */
  async function followOtherTab(projectId: string, revision?: number) {
    const autosave = saver.current; if (!autosave || autosave.dirty || current.current?.project.id !== projectId) return;
    if (revision !== undefined && revision <= autosave.revision) return;
    const row = await repo.current!.load(projectId);
    if (!row || row.revision <= autosave.revision || saver.current !== autosave || autosave.dirty) return;
    select(row); await refresh();
  }
  followOtherTabRef.current = followOtherTab;
  /** Resolves a save conflict in favour of the other tab: drops this tab's unsaved changes and loads the newest save. */
  async function reloadLatest() {
    if (!active || !confirm('このタブの未保存の変更を破棄して、別のタブで保存された最新の内容を読み込みますか？')) return;
    saver.current?.discard();
    const row = await repo.current!.load(active.project.id);
    if (row) select(row);
    await refresh();
  }
  const saveActions = (compact = false) => saver.current?.conflict
    ? <><button type="button" className={compact ? 'statusbar-item' : undefined} title="別のタブで保存された内容は保存履歴に残ります" onClick={() => void run(() => saver.current!.overwrite())}>{compact ? 'このタブで上書き' : 'このタブの内容で上書き保存'}</button><button type="button" className={compact ? 'statusbar-item' : undefined} onClick={() => void run(reloadLatest)}>{compact ? '最新を読み込む' : '最新の内容を読み込む'}</button></>
    : <button type="button" className={compact ? 'statusbar-item' : undefined} onClick={() => void saver.current?.flush()}>保存を再試行</button>;
  useEffect(() => {
    const db = new ScenarioDatabase(); const repository = new ProjectRepository(db); repo.current = repository;
    let alive = true;
    repository.list().then(rows => { if (alive) { setProjects(rows); if (rows[0]) select(rows[0]); setReady(true); } }).catch(e => { if (alive) report(e); });
    const before = (e: BeforeUnloadEvent) => { if (saver.current?.dirty) { e.preventDefault(); e.returnValue = ''; } };
    const visibility = () => {
      if (document.visibilityState === 'hidden') void saver.current?.flush();
      else if (current.current) void followOtherTabRef.current(current.current.project.id).catch(() => {});
    };
    // Tabs tell each other about saves, so an idle tab shows the other tab's edits instead of failing on its next save.
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('scenario-editor-saves'); saveChannel.current = channel;
    if (channel) channel.onmessage = (event: MessageEvent<{ tab: string; projectId: string; revision: number }>) => { if (event.data?.tab !== tabId.current) void followOtherTabRef.current(event.data.projectId, event.data.revision).catch(() => {}); };
    const network = () => setOnline(navigator.onLine); network();
    window.addEventListener('beforeunload', before); document.addEventListener('visibilitychange', visibility); window.addEventListener('online', network); window.addEventListener('offline', network);
    return () => { alive = false; channel?.close(); saveChannel.current = undefined; window.removeEventListener('beforeunload', before); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('online', network); window.removeEventListener('offline', network); void saver.current?.flush().finally(() => db.close()); };
  }, []);
  async function settle() { await saver.current?.flush(); if (saver.current?.dirty) throw new Error('未保存の変更があります。再試行またはJSON退避後に操作してください。'); }
  async function run(action: () => Promise<void>) { if (busy) return; setBusy(true); try { await action(); } catch (e) { report(e); } finally { setBusy(false); } }
  async function showHistory(more = false) {
    const id = active!.project.id; const before = more ? history.at(-1)?.revision : undefined;
    const [page, total] = await Promise.all([repo.current!.revisions(id, { limit: HISTORY_PAGE_SIZE, before }), repo.current!.revisionCount(id)]);
    setHistory(rows => more ? [...rows, ...page] : page); setHistoryTotal(total);
  }
  async function refresh() { setProjects(await repo.current!.list()); }
  function edit(key: 'title' | 'description', value: string) {
    if (!current.current) return;
    const data = { ...current.current, project: { ...current.current.project, [key]: value, updatedAt: new Date().toISOString() } };
    current.current = data; setActive(data); saver.current!.enqueue(data);
  }
  function download() {
    if (!current.current) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(current.current, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `scenario-${current.current.project.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    const timestamp = new Date().toISOString(); setLastBackupAt(timestamp);
    try { localStorage.setItem(`scenario-editor-last-json-download:${current.current.project.id}`, timestamp); } catch { /* Keep download available if preference storage is blocked. */ }
  }
  async function importFile(file: File) {
    const data = parseSnapshot(JSON.parse(await file.text()));
    await settle();
    // Import as a new project. Internal IDs remain stable inside its own namespace.
    const newId = crypto.randomUUID(); const now = new Date().toISOString();
    data.project = { ...data.project, id: newId, title: `${data.project.title}（復元コピー）`, createdAt: now, updatedAt: now };
    data.sync = { projectId: newId, status: 'notConfigured', lastSyncedRevision: null, baseCommitSha: null, lastSyncedAt: null };
    const row = await repo.current!.save(data, 0); await refresh(); select(row);
  }
  function saveEditor(data: Snapshot) { try { const validated = parseSnapshot(data); current.current = validated; setActive(validated); saver.current!.enqueue(validated); } catch(e) { report(e); } }
  function currentEditorTarget() { return editorTabs.tabs.find(tab => editorTargetKey(tab) === editorTabs.activeKey); }
  function showEditorTarget(target: EditorTarget) {
    if (!active) return;
    const exists = target.kind === 'node' ? active.nodes.some(node => node.id === target.id) : active.entities.some(entity => entity.id === target.id);
    if (!exists) return;
    setEditorTabs(current => {
      const key = editorTargetKey(target);
      return current.tabs.some(tab => editorTargetKey(tab) === key) ? { ...current, activeKey: key } : openEditorTab(current, target);
    });
    if (target.kind === 'node') { setOpenedNode(target.id); setView('writing'); }
    else { setOpenedEntity(target.id); setEntityRevealRequest(value => value + 1); setView('entities'); }
  }
  function navigateEditorTarget(target: EditorTarget, pin = false, addHistory = true) {
    const key = editorTargetKey(target);
    const previous = currentEditorTarget();
    if (addHistory && previous && editorTargetKey(previous) !== key) {
      setBackHistory(items => [...items, { kind: previous.kind, id: previous.id }].slice(-80));
      setForwardHistory([]);
    }
    setEditorTabs(current => openEditorTab(current, target, pin));
    showEditorTarget(target);
  }
  function goBack() {
    const target = backHistory.at(-1); if (!target) return;
    const currentTarget = currentEditorTarget();
    setBackHistory(items => items.slice(0, -1));
    if (currentTarget) setForwardHistory(items => [...items, { kind: currentTarget.kind, id: currentTarget.id }].slice(-80));
    showEditorTarget(target);
  }
  function goForward() {
    const target = forwardHistory.at(-1); if (!target) return;
    const currentTarget = currentEditorTarget();
    setForwardHistory(items => items.slice(0, -1));
    if (currentTarget) setBackHistory(items => [...items, { kind: currentTarget.kind, id: currentTarget.id }].slice(-80));
    showEditorTarget(target);
  }
  function closeEditorTarget(tab: EditorTab) {
    const key = editorTargetKey(tab);
    const wasActive = editorTabs.activeKey === key;
    setEditorTabs(current => closeEditorTab(current, key));
    setBackHistory(items => items.filter(item => editorTargetKey(item) !== key));
    setForwardHistory(items => items.filter(item => editorTargetKey(item) !== key));
    if (wasActive) {
      const remaining = editorTabs.tabs.filter(item => editorTargetKey(item) !== key);
      const replacement = remaining[Math.min(editorTabs.tabs.findIndex(item => editorTargetKey(item) === key), remaining.length - 1)];
      if (replacement) showEditorTarget(replacement);
      else if (view === 'writing' || view === 'entities') { setOpenedNode(undefined); setOpenedEntity(undefined); setView('overview'); }
    }
  }
  function switchScreen(screenId: (typeof screens)[number]['id']) {
    if (screenId === 'writing' && active) {
      const target = currentEditorTarget()?.kind === 'node' ? currentEditorTarget() : undefined;
      const nodeId = target?.id ?? (openedNode && active.nodes.some(node => node.id === openedNode) ? openedNode : active.nodes[0]?.id);
      if (nodeId) { showEditorTarget({ kind: 'node', id: nodeId }); return; }
    }
    if (screenId === 'entities' && active) {
      const target = currentEditorTarget()?.kind === 'entity' ? currentEditorTarget() : undefined;
      const entityId = target?.id ?? (openedEntity && active.entities.some(entity => entity.id === openedEntity) ? openedEntity : active.entities[0]?.id);
      if (entityId) { showEditorTarget({ kind: 'entity', id: entityId }); return; }
    }
    setView(screenId);
  }
  function PhaseThreeContent() {
    if (!active) return null;
    if (view === 'writing') return <div className={`writing-session${currentPinnedReferenceId ? ' has-reference' : ''}`}><div className="writing-session-main"><WritingWorkspace key={`${active.project.id}-${openedNode ?? ''}`} snapshot={active} onChange={saveEditor} selectedNodeId={openedNode} onOpenEntity={id => navigateEditorTarget({ kind: 'entity', id })} onOpenNode={id => navigateEditorTarget({ kind: 'node', id })} onSelectionTextChange={setAiSelection}/></div><PinnedReferencePanel snapshot={active} entityId={currentPinnedReferenceId} onClose={() => setPinnedReferenceId(null)} onOpen={id => navigateEditorTarget({ kind: 'entity', id })}/></div>
    if (view === 'entities') return <EntityManager snapshot={active} onChange={saveEditor} selectedEntityId={openedEntity} revealRequest={entityRevealRequest} onSelectEntity={setOpenedEntity} onNavigateEntity={id => navigateEditorTarget({ kind: 'entity', id })} pinnedEntityId={currentPinnedReferenceId} onPinEntity={id => setPinnedReferenceId(currentId => currentId === id ? null : id)} renderDescription={id => <RichTextEditor key={`${active.project.id}:${id}`} snapshot={active} documentId={id} onChange={saveEditor} onOpenEntity={nextId => navigateEditorTarget({ kind: 'entity', id: nextId })} onOpenNode={nextId => navigateEditorTarget({ kind: 'node', id: nextId })}/>} onSelectNode={id => navigateEditorTarget({ kind: 'node', id })}/>
    if (view === 'types') return <><NodeTypeManager snapshot={active} onChange={saveEditor}/><ConnectionTypeManager snapshot={active} onChange={saveEditor}/></>;
    if (view === 'tags') return <TagManager snapshot={active} onChange={saveEditor}/>;
    if (view === 'outline') return <OutlineWorkspace snapshot={active} onChange={saveEditor} selectedNodeId={outlineTargetNodeId} focusOutlineItemId={focusOutlineItemId} onSelectNode={id => { setGraphFocusNodeId(id); setView('graph'); }} onSelectEntity={id => navigateEditorTarget({ kind: 'entity', id })}/>;
    return null;
  }
  const contrastSurface = theme === 'dark' ? mixHex(backgroundColor, '#000000', .8) : mixHex(backgroundColor, '#ffffff', .92);
  const accentOnSurface = contrastRatio(themeColor, contrastSurface);
  const whiteOnAccent = contrastRatio('#ffffff', themeColor);
  const contrastNeedsAttention = accentOnSurface < 4.5 || whiteOnAccent < 4.5;
  useEffect(() => { setDriveBinding(active ? readDriveBinding(active.project.id) : undefined); }, [active?.project.id]);
  async function connectDrive() {
    const config = googleDriveConfig();
    if (!config) throw new Error('Google Drive設定がありません。docs/google-drive-and-ai.md の「GitHub Pagesの公開設定」を参照してください。');
    const credential = await connectGoogleDrive(config);
    setDriveCredential(credential);
  }
  function requireDriveSession() {
    const config = googleDriveConfig();
    if (!config) throw new Error('Google Drive設定がありません。docs/google-drive-and-ai.md の「GitHub Pagesの公開設定」を参照してください。');
    if (!driveCredential || driveCredential.expiresAt <= Date.now()) throw new Error('Google Driveへ接続してください。接続はこのページを閉じると解除されます。');
    return { config, credential: driveCredential };
  }
  async function openFromDrive() {
    const { config, credential } = requireDriveSession();
    const selection = await pickGoogleDriveFile(config, credential);
    if (!selection) return;
    const loaded = await loadGoogleDriveSnapshot(selection.id, credential.accessToken);
    await settle();
    // Drive opens as a new local project so the current project is never replaced.
    const newId = crypto.randomUUID(); const now = new Date().toISOString();
    const snapshot = { ...loaded.snapshot, project: { ...loaded.snapshot.project, id: newId, title: loaded.snapshot.project.title || selection.name.replace(/\.json$/i, ''), createdAt: now, updatedAt: now }, sync: { projectId: newId, status: 'notConfigured' as const, lastSyncedRevision: null, baseCommitSha: null, lastSyncedAt: null } };
    const row = await repo.current!.save(snapshot, 0);
    writeDriveBinding(newId, { fileId: loaded.file.id, fileName: loaded.file.name || selection.name, version: loaded.file.version, email: credential.email });
    await refresh(); select(row); setView('overview');
  }
  async function saveToDrive(asCopy: boolean) {
    if (!current.current || !active) throw new Error('保存する作品を開いてください。');
    const { credential } = requireDriveSession();
    if (credential.email !== driveBinding?.email && !asCopy && driveBinding) throw new Error('この作品は別のGoogleアカウントに紐付いています。アカウント切替後は別ファイルとして保存してください。');
    await settle();
    const snapshot = current.current;
    let file: Awaited<ReturnType<typeof createGoogleDriveFile>>;
    if (!asCopy && driveBinding) file = await updateGoogleDriveFile(snapshot, driveBinding, credential.accessToken);
    else {
      const suggested = `${snapshot.project.title || 'シナリオ'}.json`;
      const name = window.prompt('Driveに保存するファイル名', suggested);
      if (!name?.trim()) return;
      file = await createGoogleDriveFile(snapshot, name.trim(), credential.accessToken);
    }
    const binding = { fileId: file.id, fileName: file.name, version: file.version, email: credential.email };
    writeDriveBinding(active.project.id, binding);
    setDriveBinding(binding);
    if (current.current !== snapshot) throw new Error('この保存中に追加編集がありました。変更は端末へ保存されています。続けて「Driveへ保存」を実行してください。');
  }
  const projectTabsReady = !!active && tabsProjectId === active.project.id;
  const currentPinnedReferenceId = projectTabsReady && active?.entities.some(entity => entity.id === pinnedReferenceId) ? pinnedReferenceId : null;
  const menuGroups: ApplicationMenuGroup[] = [
    { label: 'ファイル', items: [
      { label: '新規プロジェクト', disabled: !ready || busy, action: () => void run(async () => { await settle(); const row = await repo.current!.save(createProject(), 0); await refresh(); select(row); setView('overview'); }) },
      { label: 'プロジェクトを開く', disabled: !ready || busy, action: () => setView('overview') },
      { label: 'JSONファイルから復元…', disabled: !ready || busy, action: () => menuImport.current?.click() },
      { label: '今すぐ端末に保存', disabled: !active || busy, action: () => void run(settle) },
      { label: 'Google Driveに接続', disabled: busy, action: () => void run(connectDrive) },
      { label: driveCredential ? `Google Drive接続を解除（${driveCredential.email}）` : 'Google Drive未接続', disabled: !driveCredential, action: () => { disconnectGoogleDrive(driveCredential); setDriveCredential(undefined); } },
      { label: driveBinding ? `この作品のDriveファイル: ${driveBinding.fileName}` : 'この作品はDrive未連携', disabled: true, action: () => {} },
      { label: 'Driveから開く…', disabled: busy, action: () => void run(openFromDrive) },
      { label: 'Driveへ新規保存…', disabled: !active || busy, action: () => void run(() => saveToDrive(true)) },
      { label: 'Driveへ保存', disabled: !active || busy || !driveCredential || !driveBinding, action: () => void run(() => saveToDrive(false)) },
      { label: 'Driveに別ファイルとして保存…', disabled: !active || busy || !driveCredential, action: () => void run(() => saveToDrive(true)) },
      { label: 'JSONバックアップを保存', disabled: !active, action: download },
      { label: 'Markdown・PDFを書き出す…', disabled: !active || busy, action: () => switchScreen('outline') },
      { label: '保存履歴を開く', disabled: !active || busy, action: () => void run(async () => { await settle(); await showHistory(); setView('overview'); }) },
    ] },
    { label: '編集', items: [
      { label: 'プロジェクト内を検索…', disabled: !active, shortcut: 'Ctrl / ⌘ K', action: () => openQuickOpen('') },
      { label: '本文を編集', disabled: !active || busy, action: () => switchScreen('writing') },
      { label: '設定資料を編集', disabled: !active || busy, action: () => switchScreen('entities') },
      { label: '前の項目へ戻る', disabled: !active || !backHistory.length || busy, action: goBack },
      { label: '次の項目へ進む', disabled: !active || !forwardHistory.length || busy, action: goForward },
      { label: 'AIアシスタントを開く', disabled: !active || busy, checked: aiPanelOpen, action: () => setAiPanelOpen(value => !value) },
    ] },
    { label: '表示', items: [
      { label: 'コマンドパレット…', shortcut: 'Ctrl / ⌘ Shift P', action: () => openQuickOpen('>') },
      ...screens.filter(screen => !['types', 'tags'].includes(screen.id)).map(screen => ({ label: screen.label, checked: view === screen.id, disabled: (screen.id !== 'overview' && !active) || busy, action: () => switchScreen(screen.id) })),
      { label: 'アクティビティバー', checked: navigationVisible, action: toggleActivityBar },
      { label: 'ダークモード', checked: theme === 'dark', action: () => setTheme(value => value === 'dark' ? 'light' : 'dark') },
    ] },
    { label: 'シナリオ', items: [
      { label: 'グラフで構成を編集', disabled: !active || busy, action: () => switchScreen('graph') },
      { label: '章構成・出力前チェック', disabled: !active || busy, action: () => switchScreen('outline') },
      { label: 'ノード・接続タイプを管理', disabled: !active || busy, action: () => switchScreen('types') },
      { label: 'タグを管理', disabled: !active || busy, action: () => switchScreen('tags') },
    ] },
    { label: 'ヘルプ', items: [
      { label: '操作と保存について', action: () => helpDialog.current?.showModal() },
      // A new tab keeps the editor (and any save still pending) open.
      { label: 'プライバシーポリシー', action: () => { window.open(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/privacy/`, '_blank', 'noopener'); } },
    ] },
  ];
  // The commands of the screen on display first (they are the most relevant when names tie), then every enabled menu item.
  // Built only while quick open is shown.
  const paletteCommands: PaletteCommand[] = searchOpen ? [
    ...screenCommands(),
    ...menuGroups.flatMap(group => group.items.filter(item => !item.disabled && item.label !== 'コマンドパレット…').map(item => {
      // Screen items in 表示 work like radio buttons, so only the current one is marked; other checked items are toggles.
      const screenItem = group.label === '表示' && screens.some(screen => screen.label === item.label);
      const state = item.checked === undefined ? undefined : screenItem ? (item.checked ? '表示中' : undefined) : item.checked ? 'オン' : 'オフ';
      return { id: `menu:${group.label}:${item.label}`, category: group.label, label: item.label, shortcut: item.shortcut, state, run: item.action };
    })),
  ] : [];
  return <div className={`app${view === 'graph' ? ' graph-mode' : ''}${focus ? ' focus' : ''}${active ? ' has-project' : ''}${active && view !== 'overview' ? ' workspace-mode' : ''}`} aria-busy={busy} inert={busy}>
    <input ref={menuImport} type="file" accept="application/json,.json" hidden aria-label="JSONバックアップを選択" onChange={event => { const file = event.target.files?.[0]; if (file) void run(() => importFile(file)); event.target.value = ''; }}/>
    <dialog ref={helpDialog} className="application-help" aria-labelledby="application-help-title">
      <h2 id="application-help-title">操作と保存について</h2>
      <p>左端のアクティビティバーで概要・グラフ・執筆・設定資料などの画面を切り替えます。「表示」メニューから表示・非表示を切り替えられます。上部中央の検索欄（Ctrl/⌘+K）でプロジェクト内を横断検索できます。</p>
      <p>Ctrl/⌘+Shift+P（またはF1）でコマンドパレットを開くと、メニューの項目や開いている画面の操作（グラフのノード追加・自動整列・全体表示など）を名前で探して実行できます。検索欄で「&gt;」を入力しても切り替わります。ひらがなで入力してもカタカナの名前が見つかります。FirefoxではCtrl/⌘+Shift+Pがプライベートウィンドウを開くため、F1を使ってください。</p>
      <p>メニューは矢印キーで移動、Enterで実行、Escで閉じます。本文のUndo・Redoは本文ツールバー、グラフのUndo・Redoはグラフツールバーまたは Ctrl/⌘+Z で操作できます。</p>
      <p>グラフでは、ノードをドラッグすると移動、空白をドラッグすると画面移動、Shift＋ドラッグで範囲選択、ホイールでズームします。空白のダブルクリックでノードを追加します。カード・接続線・空白を右クリック（またはShift＋F10）すると、その場で使える操作のメニューが開きます。ノード一覧の行も右クリックでき、F2で名前を変更できます。</p>
      <p>下端のステータスバーに保存状態・最終保存時刻・JSON退避の状況が表示されます。</p>
      <p>作品はこのブラウザに自動保存されます。「今すぐ端末に保存」は保存待ちの変更を保存します。別の端末へ移す場合やバックアップには「JSONバックアップを保存」を利用してください。JSONからの復元は別プロジェクトとして読み込みます。</p>
      <form method="dialog"><button autoFocus>閉じる</button></form>
    </dialog>
    <header className="titlebar">
      <a className="titlebar-brand" href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/`} aria-label="Scenario Editor ホーム" title="Scenario Editor"><span aria-hidden="true">◈</span></a>
      <ApplicationMenu groups={menuGroups}/>
      <div className="titlebar-center"><button type="button" className="command-center" disabled={!active} aria-label="プロジェクト内を検索" aria-keyshortcuts="Control+K Meta+K" title="プロジェクト内を検索 (Ctrl/⌘+K)。「>」を入力するとコマンドを実行 (Ctrl/⌘+Shift+P または F1)" onClick={() => openQuickOpen('')}><span className="command-center__icon" aria-hidden="true">⌕</span><span className="command-center__title"><span className="command-center__label">{active ? active.project.title || '無題のシナリオ' : 'Scenario Editor'}</span>{active && <span className="command-center__screen">{screenLabels[view]}</span>}</span><kbd>Ctrl K</kbd></button></div>
      <div className="appearance-controls">{view === 'overview' && <button className="focus-toggle" onClick={() => setFocus(!focus)}>{focus ? '通常表示' : '集中表示'}</button>}<details className="appearance-settings"><summary>外観</summary><div className="appearance-picker-list"><ColorPicker label="テーマカラー" value={themeColor} onChange={setThemeColor}/><ColorPicker label="背景色" value={backgroundColor} onChange={setBackgroundColor}/><label className="appearance-select">UIフォント<select value={uiFont} onChange={event => setUiFont(event.target.value as typeof uiFont)}><option value="mono">Consolas / Courier New</option><option value="sans">ゴシック体</option></select></label><label className="appearance-select">本文フォント<select value={bodyFont} onChange={event => setBodyFont(event.target.value as typeof bodyFont)}><option value="sans">ゴシック体</option><option value="serif">明朝体</option><option value="mono">Consolas / Courier New</option></select></label><label className="appearance-select">本文サイズ <output>{bodyFontSize}px</output><input type="range" min="14" max="24" step="1" value={bodyFontSize} onChange={event => setBodyFontSize(Number(event.target.value))}/></label><section className="contrast-check" aria-live="polite"><strong>テーマ色のコントラスト</strong><span>テーマ色／画面面 <b>{accentOnSurface.toFixed(1)}:1</b></span><span>白文字／テーマ色 <b>{whiteOnAccent.toFixed(1)}:1</b></span><p className={contrastNeedsAttention ? 'needs-attention' : 'contrast-ok'}>{contrastNeedsAttention ? '4.5:1を下回る組み合わせがあります。テーマ色または背景色を調整してください。' : '通常サイズの文字で読みやすさの目安を満たしています。'}</p></section></div></details><button className="theme-toggle" aria-label={theme === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え'} aria-pressed={theme === 'dark'} onClick={() => setTheme(value => value === 'dark' ? 'light' : 'dark')}><span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span><span className="theme-toggle__label">{theme === 'dark' ? 'ライト' : 'ダーク'}</span></button></div>
    </header>
    {aiPanelOpen && active && <AIAssistantPanel snapshot={active} selectedNodeId={openedNode} selection={aiSelection} credential={driveCredential} canApplySelection={view === 'writing' && !!aiSelection && aiSelection.documentId === active.nodes.find(node => node.id === openedNode)?.documentId} onClose={() => setAiPanelOpen(false)}/>}
    {active && navigationVisible && <nav className={`activity-bar${navExpanded ? ' is-expanded' : ''}`} aria-label="作業画面">{screens.map(screen => <button className="activity-bar__item" key={screen.id} type="button" title={screen.label} aria-label={screen.label} aria-current={view === screen.id ? 'page' : undefined} onClick={() => switchScreen(screen.id)}><span aria-hidden="true">{screen.icon}</span><small>{screen.label}</small></button>)}<button className="activity-bar__toggle" type="button" aria-label={navExpanded ? '名前を隠す' : '名前を表示'} aria-expanded={navExpanded} title={navExpanded ? '名前を隠す' : '名前を表示'} onClick={() => { const next = !navExpanded; setNavExpanded(next); try { localStorage.setItem('scenario-editor-nav-expanded', String(next)); } catch { /* Keep the current-session setting when browser storage is unavailable. */ } }}><span aria-hidden="true">{navExpanded ? '«' : '»'}</span><small>{navExpanded ? '名前を隠す' : '名前を表示'}</small></button></nav>}
    <div className="workspace" hidden={view !== 'overview'} style={view !== 'overview' ? { display: 'none' } : undefined}>
      <aside className="sidebar"><div className="eyebrow">YOUR WORKSPACE</div><h2>シナリオ</h2><button className="primary wide" disabled={!ready || busy} onClick={() => void run(async () => { await settle(); const row = await repo.current!.save(createProject(), 0); await refresh(); select(row); })}>＋ 新規プロジェクト</button>
        <nav aria-label="プロジェクト一覧">{projects.map(row => <button className={row.id === active?.project.id ? 'project selected' : 'project'} key={row.id} disabled={busy} onClick={() => void run(async () => { await settle(); const latest = await repo.current!.load(row.id); if (latest) select(latest); await refresh(); })}><span>▤</span><span>{row.id === active?.project.id ? active.project.title || '無題' : row.snapshot.project.title || '無題'}<small>{new Date(row.savedAt).toLocaleDateString('ja-JP')}</small></span></button>)}</nav>
        <div className="sidebar-bottom"><label className="import">↑ JSONから復元<input type="file" accept="application/json,.json" disabled={!ready || busy} onChange={e => { const file = e.target.files?.[0]; if (file) void run(() => importFile(file)); e.target.value = ''; }} /></label><p>このブラウザに保存されます。<br/>定期的にJSONを退避してください。</p></div>
      </aside>
      <main><div className="breadcrumb">ワークスペース <span>/</span> プロジェクト概要</div>
        {error && <div className="error" role="alert">{error}<div>{saveActions()}{active && <button onClick={download}>未保存JSONを退避</button>}</div></div>}
        {!active ? <section className="empty"><div className="sigil">◈</div><div className="eyebrow">EVERY STORY STARTS HERE</div><h1>物語の、はじまりを。</h1><p>新規プロジェクトを作成して、<br/>シナリオの名前と構想を記録しましょう。</p><p className="muted">{ready ? '作成後に「グラフ」からノードをつなげられます。' : 'ローカルデータを確認しています…'}</p></section> : <>
          <section className="intro"><div className="eyebrow">PROJECT OVERVIEW</div><h1>物語の輪郭</h1><p>ひらめきを残して、次の一場面へ。</p></section>
          <section className="editor"><label htmlFor="title">シナリオタイトル</label><input id="title" className="title-input" value={active.project.title} disabled={busy} onChange={e => edit('title', e.target.value)} placeholder="無題のシナリオ"/><div className="divider"/><label htmlFor="description">構想・プロジェクトメモ <span>プレーンテキスト</span></label><textarea id="description" value={active.project.description} disabled={busy} onChange={e => edit('description', e.target.value)} placeholder="舞台、テーマ、プレイヤーに届けたい体験…"/><div className="editor-footer"><span>{active.project.description.length.toLocaleString()} 文字</span><span>自動保存 · 0.5秒</span></div></section>
          <div className="stats">{[['ノード', active.nodes.length],['設定資料', active.entities.length],['アウトライン', active.outline.length]].map(([label,count]) => <div key={label}><strong>{count}</strong><span>{label}</span></div>)}</div>
        </>}
      </main>
      <aside className="details"><div className="eyebrow">PROJECT STATUS</div><h2>保存とバックアップ</h2><div className={`status ${status}`}><i/>{labels[status]}</div><p className="muted">{online ? 'オンライン' : 'オフライン'} · 保存先はこの端末</p><p className="last-saved-time">最終保存: {lastSavedAt ? new Date(lastSavedAt).toLocaleString('ja-JP') : 'まだ保存されていません'}</p><button className="wide" disabled={!active} onClick={download}>↓ JSONバックアップ</button><button className="wide" disabled={!active || busy} onClick={() => void run(async () => { await settle(); await showHistory(); })}>保存履歴を表示</button>
        <section className="storage-health" aria-label="データ保護状況"><h3>データ保護</h3><p className="backup-age">{lastBackupAt ? `最終ダウンロード: ${new Date(lastBackupAt).toLocaleString('ja-JP')}` : 'このプロジェクトのJSON退避履歴はありません'}</p>{storageEstimate && <>{storageEstimate.quota && <><label htmlFor="site-storage-meter">このサイトの保存領域（概算）</label><progress id="site-storage-meter" max="100" value={Math.min(100, storageEstimate.usage / storageEstimate.quota * 100)}/></>}<small>{formatBytes(storageEstimate.usage)} 使用{storageEstimate.quota ? ` / ${formatBytes(storageEstimate.quota)} 推定上限` : ''} · ブラウザの概算値</small></>}{(!lastBackupAt || Date.now() - new Date(lastBackupAt).getTime() > 30 * 24 * 60 * 60 * 1000) && <p className="backup-reminder">JSONファイルを端末へ退避しておくと、ブラウザのデータ消去後も復元できます。</p>}</section>
        {history.length > 0 && <div className="history">{history.map(row => <div key={row.revision}><small>保存 #{row.revision}<br/>{new Date(row.savedAt).toLocaleString('ja-JP')}</small><button disabled={busy} onClick={() => { if (confirm('この履歴を復元しますか？現在の保存内容も履歴に残ります。')) void run(async () => { await settle(); const restored = await repo.current!.restore(active!.project.id, row.revision, saver.current!.revision); select(restored); await refresh(); }); }}>復元</button></div>)}{history.length < historyTotal && <button className="wide history-more" disabled={busy} onClick={() => void run(() => showHistory(true))}>さらに表示（残り{historyTotal - history.length}件）</button>}<small className="muted history-note">履歴は5分おきに1件、新しいものから60件まで残ります。</small></div>}
        <div className="roadmap"><div className="eyebrow">DEVELOPMENT NOTES</div><h3>執筆環境を、少しずつ。</h3><p>プロジェクト保存とノードグラフを利用できます。</p><ol><li className="done">ローカル保存基盤</li><li className="done">ノードグラフ</li><li>本文・設定資料</li><li>アウトライン・出力</li><li>GitHub連携</li><li>モバイル・PWA</li></ol></div>
      </aside>
    </div>
    {active && view !== 'overview' && <div className="workspace-surface">
      {projectTabsReady && <EditorTabs tabs={editorTabs.tabs} activeKey={editorTabs.activeKey} titleFor={tab => tab.kind === 'node' ? active.nodes.find(node => node.id === tab.id)?.title || '無題のノード' : active.entities.find(entity => entity.id === tab.id)?.name || '無名の資料'} canBack={backHistory.length > 0} canForward={forwardHistory.length > 0} onBack={goBack} onForward={goForward} onActivate={tab => navigateEditorTarget(tab)} onClose={closeEditorTarget} onTogglePin={tab => setEditorTabs(current => pinEditorTab(current, editorTargetKey(tab)))}/> }
      {error && <div className="error" role="alert">{error}{saveActions()}<button onClick={download}>未保存JSONを退避</button></div>}
      {view === 'graph' && <GraphEditor key={`${active.project.id}-${editorSession}`} snapshot={active} disabled={busy} initialSelectedNodeId={graphFocusNodeId} onOpenOutline={(itemId, nodeId) => { setFocusOutlineItemId(itemId); setOutlineTargetNodeId(nodeId); setView('outline'); }} onWriteNode={id => navigateEditorTarget({ kind: 'node', id })} onOpenEntity={id => navigateEditorTarget({ kind: 'entity', id })} onChange={data => { current.current = data; setActive(data); saver.current!.enqueue(data); }}/>}
      {view !== 'graph' && <div className="phase-three-panel">{PhaseThreeContent()}</div>}
      {active && <EntityHoverCard snapshot={active} onOpen={id => navigateEditorTarget({ kind: 'entity', id })}/>}
    </div>}
    <footer className={`statusbar${status === 'error' ? ' has-error' : ''}`} aria-label="ステータスバー">
      <div className="statusbar-group">
        <span className={`statusbar-item save-state is-${status}`} role="status"><span aria-hidden="true">{status === 'saved' ? '✓' : status === 'error' ? '⚠' : '●'}</span>{labels[status]}</span>
        {status === 'error' && saveActions(true)}
        <span className="statusbar-item">{online ? 'オンライン' : 'オフライン'}</span>
        {active && <span className="statusbar-item statusbar-optional" title={lastSavedAt ? new Date(lastSavedAt).toLocaleString('ja-JP') : undefined}>最終保存 {lastSavedAt ? new Date(lastSavedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '—'}</span>}
      </div>
      <div className="statusbar-group">
        {active && <span className="statusbar-item statusbar-optional">ノード {active.nodes.length} · 接続 {active.edges.length} · 資料 {active.entities.length}</span>}
        {active && <button type="button" className="statusbar-item" title="JSONバックアップを保存" onClick={download}><span aria-hidden="true">↓</span>{lastBackupAt ? `JSON退避 ${new Date(lastBackupAt).toLocaleDateString('ja-JP')}` : 'JSON未退避'}</button>}
        <a className="statusbar-item statusbar-optional" href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/privacy/`} target="_blank" rel="noopener noreferrer">プライバシー</a>
      </div>
    </footer>
    <nav className="mobile-primary-nav" aria-label="メイン画面">{screens.map(screen => <button key={screen.id} disabled={screen.id !== 'overview' && !active} aria-current={view === screen.id ? 'page' : undefined} aria-label={screen.label} title={screen.label} onClick={() => switchScreen(screen.id)}><span aria-hidden="true">{screen.icon}</span><small>{screen.label}</small></button>)}</nav>
    {searchOpen && <CommandSearch key={quickOpen.session} snapshot={active} initialQuery={quickOpen.query} commands={paletteCommands} onClose={() => setSearchOpen(false)} onOpen={result => { setSearchOpen(false); navigateEditorTarget({ kind: result.kind, id: result.id }); }} onRunCommand={command => { setSearchOpen(false); command.run(); }}/>}
  </div>;
}






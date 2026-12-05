'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Node, mergeAttributes, getSchema } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { parseSnapshot, type EntityReference, type Snapshot } from '../../domain/schema';
import { resolveReference } from '../../domain/project';
import { fromEditorJSON, normalizeContent, toEditorJSON } from './adapter';
import { recoveryKey, persistRecovery } from './recovery';
import { hideEntityHover, showEntityHover } from '../entities/entity-hover';
import './editor.css';

export type ScenarioEditorProps = { snapshot: Snapshot; documentId: string; onChange: (snapshot: Snapshot) => void; onOpenEntity?: (id: string) => void; onOpenNode?: (id: string) => void; onSelectionTextChange?: (selection: { documentId: string; updatedAt: string; from: number; to: number; text: string; safeForReplacement: boolean }) => void; disabled?: boolean };
export default function ScenarioEditor(props: ScenarioEditorProps) { return <EditorInstance key={`${props.snapshot.project.id}:${props.documentId}`} {...props}/>; }
function EditorInstance(props: ScenarioEditorProps) {
  const latest = useRef(props); latest.current = props;
  const refreshViews = useRef(new Set<() => void>());
  const failedUpdate = useRef(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const rescueKey = recoveryKey(props.snapshot.project.id, props.documentId);
  const cursorKey = `scenario-editor-cursor:${props.snapshot.project.id}:${props.documentId}`;
  const cursorSaveTimer = useRef<number | undefined>(undefined);
  const restoredCursorKey = useRef('');
  useEffect(() => {
    try { setRecovery(sessionStorage.getItem(rescueKey)); } catch { setError('救出用原稿の読み込みに失敗しました。ブラウザの保存領域を確認してください。'); }
    const before = (event: BeforeUnloadEvent) => { if (failedUpdate.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', before); return () => window.removeEventListener('beforeunload', before);
  }, [rescueKey]);
  const [error, setError] = useState(''); const [entityId, setEntityId] = useState(''); const [mode, setMode] = useState<'auto' | 'alias' | 'fixed'>('auto'); const [aliasId, setAliasId] = useState(''); const [fixed, setFixed] = useState(''); const [nodeId, setNodeId] = useState('');
  const document = props.snapshot.documents.find(d => d.id === props.documentId);
  const extensions = useMemo(() => {
    const block = (name: string, label: string) => Node.create({ name, group: 'block', content: 'block+', defining: true, parseHTML: () => [{ tag: `section[data-scenario-block="${name}"]` }], renderHTML: ({ HTMLAttributes }) => ['section', mergeAttributes(HTMLAttributes, { 'data-scenario-block': name, 'aria-label': label }), 0] });
    const referenceNode = (name: string) => Node.create({
      name, group: 'inline', inline: true, atom: true,
      addAttributes: () => name === 'entityReference' ? { reference: { default: null } } : { nodeId: { default: '' }, text: { default: '' } },
      parseHTML: () => [], renderHTML: () => ['span', { 'data-reference': name }, '参照'],
      addNodeView: () => ({ node }) => {
        const dom = window.document.createElement('button'); dom.type = 'button'; dom.className = 'inline-reference'; dom.contentEditable = 'false';
        const render = () => {
          if (name === 'entityReference') { const result = resolveReference(node.attrs.reference, latest.current.snapshot); dom.textContent = result.text; dom.classList.toggle('broken', result.broken); dom.title = ''; dom.setAttribute('aria-label', `${result.text}の設定資料詳細`); dom.setAttribute('aria-haspopup', 'dialog'); }
          else { dom.textContent = node.attrs.text; dom.classList.toggle('broken', !latest.current.snapshot.nodes.some(n => n.id === node.attrs.nodeId)); dom.title = '参照ノードを開く'; }
        };
        dom.onclick = () => name === 'entityReference' ? latest.current.onOpenEntity?.(node.attrs.reference.entityId) : latest.current.onOpenNode?.(node.attrs.nodeId);
        if (name === 'entityReference') {
          dom.onmouseenter = () => showEntityHover(node.attrs.reference.entityId, dom);
          dom.onmouseleave = () => hideEntityHover(node.attrs.reference.entityId);
          dom.onfocus = () => showEntityHover(node.attrs.reference.entityId, dom);
          dom.onblur = () => hideEntityHover(node.attrs.reference.entityId);
        }
        refreshViews.current.add(render); render();
        return { dom, stopEvent: () => true, destroy: () => { refreshViews.current.delete(render); } };
      },
    });
    return [StarterKit.configure({ code: false, codeBlock: false, strike: false, link: false, underline: false, trailingNode: false }), block('readAloud', '読み上げ'), block('kp', 'KP専用情報'), referenceNode('entityReference'), referenceNode('nodeReference')];
  }, []);
  function safeContent() {
    const content = document?.content ?? [];
    if (!content.length) return { json: { type: 'doc', content: [{ type: 'paragraph' }] }, error: '' };
    try {
      const json = toEditorJSON(content); const parsed = getSchema(extensions).nodeFromJSON(json); parsed.check();
      if (JSON.stringify(normalizeContent(fromEditorJSON(parsed.toJSON()))) !== JSON.stringify(normalizeContent(content))) throw new Error('本文を変換すると構造が変わります');
      return { json, error: '' };
    } catch (e) { return { json: { type: 'doc', content: [{ type: 'paragraph' }] }, error: `${e instanceof Error ? e.message : '本文形式の不一致'}。元データを保護するため編集を停止しました。JSONバックアップをご利用ください。` }; }
  }
  const prepared = safeContent();
  const editor = useEditor({ extensions, immediatelyRender: false, content: prepared.json, editable: !props.disabled && !prepared.error,
    editorProps: { attributes: { 'aria-label': 'シナリオ本文', class: 'scenario-prose' } },
    onSelectionUpdate: ({ editor }) => {
      const { anchor, head } = editor.state.selection;
      const from = Math.min(anchor, head); const to = Math.max(anchor, head);
      const text = from === to ? '' : editor.state.doc.textBetween(from, to, '\n');
      const start = editor.state.doc.resolve(from); const end = editor.state.doc.resolve(to);
      let safeForReplacement = from !== to && start.parent === end.parent && start.parent.type.name === 'paragraph';
      if (safeForReplacement) editor.state.doc.nodesBetween(from, to, node => { if (!node.isText || node.marks.length > 0) safeForReplacement = false; });
      latest.current.onSelectionTextChange?.({ documentId: latest.current.documentId, updatedAt: latest.current.snapshot.documents.find(item => item.id === latest.current.documentId)?.updatedAt ?? '', from, to, text, safeForReplacement });
      window.clearTimeout(cursorSaveTimer.current);
      cursorSaveTimer.current = window.setTimeout(() => {
        try { localStorage.setItem(cursorKey, JSON.stringify({ anchor, head })); } catch { /* Cursor memory is optional; keep editing available. */ }
      }, 180);
    },
    onUpdate: ({ editor }) => {
      try {
        const next = structuredClone(latest.current.snapshot); const doc = next.documents.find(d => d.id === latest.current.documentId); if (!doc) throw new Error('本文が見つかりません');
        doc.content = fromEditorJSON(editor.getJSON()); doc.updatedAt = new Date().toISOString(); next.project.updatedAt = doc.updatedAt; latest.current.onChange(parseSnapshot(next));
        if (failedUpdate.current) { try { sessionStorage.removeItem(rescueKey); setRecovery(null); } catch { setError('本文は更新されましたが救出用原稿を削除できませんでした。'); failedUpdate.current = false; return; } }
        failedUpdate.current = false; setError('');
      } catch (e) {
        failedUpdate.current = true; const message = e instanceof Error ? e.message : '本文を保存できませんでした';
        try { setRecovery(persistRecovery(sessionStorage, rescueKey, editor.getJSON())); setError(`${message}。このタブの救出用保存領域に退避しました。`); }
        catch { setError(`${message}。救出用保存領域への退避にも失敗しました。画面を切り替えずJSONをダウンロードしてください。`); }
      }
    },
  });
  useEffect(() => {
    if (!editor) return;
    const applyProposal = (event: Event) => {
      const detail = (event as CustomEvent<{ documentId: string; updatedAt: string; from: number; to: number; text: string }>).detail;
      if (!detail || detail.documentId !== latest.current.documentId || !detail.text.trim()) return;
      const currentDocument = latest.current.snapshot.documents.find(item => item.id === detail.documentId);
      if (!currentDocument || currentDocument.updatedAt !== detail.updatedAt) { setError('AIの提案後に本文が編集されたため、古い提案は適用しませんでした。'); return; }
      if (detail.from < 1 || detail.to > editor.state.doc.content.size - 1 || detail.from > detail.to) { setError('AI提案の対象範囲を確認できませんでした。'); return; }
      const start = editor.state.doc.resolve(detail.from); const end = editor.state.doc.resolve(detail.to);
      let safeForReplacement = start.parent === end.parent && start.parent.type.name === 'paragraph';
      if (safeForReplacement) editor.state.doc.nodesBetween(detail.from, detail.to, node => { if (!node.isText || node.marks.length > 0) safeForReplacement = false; });
      if (!safeForReplacement) { setError('段落構造・書式・参照を含む範囲は安全のため自動置換できません。'); return; }
      const lines = detail.text.split('\n');
      const content = lines.flatMap((part, index) => [...(part ? [{ type: 'text', text: part }] : []), ...(index < lines.length - 1 ? [{ type: 'hardBreak' }] : [])]);
      editor.commands.insertContentAt({ from: detail.from, to: detail.to }, content);
    };
    window.addEventListener('scenario-editor-ai-apply', applyProposal);
    return () => window.removeEventListener('scenario-editor-ai-apply', applyProposal);
  }, [editor]);
  useEffect(() => { editor?.setEditable(!props.disabled && !prepared.error); }, [editor, props.disabled, prepared.error]);
  useEffect(() => {
    if (!editor || prepared.error || restoredCursorKey.current === cursorKey) return;
    restoredCursorKey.current = cursorKey;
    try {
      const value = JSON.parse(localStorage.getItem(cursorKey) ?? 'null') as { anchor?: unknown; head?: unknown } | null;
      if (typeof value?.anchor !== 'number' || typeof value.head !== 'number') return;
      const maxPosition = Math.max(1, editor.state.doc.content.size - 1);
      const anchor = Math.max(1, Math.min(maxPosition, value.anchor));
      const head = Math.max(1, Math.min(maxPosition, value.head));
      editor.commands.setTextSelection({ from: Math.min(anchor, head), to: Math.max(anchor, head) });
    } catch { /* Ignore malformed or unavailable cursor preferences. */ }
  }, [editor, cursorKey, prepared.error]);
  useEffect(() => () => {
    window.clearTimeout(cursorSaveTimer.current);
    if (!editor) return;
    try { localStorage.setItem(cursorKey, JSON.stringify({ anchor: editor.state.selection.anchor, head: editor.state.selection.head })); } catch { /* Cursor memory is optional; keep editing available. */ }
  }, [cursorKey, editor]);
  useEffect(() => { for (const render of refreshViews.current) render(); if (!editor || !document || failedUpdate.current || prepared.error) return; try { const own = fromEditorJSON(editor.getJSON()); if (JSON.stringify(normalizeContent(own)) !== JSON.stringify(normalizeContent(document.content))) editor.commands.setContent(prepared.json, { emitUpdate: false }); } catch (e) { setError(e instanceof Error ? e.message : '本文を読み込めません'); } }, [editor, document, props.snapshot]);
  // The toolbar shows the formatting at the cursor; useEditor itself does not re-render on every transaction.
  // (A hook, so it stays above the early returns.)
  const formatting = useEditorState({ editor, selector: ({ editor: current }) => current ? {
    // The paragraph type at the cursor: a heading level, '0' for body text, or '' when the selection mixes types.
    block: (() => { const level = ([1, 2, 3, 4, 5, 6] as const).find(item => current.isActive('heading', { level: item })); return level ? String(level) : current.isActive('paragraph') ? '0' : ''; })(),
    bold: current.isActive('bold'), italic: current.isActive('italic'),
    bulletList: current.isActive('bulletList'), orderedList: current.isActive('orderedList'), blockquote: current.isActive('blockquote'),
    readAloud: current.isActive('readAloud'), kp: current.isActive('kp'),
    canUndo: current.can().undo(), canRedo: current.can().redo(),
  } : null });
  if (!document) return <p role="alert">本文が見つかりません。</p>;
  if (prepared.error) return <p role="alert" className="editor-error">{prepared.error}</p>;
  const entity = props.snapshot.entities.find(e => e.id === entityId);
  function rescueDraft() { if (!editor) return; const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'tiptap-rescue', documentId: props.documentId, content: editor.getJSON() }, null, 2)], { type: 'application/json' })); const link = window.document.createElement('a'); link.href = url; link.download = `editor-rescue-${props.documentId}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  function downloadRecovery() { if (!recovery) return; const url = URL.createObjectURL(new Blob([recovery], { type: 'application/json' })); const link = window.document.createElement('a'); link.href = url; link.download = `recovered-${props.documentId}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  function insertReference() { let reference: EntityReference; if (mode === 'alias') { if (!aliasId) return; reference = { entityId, mode, aliasId }; } else if (mode === 'fixed') reference = { entityId, mode, text: fixed }; else reference = { entityId, mode }; editor?.chain().focus().insertContent({ type: 'entityReference', attrs: { reference } }).run(); }
  const off = !editor || !!props.disabled;
  const tool = (label: string, title: string, run: () => void, pressed?: boolean, disabled = off) => <button type="button" title={title} aria-pressed={pressed} disabled={disabled} onClick={run}>{label}</button>;
  return <section className="scenario-editor"><div className="editor-tools" role="toolbar" aria-label="本文の書式">
    <select aria-label="見出し" title="段落の種類（見出しは Ctrl/⌘+Alt+1〜6、本文は Ctrl/⌘+Alt+0）" value={formatting?.block ?? '0'} disabled={off} onChange={e => { const level = Number(e.target.value); if (level) editor?.chain().focus().setHeading({ level: level as 1|2|3|4|5|6 }).run(); else editor?.chain().focus().setParagraph().run(); }}>{formatting?.block === '' && <option value="" disabled>混在</option>}<option value="0">本文</option>{[1,2,3,4,5,6].map(n => <option key={n} value={n}>見出し {n}</option>)}</select>
    <span className="editor-tools__divider" aria-hidden="true"/>
    {tool('太字', '太字 (Ctrl/⌘+B)', () => editor?.chain().focus().toggleBold().run(), formatting?.bold)}{tool('斜体', '斜体 (Ctrl/⌘+I)', () => editor?.chain().focus().toggleItalic().run(), formatting?.italic)}
    <span className="editor-tools__divider" aria-hidden="true"/>
    {tool('箇条書き', '箇条書き (Ctrl/⌘+Shift+8)', () => editor?.chain().focus().toggleBulletList().run(), formatting?.bulletList)}{tool('番号', '番号付きリスト (Ctrl/⌘+Shift+7)', () => editor?.chain().focus().toggleOrderedList().run(), formatting?.orderedList)}{tool('引用', '引用 (Ctrl/⌘+Shift+B)', () => editor?.chain().focus().toggleBlockquote().run(), formatting?.blockquote)}{tool('区切り線', '区切り線を挿入', () => editor?.chain().focus().setHorizontalRule().run())}
    <span className="editor-tools__divider" aria-hidden="true"/>
    {tool('読み上げ', 'プレイヤーに読み上げる文として囲みます', () => editor?.chain().focus().toggleWrap('readAloud').run(), formatting?.readAloud)}{tool('KP情報', 'KPだけが見る情報として囲みます', () => editor?.chain().focus().toggleWrap('kp').run(), formatting?.kp)}
    <span className="editor-tools__divider" aria-hidden="true"/>
    {tool('Undo', '元に戻す (Ctrl/⌘+Z)', () => editor?.chain().focus().undo().run(), undefined, off || !formatting?.canUndo)}{tool('Redo', 'やり直す (Ctrl/⌘+Shift+Z)', () => editor?.chain().focus().redo().run(), undefined, off || !formatting?.canRedo)}
  </div>{recovery && <div role="status" className="editor-error">以前の保存エラーから救出した原稿があります。元の本文には自動反映しません。<button onClick={downloadRecovery}>救出原稿をダウンロード</button><small>このタブを閉じる前にダウンロードしてください。通常のプロジェクトJSONとは形式が異なります。</small></div>}{error && <div role="alert" className="editor-error">{error} 編集中の本文はエディタに保持されています。画面を切り替える前に退避してください。<button onClick={rescueDraft}>編集中の本文を救出用JSONで退避</button><small>救出用JSONは通常のプロジェクト取り込みとは形式が異なります。</small></div>}<EditorContent editor={editor}/>
    <details className="reference-tools"><summary>設定資料・ノードへの参照を挿入</summary><label>設定資料<select value={entityId} onChange={e => { setEntityId(e.target.value); setAliasId(''); }}><option value="">選択してください</option>{props.snapshot.entities.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label><label>表記<select value={mode} onChange={e => setMode(e.target.value as typeof mode)}><option value="auto">正式名称に追従</option><option value="alias">別名に追従</option><option value="fixed">固定文字列</option></select></label>{mode === 'alias' && <label>別名<select value={aliasId} onChange={e => setAliasId(e.target.value)}><option value="">選択してください</option>{entity?.aliases.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}{mode === 'fixed' && <label>固定表記<input value={fixed} onChange={e => setFixed(e.target.value)}/></label>}<button disabled={!editor || !entity || props.disabled || (mode === 'alias' && !aliasId)} onClick={insertReference}>設定資料参照を挿入</button>
    <label>内部リンク<select value={nodeId} onChange={e => setNodeId(e.target.value)}><option value="">ノードを選択</option>{props.snapshot.nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}</select></label><button disabled={!editor || !nodeId || props.disabled} onClick={() => editor?.chain().focus().insertContent({ type: 'nodeReference', attrs: { nodeId, text: props.snapshot.nodes.find(n => n.id === nodeId)?.title || '無題' } }).run()}>ノード参照を挿入</button></details>
  </section>;
}

'use client';
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { searchScenario, type ScenarioSearchResult } from '../domain/search';
import type { Snapshot } from '../domain/schema';
import { matchCommands, readRecentCommands, rememberCommand, type PaletteCommand } from './workbench/commands';

/**
 * Quick open, as in VS Code: searches the project, or runs commands by name when the query starts with ">"
 * (Ctrl/⌘+Shift+P opens it that way). Without a project only commands are available.
 */
export default function CommandSearch({ snapshot, commands = [], initialQuery = '', onClose, onOpen, onRunCommand }: {
  snapshot?: Snapshot;
  commands?: readonly PaletteCommand[];
  initialQuery?: string;
  onClose: () => void;
  onOpen: (result: Pick<ScenarioSearchResult, 'kind' | 'id'>) => void;
  onRunCommand: (command: PaletteCommand) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(0);
  const [resultLimit, setResultLimit] = useState(40);
  const [recent] = useState(readRecentCommands);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  // With the Japanese IME on, the key gives a full-width "＞"; it switches to commands as well.
  const commandMode = /^[>＞]/.test(query);
  const commandQuery = commandMode ? query.slice(1).trim() : '';
  const commandResults = useMemo(() => commandMode ? matchCommands(commands, commandQuery, recent) : [], [commandMode, commands, commandQuery, recent]);
  const allVisibleResults = useMemo(() => !commandMode && snapshot ? searchScenario(snapshot, query, resultLimit + 1) : [], [commandMode, snapshot, query, resultLimit]);
  const hasMore = allVisibleResults.length > resultLimit;
  const results = hasMore ? allVisibleResults.slice(0, resultLimit) : allVisibleResults;
  const count = commandMode ? commandResults.length : results.length;

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const input = inputRef.current;
    input?.focus();
    // Opened as the command palette: keep the ">" and put the caret after it, ready for the command name.
    input?.setSelectionRange(input.value.length, input.value.length);
    return () => previousFocus.current?.focus();
  }, []);
  useEffect(() => { setActiveIndex(0); setResultLimit(40); }, [query]);
  useEffect(() => { dialogRef.current?.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [activeIndex, commandMode]);

  /**
   * Moves the selection to the item under the pointer, but only when the pointer really moved: the list appearing or
   * scrolling under a resting pointer must not change what Enter runs.
   */
  function hover(event: ReactMouseEvent, index: number) {
    const last = lastPointer.current;
    lastPointer.current = { x: event.clientX, y: event.clientY };
    if (event.movementX || event.movementY || (last && (last.x !== event.clientX || last.y !== event.clientY))) setActiveIndex(index);
  }
  /** Gives focus back to where it was before opening, ahead of the action, so focus the action moves (to the editor, say) stays there. */
  function returnFocus() {
    const previous = previousFocus.current;
    previousFocus.current = null;
    previous?.focus();
  }
  function choose(result: ScenarioSearchResult | undefined) {
    if (!result) return;
    returnFocus();
    onOpen({ kind: result.kind, id: result.id });
  }
  function run(command: PaletteCommand | undefined) {
    if (!command) return;
    rememberCommand(command.id);
    returnFocus();
    onRunCommand(command);
  }

  return <div className="command-search-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className={`command-search${commandMode ? ' is-command-mode' : ''}`} role="dialog" aria-modal="true" aria-labelledby="command-search-title" onMouseMove={event => { lastPointer.current = { x: event.clientX, y: event.clientY }; }} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      else if (event.key === 'ArrowDown' && count) { event.preventDefault(); setActiveIndex(index => (index + 1) % count); }
      else if (event.key === 'ArrowUp' && count) { event.preventDefault(); setActiveIndex(index => (index - 1 + count) % count); }
      else if (event.key === 'Enter') { event.preventDefault(); if (commandMode) run(commandResults[activeIndex]); else choose(results[activeIndex]); }
      else if (event.key === 'Tab') {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('input,button:not(:disabled)');
        if (!focusable?.length) return;
        const first = focusable[0]; const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }}>
      <h2 id="command-search-title">{commandMode ? 'コマンドを実行' : 'プロジェクト内を検索'}</h2>
      <input ref={inputRef} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={snapshot ? 'ノード本文・設定資料・タグを検索（「>」でコマンド）' : '「>」に続けてコマンド名を入力'} aria-label={commandMode ? 'コマンドを検索' : 'プロジェクト内を検索'} />
      <div className="command-search-results" role="listbox" aria-label={commandMode ? 'コマンド' : '検索結果'}>
        {commandMode
          ? commandResults.length === 0 ? <p className="command-search-hint">一致するコマンドがありません。</p> : commandResults.map((command, index) => <button type="button" role="option" aria-selected={index === activeIndex} className="command-search-result command-palette-item" key={command.id} onMouseMove={event => hover(event, index)} onClick={() => run(command)}>
            <span className="command-palette-item__label"><span className="command-palette-item__category">{command.category}: </span>{command.label}</span>
            {!commandQuery && recent.includes(command.id) && <small className="command-palette-item__recent">最近使用</small>}
            {command.state && <span className="command-palette-item__state">{command.state}</span>}
            {command.shortcut && <kbd>{command.shortcut}</kbd>}
          </button>)
          : !snapshot ? <p className="command-search-hint">プロジェクトを開くと、ノードや設定資料を検索できます。「&gt;」を入力するとコマンドを名前で実行できます。</p>
          : !query.trim() ? <p className="command-search-hint">ノード名、本文、設定資料、別名、タグを検索できます。「&gt;」を入力すると、メニューやグラフの操作を名前で実行できます（Ctrl/⌘+Shift+P）。</p>
          : results.length === 0 ? <p className="command-search-hint">一致する項目がありません。</p>
          : results.map((result, index) => <button type="button" role="option" aria-selected={index === activeIndex} className="command-search-result" key={`${result.kind}:${result.id}`} onMouseMove={event => hover(event, index)} onClick={() => choose(result)}>
            <span className="command-search-result__icon" aria-hidden="true">{result.kind === 'node' ? '¶' : '◈'}</span>
            <span className="command-search-result__body"><strong>{result.title}</strong><small>{result.context}</small>{result.excerpt && <span className="command-search-result__excerpt">{result.excerpt}</span>}</span>
            <kbd>Enter</kbd>
          </button>)}
      </div>
      {!commandMode && hasMore && <button type="button" className="command-search-more" onClick={() => setResultLimit(limit => limit + 40)}>次の検索結果を表示（{resultLimit + 1}件目以降）</button>}
      {commandMode
        ? <footer><span>{commandResults.length}件のコマンド</span><span>↑↓ 移動</span><span>Enter 実行</span><span>Esc 閉じる</span><span>「&gt;」を消すと検索</span></footer>
        : <footer><span>{hasMore ? `上位${resultLimit}件を表示中` : `${results.length}件`}</span><span>↑↓ 移動</span><span>Enter 開く</span><span>Esc 閉じる</span><span>&gt; コマンド</span></footer>}
    </section>
  </div>;
}

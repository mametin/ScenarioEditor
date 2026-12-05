'use client';
import { useEffect, useRef } from 'react';

/** A command that can be run by name from the command palette (Ctrl/⌘+Shift+P), like VS Code's. */
export type PaletteCommand = {
  /** Stable id, used to remember recently used commands even when the label changes (for example 開始／終了). */
  id: string;
  /** Shown before the label, like VS Code's "File: …". */
  category: string;
  label: string;
  /** Other words that should find the command. They are not shown. */
  keywords?: string;
  shortcut?: string;
  /** A short status shown at the right, such as オン／オフ for a toggle or 表示中 for the screen on display. */
  state?: string;
  run: () => void;
};

type Provider = { build: () => PaletteCommand[] };
const providers = new Set<Provider>();

/** The commands that the screens currently on display add to the menu commands. */
export function screenCommands(): PaletteCommand[] {
  return [...providers].flatMap(provider => provider.build());
}

/**
 * Offers a screen's own commands to the palette while the component is mounted. `build` runs when the palette opens,
 * so it can read the component's latest state; it must not change anything itself.
 */
export function useScreenCommands(build: () => PaletteCommand[]) {
  const latest = useRef(build);
  useEffect(() => { latest.current = build; });
  useEffect(() => {
    const provider: Provider = { build: () => latest.current() };
    providers.add(provider);
    return () => { providers.delete(provider); };
  }, []);
}

/** Folds width and kana differences so that "ｊｓｏｎ" finds "JSON" and "のーど" finds "ノード". */
export function normalizeCommandText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, char => String.fromCharCode(char.charCodeAt(0) - 0x60));
}

/**
 * Commands whose category, label or keywords contain every word of the query. Commands whose label matches come before
 * those found only by category or keyword; within that, recently used commands come first, then the original order.
 */
export function matchCommands(commands: readonly PaletteCommand[], query: string, recent: readonly string[] = []): PaletteCommand[] {
  const words = normalizeCommandText(query).split(/\s+/).filter(Boolean);
  const recentRank = new Map(recent.map((id, index) => [id, index]));
  return commands.flatMap((command, order) => {
    const label = normalizeCommandText(command.label);
    const text = normalizeCommandText(`${command.category} ${command.label} ${command.keywords ?? ''}`);
    if (!words.every(word => text.includes(word))) return [];
    const score = !words.length ? 0 : label.startsWith(words[0]) ? 0 : words.every(word => label.includes(word)) ? 1 : 2;
    return [{ command, score, recent: recentRank.get(command.id) ?? Number.POSITIVE_INFINITY, order }];
  }).sort((a, b) => a.score - b.score || a.recent - b.recent || a.order - b.order).map(item => item.command);
}

const recentKey = 'scenario-editor-recent-commands';
const recentLimit = 8;
/** Ids of the most recently run commands, newest first. */
export function readRecentCommands(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string').slice(0, recentLimit) : [];
  } catch { return []; }
}
export function rememberCommand(id: string) {
  try { localStorage.setItem(recentKey, JSON.stringify([id, ...readRecentCommands().filter(item => item !== id)].slice(0, recentLimit))); }
  catch { /* Remembering recent commands is a convenience; storage may be unavailable. */ }
}

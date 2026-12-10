import Dexie, { type Table } from 'dexie';
import { parseSnapshot, type Snapshot } from '../domain/schema';
export type Stored = { id: string; revision: number; savedAt: string; snapshot: Snapshot };
/** A saved revision without its (large) project body, for listing the history. */
export type RevisionInfo = { id: string; revision: number; savedAt: string };
/**
 * Autosave runs every half second while typing, so keeping every saved state would grow without bound.
 * The history keeps at most one entry per interval (older states in between are dropped) and only the newest entries.
 */
export const HISTORY_INTERVAL_MS = 5 * 60 * 1000;
export const HISTORY_LIMIT = 60;
// Bounds for compound key ranges: numbers sort before strings, and no saved key reaches U+FFFF.
const MIN_KEY = -Infinity; const MAX_KEY = '\uffff';
export class ScenarioDatabase extends Dexie {
  projects!: Table<Stored, string>;
  history!: Table<Stored, [string, number]>;
  constructor(name = 'trpg-scenario-editor') {
    super(name);
    this.version(1).stores({ projects: 'id, savedAt', history: '[id+revision], id' });
    // The compound index lets the history list read revision numbers and times without loading each project body.
    this.version(2).stores({ projects: 'id, savedAt', history: '[id+revision], id, [id+revision+savedAt]' });
  }
}
export class ConflictError extends Error { constructor(readonly latestRevision = 0) { super('別のタブでこのプロジェクトが更新されたため、保存できませんでした。このタブの内容で上書きするか、最新の内容を読み込んでください。'); } }
export type SaveOptions = { /** Always keep the replaced state in the history, e.g. before restoring an old revision. */ keepHistory?: boolean };
export class ProjectRepository {
  constructor(readonly db: ScenarioDatabase, readonly historyInterval = HISTORY_INTERVAL_MS, readonly historyLimit = HISTORY_LIMIT) {}
  async list() { return (await this.db.projects.toArray()).map(row => ({ ...row, snapshot: parseSnapshot(row.snapshot) })); }
  async load(id: string) { const row = await this.db.projects.get(id); return row ? { ...row, snapshot: parseSnapshot(row.snapshot) } : undefined; }
  private revisionRange(id: string) { return this.db.history.where('[id+revision+savedAt]').between([id, MIN_KEY, MIN_KEY], [id, MAX_KEY, MAX_KEY]); }
  async save(raw: Snapshot, expectedRevision: number, options: SaveOptions = {}): Promise<Stored> {
    const snapshot = parseSnapshot(raw);
    return this.db.transaction('rw', this.db.projects, this.db.history, async () => {
      const old = await this.db.projects.get(snapshot.project.id);
      if ((old?.revision ?? 0) !== expectedRevision) throw new ConflictError(old?.revision ?? 0);
      const next = { id: snapshot.project.id, revision: expectedRevision + 1, savedAt: new Date().toISOString(), snapshot };
      if (old && (options.keepHistory || await this.historyDue(old))) {
        await this.db.history.put(old);
        await this.prune(old.id);
      }
      await this.db.projects.put(next);
      return next;
    });
  }
  /** The replaced state goes to the history only when the newest history entry is at least one interval older. */
  private async historyDue(old: Stored) {
    const newest = (await this.revisionRange(old.id).reverse().limit(1).keys())[0] as unknown as [string, number, string] | undefined;
    return !newest || new Date(old.savedAt).getTime() - new Date(newest[2]).getTime() >= this.historyInterval;
  }
  private async prune(id: string) {
    const excess = await this.db.history.where('id').equals(id).count() - this.historyLimit;
    if (excess <= 0) return;
    const oldest = await this.db.history.where('[id+revision]').between([id, MIN_KEY], [id, MAX_KEY]).limit(excess).primaryKeys();
    await this.db.history.bulkDelete(oldest);
  }
  /** Newest first, without the project bodies. Pass the last listed revision as `before` to read the next page. */
  async revisions(id: string, options: { limit?: number; before?: number } = {}): Promise<RevisionInfo[]> {
    const range = options.before === undefined ? this.revisionRange(id) : this.db.history.where('[id+revision+savedAt]').between([id, MIN_KEY, MIN_KEY], [id, options.before, MIN_KEY]);
    const keys = await range.reverse().limit(options.limit ?? 20).keys() as unknown as [string, number, string][];
    return keys.map(([rowId, revision, savedAt]) => ({ id: rowId, revision, savedAt }));
  }
  async revisionCount(id: string) { return this.db.history.where('id').equals(id).count(); }
  async restore(id: string, revision: number, expectedRevision: number) {
    const old = await this.db.history.get([id, revision]);
    if (!old) throw new Error('履歴が見つかりません');
    return this.save(parseSnapshot(old.snapshot), expectedRevision, { keepHistory: true });
  }
}

import type { Snapshot } from '../domain/schema';
import { ConflictError, ProjectRepository } from './database';
export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';
/** Single writer. Changes arriving during an in-flight save remain pending. */
export class Autosave {
  private pending?: Snapshot;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  status: SaveStatus = 'saved';
  /** Another tab saved this project after this tab last loaded or saved it, so saving here would overwrite that work. */
  conflict = false;
  private keepHistory = false;
  constructor(private repo: ProjectRepository, public revision: number, private notify: (status: SaveStatus, error?: string) => void, private delay = 500) {}
  private set(status: SaveStatus, error?: string) { this.status = status; this.notify(status, error); }
  get dirty() { return !!this.pending || !!this.running; }
  enqueue(snapshot: Snapshot) { this.pending = structuredClone(snapshot); clearTimeout(this.timer); this.set('pending'); this.timer = setTimeout(() => { void this.flush(); }, this.delay); }
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    this.running = this.drain();
    try { await this.running; } finally { this.running = undefined; }
  }
  private async drain() {
    while (this.pending) {
      const candidate = this.pending; this.pending = undefined; this.set('saving');
      try { const saved = await this.repo.save(candidate, this.revision, { keepHistory: this.keepHistory }); this.revision = saved.revision; this.keepHistory = false; this.conflict = false; }
      catch (error) { this.pending ??= candidate; this.conflict = error instanceof ConflictError; this.set('error', error instanceof Error ? error.message : '保存に失敗しました'); return; }
    }
    this.set('saved');
  }
  /**
   * Resolves a conflict in favour of this tab: saves the pending changes over the newer save from the other tab.
   * The replaced state always goes to the history, so the other tab's work can still be restored from there.
   */
  async overwrite(): Promise<void> {
    const candidate = this.pending; if (!candidate || this.running) return this.flush();
    this.revision = (await this.repo.load(candidate.project.id))?.revision ?? 0;
    this.keepHistory = true;
    return this.flush();
  }
  /** Drops the unsaved changes, e.g. before loading the other tab's newer save. */
  discard() { clearTimeout(this.timer); this.pending = undefined; this.conflict = false; }
}

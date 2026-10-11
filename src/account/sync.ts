import type { Transaction } from 'dexie';
import { ensureInitialized, type LifeDB } from '../storage/db';
import { accountJSON, AccountRequestError } from './http';
import { ACCOUNT_RESTORE_TRANSACTION, readAccountSnapshot, restoreAccountSnapshot, snapshotDigest, validateAccountDocument, validateAccountSnapshot, type AccountDocument } from './snapshot';
export type SyncStatus = 'loading' | 'saved' | 'saving' | 'offline' | 'conflict' | 'expired';
export interface SyncView { status: SyncStatus; updatedAt: string | null; revision: number }
export class AccountSync {
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private busy: Promise<void> | undefined;
  private changed = false;
  private needsReconcile = true;
  private observed = new WeakSet<Transaction>();
  private removers: (() => void)[] = [];
  private view: SyncView = { status: 'loading', updatedAt: null, revision: 0 };
  constructor(readonly database: LifeDB, private notify: (view: SyncView) => void) {}
  private report(status: SyncStatus, extra: Partial<SyncView> = {}) { this.view = { ...this.view, ...extra, status }; if (!this.stopped) this.notify(this.view); }
  async start() {
    try { await this.reconcile(); }
    catch (cause) {
      if (!await this.database.meta.get('singleton')) throw cause;
      this.failure(cause);
    }
    if (this.stopped) return;
    this.watch();
    if (this.changed && this.view.status !== 'conflict') await this.flush();
    window.addEventListener('online', this.online);
    window.addEventListener('beforeunload', this.beforeUnload);
  }
  private async reconcile() {
    const remote = await accountJSON<AccountDocument>('/api/account/data');
    if (this.stopped) return;
    validateAccountDocument(remote, this.database);
    const hasLocal = Boolean(await this.database.meta.get('singleton'));
    const state = await this.database.accountSync.get('state');
    if (remote.snapshot) {
      const localDigest = hasLocal ? await snapshotDigest(await readAccountSnapshot(this.database)) : '';
      const digest = await snapshotDigest(remote.snapshot);
      if (hasLocal && localDigest === digest) {
        await this.database.accountSync.put({ id: 'state', revision: remote.revision, digest, updatedAt: remote.updatedAt });
        this.changed = false;
        this.report('saved', { revision: remote.revision, updatedAt: remote.updatedAt });
      } else if (!hasLocal || (state && localDigest === state.digest)) {
        const restored = await restoreAccountSnapshot(this.database, remote.snapshot, { revision: remote.revision, digest, updatedAt: remote.updatedAt }, localDigest);
        if (!restored) { this.changed = true; this.needsReconcile = false; this.report('conflict'); return; }
        this.changed = false;
        this.report('saved', { revision: remote.revision, updatedAt: remote.updatedAt });
      } else if (!state || state.revision !== remote.revision) {
        this.changed = true;
        this.report('conflict', { revision: remote.revision, updatedAt: remote.updatedAt });
      } else { this.changed = true; this.report('saving'); }
    } else {
      await ensureInitialized(this.database);
      this.changed = true;
      if (state && state.revision > 0) this.report('conflict', { revision: remote.revision, updatedAt: remote.updatedAt });
    }
    this.needsReconcile = false;
  }
  private beforeUnload = (event: BeforeUnloadEvent) => {
    if (this.changed || this.busy || ['offline', 'conflict', 'expired'].includes(this.view.status)) { event.preventDefault(); event.returnValue = ''; }
  };
  private online = () => { void this.flush(); };
  private watch() {
    const self = this;
    function observe(transaction: Transaction) {
      if (Reflect.get(transaction, ACCOUNT_RESTORE_TRANSACTION) || self.observed.has(transaction)) return;
      self.observed.add(transaction);
      transaction.on('complete', () => { if (!self.stopped) self.schedule(); });
    }
    for (const table of this.database.tables.filter(table => table.name !== 'accountSync')) {
      const creating = (_key: unknown, _object: unknown, transaction: Transaction) => observe(transaction);
      const updating = (_mods: unknown, _key: unknown, _object: unknown, transaction: Transaction) => observe(transaction);
      const deleting = (_key: unknown, _object: unknown, transaction: Transaction) => observe(transaction);
      table.hook('creating', creating); table.hook('updating', updating); table.hook('deleting', deleting);
      this.removers.push(() => { table.hook('creating').unsubscribe(creating); table.hook('updating').unsubscribe(updating); table.hook('deleting').unsubscribe(deleting); });
    }
  }
  private schedule() {
    this.changed = true;
    if (this.stopped || this.view.status === 'conflict' || this.view.status === 'expired') return;
    this.report('saving');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, 900);
  }
  private failure(cause: unknown) {
    this.needsReconcile = true;
    this.report(cause instanceof AccountRequestError && cause.status === 409 ? 'conflict' : cause instanceof AccountRequestError && cause.status === 401 ? 'expired' : 'offline');
  }
  async flush() {
    clearTimeout(this.timer);
    if (this.stopped || this.view.status === 'conflict' || this.view.status === 'expired') return;
    if (this.busy) { await this.busy; return; }
    this.busy = (async () => {
      try {
        if (this.needsReconcile) await this.reconcile();
        if (!this.stopped && this.view.status !== 'conflict' && this.view.status !== 'expired') await this.upload();
      } catch (cause) { this.changed = true; this.failure(cause); }
    })();
    try { await this.busy; } finally { this.busy = undefined; }
    if (this.changed && this.view.status === 'saved') await this.flush();
  }
  private async upload() {
    this.report('saving');
    this.changed = false;
    try {
      const snapshot = await readAccountSnapshot(this.database);
      validateAccountSnapshot(snapshot, this.database);
      const digest = await snapshotDigest(snapshot);
      const state = await this.database.accountSync.get('state');
      if (state?.digest === digest) { this.report('saved', { revision: state.revision, updatedAt: state.updatedAt }); return; }
      if (this.stopped) return;
      const result = await accountJSON<AccountDocument>('/api/account/data', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseRevision: state?.revision ?? 0, snapshot }) });
      validateAccountDocument(result, this.database);
      if (result.revision !== (state?.revision ?? 0) + 1 || !result.snapshot || await snapshotDigest(result.snapshot) !== digest) throw new Error('Invalid account save acknowledgement');
      await this.database.accountSync.put({ id: 'state', revision: result.revision, digest, updatedAt: result.updatedAt });
      this.report('saved', { revision: result.revision, updatedAt: result.updatedAt });
    } catch (cause) { this.changed = true; this.failure(cause); }
  }
  async resolveConflict(choice: 'cloud' | 'local') {
    if (this.busy) await this.busy;
    if (this.stopped) return;
    const remote = await accountJSON<AccountDocument>('/api/account/data');
    if (this.stopped) return;
    validateAccountDocument(remote, this.database);
    this.needsReconcile = false;
    if (choice === 'cloud') {
      if (!remote.snapshot) throw new Error('No account data');
      await restoreAccountSnapshot(this.database, remote.snapshot, { revision: remote.revision, digest: await snapshotDigest(remote.snapshot), updatedAt: remote.updatedAt }); this.changed = false;
      this.report('saved', { revision: remote.revision, updatedAt: remote.updatedAt });
    } else {
      await this.database.accountSync.put({ id: 'state', revision: remote.revision, digest: '', updatedAt: remote.updatedAt });
      this.report('saving');
      await this.flush();
    }
  }
  get status() { return this.view.status; }
  stop() { this.stopped = true; clearTimeout(this.timer); this.removers.forEach(remove => remove()); window.removeEventListener('online', this.online); window.removeEventListener('beforeunload', this.beforeUnload); }
}

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export type OperationKind = 'goal' | 'room' | 'future' | 'life' | 'daily' | 'daily-correction';
export interface Operation {
  id: string; kind: OperationKind; fingerprint: string; createdAt: number;
  status: 'running' | 'completed' | 'failed' | 'unknown';
  result?: unknown; error?: string; acknowledged?: boolean;
}

type MaybePromise<T> = T | Promise<T>;
export type OperationReservation =
  | { state: 'created' | 'existing'; operation: Operation }
  | { state: 'conflict' | 'limit'; error?: string };
export type OperationOutcome = { status: 'completed'; result: unknown } | { status: 'failed'; error: string };
export interface OperationRepository {
  get(id: string): MaybePromise<Operation | undefined>;
  reserve(operation: Operation, maxPending: number): MaybePromise<OperationReservation>;
  complete(id: string, outcome: OperationOutcome): MaybePromise<void>;
  ack(id: string, discard: boolean): MaybePromise<boolean>;
}

/** Synchronous reservations keep one local server from starting the same paid request twice. */
export class LocalOperationRepository implements OperationRepository {
  constructor(protected readonly records: Map<string, Operation> = new Map()) {}
  get(id: string) { return this.records.get(id); }
  reserve(operation: Operation, maxPending: number): OperationReservation {
    const previous = this.records.get(operation.id);
    if (previous) return previous.kind !== operation.kind || previous.fingerprint !== operation.fingerprint
      ? { state: 'conflict' } : { state: 'existing', operation: previous };
    const pending = [...this.records.values()].filter((entry) => !entry.acknowledged && ['running', 'unknown'].includes(entry.status)).length;
    if (pending >= maxPending) return { state: 'limit' };
    this.records.set(operation.id, { ...operation });
    return { state: 'created', operation };
  }
  complete(id: string, outcome: OperationOutcome) {
    const current = this.records.get(id);
    if (!current || !['running', 'unknown'].includes(current.status)) return;
    this.records.set(id, { ...current, ...outcome,
      error: outcome.status === 'failed' ? outcome.error : undefined,
      result: outcome.status === 'completed' && !current.acknowledged ? outcome.result : undefined });
  }
  ack(id: string, discard: boolean) {
    const current = this.records.get(id);
    if (!current || (current.status !== 'completed' && !discard)) return false;
    this.records.set(id, { ...current, result: undefined, acknowledged: true });
    return true;
  }
}

/** One application-wide payload budget, shared by isolated account repositories. */
export class TransientResultBudget {
  private readonly retained = new Map<object, { expiresAt: number; bytes: number; timer: ReturnType<typeof setTimeout>; expire: () => void }>();
  private resultBytes = 0;
  constructor(private readonly maxBytes = 64 * 1024 * 1024, private readonly now: () => number = Date.now) {}
  release(key: object) {
    const retained = this.retained.get(key);
    if (!retained) return;
    clearTimeout(retained.timer);
    this.resultBytes -= retained.bytes;
    this.retained.delete(key);
  }
  prune() {
    for (const retained of this.retained.values()) if (retained.expiresAt <= this.now()) retained.expire();
  }
  keep(key: object, bytes: number, ttlMs: number, expire: () => void) {
    this.prune();
    const timer = setTimeout(expire, ttlMs);
    timer.unref?.();
    this.retained.set(key, { expiresAt: this.now() + ttlMs, bytes, timer, expire });
    this.resultBytes += bytes;
    while (this.resultBytes > this.maxBytes && this.retained.size) this.retained.values().next().value!.expire();
  }
}

/** Server memory holds only temporary AI results; player records remain in their browser. */
export class TransientOperationRepository extends LocalOperationRepository {
  private readonly retained = new Map<string, object>();
  private readonly ttlMs: number;
  private readonly budget: TransientResultBudget;
  constructor(options: { ttlMs?: number; maxResultBytes?: number; now?: () => number; budget?: TransientResultBudget } = {}) {
    super();
    this.ttlMs = options.ttlMs ?? 60 * 60 * 1000;
    this.budget = options.budget ?? new TransientResultBudget(options.maxResultBytes, options.now);
  }
  private release(id: string) {
    const retained = this.retained.get(id);
    if (!retained) return;
    this.budget.release(retained);
    this.retained.delete(id);
  }
  private expire(id: string) {
    this.release(id);
    const operation = this.records.get(id);
    if (!operation || operation.result === undefined) return;
    // Keep the operation ID/fingerprint for this process lifetime. Repeating that ID cannot bill again.
    this.records.set(id, { ...operation, result: undefined, status: 'unknown', acknowledged: true,
      error: 'AI 结果已离开临时缓存，无法确认原结果。没有自动再次生成。' });
  }
  override get(id: string) { this.budget.prune(); return super.get(id); }
  override reserve(operation: Operation, maxPending: number) {
    this.budget.prune();
    return super.reserve(operation, maxPending);
  }
  override complete(id: string, outcome: OperationOutcome) {
    const previous = this.records.get(id);
    if (!previous || !['running', 'unknown'].includes(previous.status) || (previous.status === 'unknown' && previous.acknowledged)) return;
    super.complete(id, outcome);
    const operation = this.records.get(id)!;
    if (operation.result === undefined) return;
    const bytes = Buffer.byteLength(JSON.stringify(operation.result), 'utf8');
    const key = {};
    this.retained.set(id, key);
    this.budget.keep(key, bytes, this.ttlMs, () => this.expire(id));
  }
  override ack(id: string, discard: boolean) {
    this.budget.prune();
    const acknowledged = super.ack(id, discard);
    if (acknowledged) this.release(id);
    return acknowledged;
  }
}

/** Single local server writer. Atomic replacements keep completed results recoverable. */
export class PersistentOperationStore extends Map<string, Operation> {
  constructor(private readonly directory: string) {
    super();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(directory).filter((name) => name.endsWith('.operation.json'))) {
      try {
        const record = JSON.parse(readFileSync(join(directory, name), 'utf8')) as Operation & { hasResult?: boolean };
        if (!/^[0-9a-f-]{16,64}$/i.test(record.id)) continue;
        if (record.hasResult) {
          try { record.result = JSON.parse(readFileSync(this.path(record.id, 'result'), 'utf8')); }
          catch { record.status = 'unknown'; record.error = '原任务结果文件暂不可读。没有自动再次生成。'; }
        }
        delete record.hasResult;
        if (record.status === 'running') {
          record.status = 'unknown';
          record.error = '服务在处理时重启，原请求结果尚未确认。没有自动再次生成。';
        }
        this.set(record.id, record);
      } catch { /* A corrupt unrelated file cannot invent a completed operation. */ }
    }
  }
  private path(id: string, kind: 'operation' | 'result') { return join(this.directory, `${id}.${kind}.json`); }
  private atomic(path: string, value: unknown) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
    renameSync(temporary, path);
  }
  override set(id: string, record: Operation) {
    if (!/^[0-9a-f-]{16,64}$/i.test(id)) throw new Error('无效任务编号。');
    const { result, ...metadata } = record;
    if (result !== undefined) this.atomic(this.path(id, 'result'), result);
    this.atomic(this.path(id, 'operation'), { ...metadata, hasResult: result !== undefined });
    if (result === undefined) rmSync(this.path(id, 'result'), { force: true });
    return super.set(id, record);
  }
  override delete(id: string) {
    rmSync(this.path(id, 'operation'), { force: true });
    rmSync(this.path(id, 'result'), { force: true });
    return super.delete(id);
  }
}

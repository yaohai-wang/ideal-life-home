import type { DurableObjectState } from '@cloudflare/workers-types';
import { DurableObject } from 'cloudflare:workers';
import type { Operation, OperationOutcome, OperationReservation } from '../server/operation-store';
import type { Usage } from './ai';

export interface StateEnv { LIFE_ENV: string }
type StoredOperation = { scope: string; id: string; fingerprint: string; created: number; data: string };
const HOUR = 3_600_000;

/** One independently provisioned SQLite coordinator per environment, not per browser. */
export class LifeState extends DurableObject<StateEnv> {
  constructor(ctx: DurableObjectState, env: StateEnv) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS operations (scope TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(scope,id));
      CREATE INDEX IF NOT EXISTS operations_fingerprint ON operations(scope,fingerprint,created);
      CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS auth (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, model TEXT NOT NULL, calls INTEGER NOT NULL, failures INTEGER NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, missing_usage INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL, PRIMARY KEY(day,model));`);
  }
  private counter(key: string) { return this.ctx.storage.sql.exec<{ value: number }>('SELECT value FROM counters WHERE key=?', key).toArray()[0]?.value ?? 0; }
  private increment(key: string, amount = 1) { this.ctx.storage.sql.exec('INSERT INTO counters VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=value+excluded.value', key, amount); }
  async reserve(scope: string, ipHash: string, operation: Operation): Promise<OperationReservation> {
    const result = this.ctx.storage.transactionSync((): OperationReservation => {
      const previous = this.get(scope, operation.id);
      if (previous) return previous.kind !== operation.kind || previous.fingerprint !== operation.fingerprint ? { state: 'conflict' } : { state: 'existing', operation: previous };
      const now = Date.now(), day = new Date(now).toISOString().slice(0, 10), minute = Math.floor(now / 60_000);
      const sql = this.ctx.storage.sql;
      const duplicate = sql.exec<StoredOperation>('SELECT * FROM operations WHERE scope=? AND fingerprint=? AND created>? LIMIT 1', scope, operation.fingerprint, now - 60_000).toArray()[0];
      if (duplicate) return { state: 'limit', error: '相同内容刚刚提交过，请查看原任务结果。' };
      const cost = operation.kind === 'room' ? 1500 : 500;
      const budget = this.env.LIFE_ENV === 'production' ? 6000 : 2000;
      if (this.counter(`day:${day}:budget`) + cost > budget) return { state: 'limit', error: '今天的 AI 试运行预算已用完，请明天再试。其他功能不受影响。' };
      if (this.counter(`day:${day}:ip:${ipHash}`) >= 6 || this.counter(`minute:${minute}:ip:${ipHash}`) >= 2) return { state: 'limit', error: 'AI 请求较频繁，请稍后再试。' };
      this.increment(`day:${day}:budget`, cost);
      this.increment(`day:${day}:ip:${ipHash}`);
      this.increment(`minute:${minute}:ip:${ipHash}`);
      sql.exec('INSERT INTO operations VALUES(?,?,?,?,?)', scope, operation.id, operation.fingerprint, now, JSON.stringify(operation));
      return { state: 'created', operation };
    });
    if (result.state === 'created' && await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + HOUR);
    return result;
  }
  get(scope: string, id: string): Operation | undefined {
    const row = this.ctx.storage.sql.exec<StoredOperation>('SELECT * FROM operations WHERE scope=? AND id=?', scope, id).toArray()[0];
    if (!row) return undefined;
    const value = JSON.parse(row.data) as Operation;
    if ((value.status === 'running' && Date.now() - row.created > 60_000) || (value.result !== undefined && Date.now() - row.created > HOUR)) {
      value.status = 'unknown'; value.result = undefined;
      value.error = '原任务已中断或结果缓存已过期，没有自动再次生成。请保留原记录并手动决定是否重试。';
      this.write(scope, value);
    }
    return value;
  }
  private write(scope: string, operation: Operation) { this.ctx.storage.sql.exec('UPDATE operations SET data=? WHERE scope=? AND id=?', JSON.stringify(operation), scope, operation.id); }
  complete(scope: string, id: string, outcome: OperationOutcome) {
    const current = this.get(scope, id);
    if (!current || current.status !== 'running') return;
    this.write(scope, { ...current, ...outcome, result: outcome.status === 'completed' && !current.acknowledged ? outcome.result : undefined });
  }
  ack(scope: string, id: string, discard: boolean) {
    const current = this.get(scope, id);
    if (!current || (current.status !== 'completed' && !discard)) return false;
    this.write(scope, { ...current, result: undefined, acknowledged: true });
    return true;
  }
  recordUsage(value: Usage) {
    const day = new Date().toISOString().slice(0, 10);
    this.ctx.storage.sql.exec(`INSERT INTO usage VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(day,model) DO UPDATE SET
      calls=calls+1, failures=failures+excluded.failures, input_tokens=input_tokens+excluded.input_tokens,
      output_tokens=output_tokens+excluded.output_tokens, missing_usage=missing_usage+excluded.missing_usage, elapsed_ms=elapsed_ms+excluded.elapsed_ms`,
    day, value.model, 1, value.ok ? 0 : 1, value.inputTokens ?? 0, value.outputTokens ?? 0, value.inputTokens === undefined || value.outputTokens === undefined ? 1 : 0, value.elapsedMs);
  }
  // RPC methods are only reachable through a server binding; no HTTP statistics endpoint.
  usageSummary() { return this.ctx.storage.sql.exec('SELECT * FROM usage ORDER BY day DESC LIMIT 60').toArray(); }
  authRead(key: string): unknown | null {
    const row = this.ctx.storage.sql.exec<{ value: string; expires: number }>('SELECT value,expires FROM auth WHERE key=?', key).toArray()[0];
    if (!row || row.expires <= Date.now()) return null;
    return JSON.parse(row.value);
  }
  async authWrite(key: string, value: unknown, expires: number) {
    this.ctx.storage.sql.exec('INSERT INTO auth VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires=excluded.expires', key, JSON.stringify(value), expires);
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + HOUR);
  }
  authDelete(key: string) { this.ctx.storage.sql.exec('DELETE FROM auth WHERE key=?', key); }
  authConsume(key: string) { return this.ctx.storage.transactionSync(() => { const value = this.authRead(key); this.authDelete(key); return value; }); }
  async alarm() {
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10), minute = Math.floor(now / 60_000);
    this.ctx.storage.sql.exec('DELETE FROM auth WHERE expires<=?', now);
    this.ctx.storage.sql.exec("DELETE FROM counters WHERE (key LIKE 'day:%' AND key NOT LIKE ?) OR (key LIKE 'minute:%' AND key NOT LIKE ?)", `day:${day}:%`, `minute:${minute}:%`);
    this.ctx.storage.sql.exec('DELETE FROM usage WHERE day<?', new Date(now - 30 * 24 * HOUR).toISOString().slice(0, 10));
    // Keep small ID/fingerprint tombstones, so an old retry cannot silently bill again.
    this.ctx.storage.sql.exec(`UPDATE operations SET data=json_set(json_remove(data,'$.result'),'$.status','unknown','$.error','AI 结果缓存已过期，没有自动再次生成。') WHERE created<? AND (json_type(data,'$.result') IS NOT NULL OR json_extract(data,'$.status')='running')`, now - HOUR);
    await this.ctx.storage.setAlarm(now + HOUR);
  }
}

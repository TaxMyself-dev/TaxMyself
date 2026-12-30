import { pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
import { EmailMessage } from './email-provider';

/** Bounded process-local MIME cache. Also bounds derived link data. No authorization results are cached. */
export class EmailMessageCache<T = EmailMessage> {
  // Run reset clears both message bodies and derived link sources.
  private static readonly instances = new Set<{ clearScope(prefix: string): void }>();
  static clearRun(runId: string) {
    const prefix='@pipeline:'+runId+':';
    for (const cache of this.instances) cache.clearScope(prefix);
  }
  clearScope(prefix: string) {
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.remove(key);
    for (const key of this.pending.keys()) if (key.startsWith(prefix)) this.pending.delete(key);
  }
  private readonly entries = new Map<string, { value: T; bytes: number; expires: number }>();
  private readonly pending = new Map<string, Promise<T>>();
  private bytes = 0;
  readonly stats = { hits: 0, misses: 0, coalesced: 0, evictions: 0 };
  constructor(private readonly ttlMs = 120_000, private readonly maxEntries = 64,
    private readonly maxBytes = 16 * 1024 * 1024, private readonly now = () => Date.now()) { EmailMessageCache.instances.add(this); }

  async get(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
    key = this.scopedKey(key);
    this.prune();
    if (fresh) this.remove(key);
    const cached = this.entries.get(key);
    if (!fresh && cached) {
      this.stats.hits++;
      this.entries.delete(key); this.entries.set(key, cached);
      return structuredClone(cached.value);
    }
    const running = this.pending.get(key);
    if (running) { this.stats.coalesced++; return structuredClone(await running); }
    this.stats.misses++;
    const operation = load().then(value => {
      this.store(key, value);
      return value;
    });
    // Bound pending bookkeeping too; excess independent requests still work normally.
    if (this.pending.size < this.maxEntries) this.pending.set(key, operation);
    try { return structuredClone(await operation); }
    finally { if (this.pending.get(key) === operation) this.pending.delete(key); }
  }
  peek(key: string): T | undefined {
    const scoped = this.scopedKey(key);
    const entry = this.entries.get(scoped);
    if (!entry) return;
    if (entry.expires <= this.now()) {
      this.remove(scoped);
      return;
    }
    return structuredClone(entry.value);
  }
  take(key: string): T | undefined {
    const result = this.peek(key);
    this.remove(this.scopedKey(key));
    return result;
  }
  remember(key: string, value: T) {
    key = this.scopedKey(key);
    this.prune();
    if (!this.entries.has(key) && !this.pending.has(key)) this.store(key, value);
  }
  private scopedKey(key: string) {
    const runId = pipelineTrace.getStore()?.runId;
    return runId ? '@pipeline:' + runId + ':' + key : key;
  }
  private store(key: string, value: T) {
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > Math.min(this.maxBytes, 1024 * 1024)) return;
    this.remove(key);
    while (this.entries.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
      this.remove(this.entries.keys().next().value!);
      this.stats.evictions++;
    }
    this.entries.set(key, { value: structuredClone(value), bytes, expires: this.now() + this.ttlMs });
    this.bytes += bytes;
  }
  private prune() { for (const [key, entry] of this.entries) if (entry.expires <= this.now()) this.remove(key); }
  private remove(key: string) { const entry = this.entries.get(key); if (entry) this.bytes -= entry.bytes; this.entries.delete(key); }
}

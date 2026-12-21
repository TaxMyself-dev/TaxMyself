import { pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
import { EmailMessage } from './email-provider';

/** Bounded process-local MIME cache. No attachment downloads or credentials are cached. */
export class EmailMessageCache {
  // Providers own two process-lifetime caches. New run IDs also isolate caches on other instances.
  private static readonly instances = new Set<EmailMessageCache>();
  static clearRun(runId: string) {
    const prefix='@pipeline:'+runId+':';
    for (const cache of this.instances) {
      for (const key of cache.entries.keys()) if(key.startsWith(prefix))cache.remove(key);
      for (const key of cache.pending.keys()) if(key.startsWith(prefix))cache.pending.delete(key);
    }
  }
  private readonly entries = new Map<string, { value: EmailMessage; bytes: number; expires: number }>();
  private readonly pending = new Map<string, Promise<EmailMessage>>();
  private bytes = 0;
  readonly stats = { hits: 0, misses: 0, coalesced: 0, evictions: 0 };
  constructor(private readonly ttlMs = 120_000, private readonly maxEntries = 64,
    private readonly maxBytes = 16 * 1024 * 1024, private readonly now = () => Date.now()) { EmailMessageCache.instances.add(this); }

  async get(key: string, load: () => Promise<EmailMessage>, fresh = false): Promise<EmailMessage> {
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
  remember(key: string, value: EmailMessage) {
    key = this.scopedKey(key);
    this.prune();
    if (!this.entries.has(key) && !this.pending.has(key)) this.store(key, value);
  }
  private scopedKey(key: string) {
    const runId = pipelineTrace.getStore()?.runId;
    return runId ? '@pipeline:' + runId + ':' + key : key;
  }
  private store(key: string, value: EmailMessage) {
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

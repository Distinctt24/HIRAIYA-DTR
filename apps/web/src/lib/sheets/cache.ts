import { SHEET_TABS } from "@hiraiya/core";
import type { BatchUpdateValueRange, SheetsTransport } from "./client";

export interface CachedSheetsOptions {
  /** Cache TTL in milliseconds (default 5000ms). */
  readonly ttlMs?: number;
  /** Tabs that MUST NEVER be cached (default: Interns for live RBAC consistency). */
  readonly nonCacheableTabs?: readonly string[];
  /** Injectable clock for deterministic expiration testing. */
  readonly nowMs?: () => number;
}

function extractTabFromRange(range: string): string {
  const bang = range.indexOf("!");
  const raw = bang >= 0 ? range.slice(0, bang) : range;
  return raw.replace(/^'|'$/g, "");
}

/**
 * Single-writer write-invalidated per-tab read cache decorator for SheetsTransport.
 *
 * Guarantees:
 * 1. Authorization-sensitive tabs (`Interns` by default) ALWAYS bypass the cache
 *    so disabled accounts, role changes, and supervisor reassignments take effect immediately.
 * 2. Per-tab monotonic generation counters prevent stale in-flight reads that started
 *    before a write from repopulating the cache after invalidation.
 * 3. Conservative invalidation runs BOTH before and in `finally` after every write,
 *    so failed or ambiguous writes never leave stale cached state.
 * 4. Single-writer limitation: assumes ONE authoritative backend writer process and
 *    no unauthorized manual spreadsheet edits during active operations.
 */
export class CachedSheetsTransport implements SheetsTransport {
  private readonly cache = new Map<string, { rows: string[][]; expiresAt: number }>();
  private readonly inFlight = new Map<string, { version: number; promise: Promise<string[][]> }>();
  private readonly tabVersions = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly nonCacheableTabs: ReadonlySet<string>;
  private readonly nowMs: () => number;

  constructor(
    private readonly inner: SheetsTransport,
    options: CachedSheetsOptions = {},
  ) {
    this.ttlMs = options.ttlMs ?? 5000;
    this.nonCacheableTabs = new Set(options.nonCacheableTabs ?? [SHEET_TABS.INTERNS]);
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  private getTabVersion(tab: string): number {
    return this.tabVersions.get(tab) ?? 0;
  }

  private invalidateTab(range: string): void {
    const tab = extractTabFromRange(range);
    this.tabVersions.set(tab, this.getTabVersion(tab) + 1);
    for (const key of this.cache.keys()) {
      if (extractTabFromRange(key) === tab) {
        this.cache.delete(key);
      }
    }
    for (const key of this.inFlight.keys()) {
      if (extractTabFromRange(key) === tab) {
        this.inFlight.delete(key);
      }
    }
  }

  public async getValues(range: string): Promise<string[][]> {
    const tab = extractTabFromRange(range);
    if (this.nonCacheableTabs.has(tab)) {
      return this.inner.getValues(range);
    }

    if (this.ttlMs > 0) {
      const now = this.nowMs();
      const cached = this.cache.get(range);
      if (cached && cached.expiresAt > now) {
        return cached.rows.map((r) => [...r]);
      }
    }

    const startVersion = this.getTabVersion(tab);
    const existing = this.inFlight.get(range);
    if (existing && existing.version === startVersion) {
      const rows = await existing.promise;
      return rows.map((r) => [...r]);
    }

    const promise = this.inner.getValues(range);
    this.inFlight.set(range, { version: startVersion, promise });

    try {
      const rows = await promise;
      // Only populate cross-request cache when ttlMs > 0 and no write invalidated this tab
      if (this.ttlMs > 0 && this.getTabVersion(tab) === startVersion) {
        this.cache.set(range, {
          rows: rows.map((r) => [...r]),
          expiresAt: this.nowMs() + this.ttlMs,
        });
      }
      return rows.map((r) => [...r]);
    } finally {
      if (this.inFlight.get(range)?.promise === promise) {
        this.inFlight.delete(range);
      }
    }
  }

  public async appendRow(range: string, row: string[]): Promise<void> {
    this.invalidateTab(range);
    try {
      await this.inner.appendRow(range, row);
    } finally {
      this.invalidateTab(range);
    }
  }

  public async updateRow(range: string, row: string[]): Promise<void> {
    this.invalidateTab(range);
    try {
      await this.inner.updateRow(range, row);
    } finally {
      this.invalidateTab(range);
    }
  }

  public async batchUpdateValues(data: readonly BatchUpdateValueRange[]): Promise<void> {
    if (data.length === 0) return;
    for (const d of data) this.invalidateTab(d.range);
    try {
      await this.inner.batchUpdateValues(data);
    } finally {
      for (const d of data) this.invalidateTab(d.range);
    }
  }

  public async clearRange(range: string): Promise<void> {
    this.invalidateTab(range);
    try {
      await this.inner.clearRange(range);
    } finally {
      this.invalidateTab(range);
    }
  }
}

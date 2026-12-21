import type { WriteLockManager } from "@hiraiya/core";

/**
 * Single-Instance In-Process Asynchronous Write Lock Manager.
 *
 * IMPORTANT DEPLOYMENT ASSUMPTION & LIMITATION:
 * This mutex serializes concurrent async operations ONLY within a single running
 * Node.js backend process. It does NOT provide distributed locking across multiple
 * horizontally scaled backend instances.
 *
 * Lock Scopes:
 * - `withInternLock(internId)`: Serializes attendance mutations for one intern while
 *   allowing unrelated interns to proceed concurrently.
 * - `withNamedLock(lockName)`: Serializes shared spreadsheet tab mutations (such as
 *   `tab:daily_summary` during recalculation) without blocking unrelated interns'
 *   session writes.
 * - `withGlobalLock()`: Drains all active per-intern and named locks for workbook-wide
 *   mutations (e.g., Holidays updates).
 */
export class InProcessWriteLockManager implements WriteLockManager {
  private readonly keyedChains = new Map<string, Promise<void>>();
  private globalChain: Promise<void> = Promise.resolve();

  private async withKeyedLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    await this.globalChain;

    const previous = this.keyedChains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const tail = previous.then(() => gate);
    this.keyedChains.set(key, tail);

    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.keyedChains.get(key) === tail) {
        this.keyedChains.delete(key);
      }
    }
  }

  public async withInternLock<T>(internId: string, operation: () => Promise<T>): Promise<T> {
    return this.withKeyedLock(`intern:${internId}`, operation);
  }

  public async withNamedLock<T>(lockName: string, operation: () => Promise<T>): Promise<T> {
    return this.withKeyedLock(`named:${lockName}`, operation);
  }

  public async withGlobalLock<T>(operation: () => Promise<T>): Promise<T> {
    const previousGlobal = this.globalChain;
    let releaseGlobal!: () => void;
    const globalGate = new Promise<void>((resolve) => {
      releaseGlobal = resolve;
    });
    this.globalChain = previousGlobal.then(() => globalGate);

    await previousGlobal;
    await Promise.all([...this.keyedChains.values()]);

    try {
      return await operation();
    } finally {
      releaseGlobal();
    }
  }
}

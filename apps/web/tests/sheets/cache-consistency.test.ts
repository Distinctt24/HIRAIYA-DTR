import { describe, expect, it, vi } from "vitest";
import { SHEET_TABS } from "@hiraiya/core";
import { CachedSheetsTransport, type SheetsTransport } from "@/lib/sheets";

describe("CachedSheetsTransport Consistency, Race Guard & Auth Bypass", () => {
  it("always bypasses cache for authorization-sensitive Interns tab (disabled/role/reassignment immediate)", async () => {
    let readCount = 0;
    let currentStatus = "ACTIVE";

    const inner: SheetsTransport = {
      getValues: vi.fn(async () => {
        readCount += 1;
        return [["intern_id", "status"], ["INT-001", currentStatus]];
      }),
      appendRow: vi.fn(async () => {}),
      updateRow: vi.fn(async () => {}),
      batchUpdateValues: vi.fn(async () => {}),
      clearRange: vi.fn(async () => {}),
    };

    const cached = new CachedSheetsTransport(inner, { ttlMs: 5000 });

    const r1 = await cached.getValues(`'${SHEET_TABS.INTERNS}'!A:P`);
    expect(r1[1]?.[1]).toBe("ACTIVE");

    // Simulate out-of-band disable/reassignment in Sheets — must reflect immediately with 0 stale window
    currentStatus = "INACTIVE";
    const r2 = await cached.getValues(`'${SHEET_TABS.INTERNS}'!A:P`);
    expect(r2[1]?.[1]).toBe("INACTIVE");
    expect(readCount).toBe(2);
  });

  it("caches non-auth tabs, invalidates immediately on successful or failed writes, and expires after TTL", async () => {
    let clock = 1000;
    let version = 1;
    const inner: SheetsTransport = {
      getValues: vi.fn(async () => [["h"], [`v${version}`]]),
      appendRow: vi.fn(async () => {
        version += 1;
      }),
      updateRow: vi.fn(async () => {
        version += 1;
        throw new Error("Ambiguous network failure after remote write");
      }),
      batchUpdateValues: vi.fn(async () => {}),
      clearRange: vi.fn(async () => {}),
    };

    const cached = new CachedSheetsTransport(inner, { ttlMs: 5000, nowMs: () => clock });
    const range = `'${SHEET_TABS.ATTENDANCE_SESSIONS}'!A:Q`;

    // First read populates cache; second read hits cache
    expect((await cached.getValues(range))[1]?.[0]).toBe("v1");
    expect((await cached.getValues(range))[1]?.[0]).toBe("v1");
    expect(inner.getValues).toHaveBeenCalledTimes(1);

    // Successful write immediately invalidates cache
    await cached.appendRow(range, ["row"]);
    expect((await cached.getValues(range))[1]?.[0]).toBe("v2");
    expect(inner.getValues).toHaveBeenCalledTimes(2);

    // Failed/ambiguous write conservatively invalidates cache too!
    await expect(cached.updateRow(range, ["row2"])).rejects.toThrow("Ambiguous network failure");
    expect((await cached.getValues(range))[1]?.[0]).toBe("v3");
    expect(inner.getValues).toHaveBeenCalledTimes(3);

    // TTL expiration forces fresh read
    clock += 5001;
    await cached.getValues(range);
    expect(inner.getValues).toHaveBeenCalledTimes(4);
  });

  it("prevents a stale in-flight read from repopulating the cache after a concurrent write invalidation", async () => {
    let resolveSlowRead!: (rows: string[][]) => void;
    let callNum = 0;

    const inner: SheetsTransport = {
      getValues: vi.fn(async () => {
        callNum += 1;
        if (callNum === 1) {
          return new Promise<string[][]>((resolve) => {
            resolveSlowRead = resolve;
          });
        }
        return [["h"], ["fresh-after-write"]];
      }),
      appendRow: vi.fn(async () => {}),
      updateRow: vi.fn(async () => {}),
      batchUpdateValues: vi.fn(async () => {}),
      clearRange: vi.fn(async () => {}),
    };

    const cached = new CachedSheetsTransport(inner, { ttlMs: 5000 });
    const range = `'${SHEET_TABS.DAILY_SUMMARY}'!A:Q`;

    // Start slow Read #1 before write
    const slowReadPromise = cached.getValues(range);

    // Write occurs while Read #1 is in-flight -> increments tab generation counter
    await cached.appendRow(range, ["new-summary"]);

    // Now Read #1 resolves with STALE pre-write data
    resolveSlowRead([["h"], ["stale-pre-write"]]);
    await slowReadPromise;

    // Subsequent Read #2 MUST NOT see stale-pre-write from cache — must fetch fresh-after-write!
    const afterWrite = await cached.getValues(range);
    expect(afterWrite[1]?.[0]).toBe("fresh-after-write");
    expect(inner.getValues).toHaveBeenCalledTimes(2);
  });
});

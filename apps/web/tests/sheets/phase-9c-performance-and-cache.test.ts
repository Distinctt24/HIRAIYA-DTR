import { describe, expect, it, vi } from "vitest";
import { SHEET_TABS } from "@hiraiya/core";
import { CachedSheetsTransport } from "@/lib/sheets/cache";
import { executeWithRetry, type SheetsTransport } from "@/lib/sheets/client";

describe("Phase 9C — Google Sheets Performance, In-Flight Coalescing & Quota Backoff", () => {
  it("coalesces 10 simultaneous cold-cache reads into 1 Google Sheets API call while keeping Interns uncached", async () => {
    let calls = 0;
    const inner: SheetsTransport = {
      async getValues(range: string): Promise<string[][]> {
        calls++;
        await new Promise((r) => setTimeout(r, 15));
        return [[range, `call-${calls}`]];
      },
      async appendRow() {},
      async updateRow() {},
      async batchUpdateValues() {},
      async clearRange() {},
    };

    const cached = new CachedSheetsTransport(inner, { ttlMs: 5000 });

    // 10 simultaneous cold-cache reads on Internship Progress -> exactly 1 upstream call!
    const progressResults = await Promise.all(
      Array.from({ length: 10 }, () => cached.getValues(`${SHEET_TABS.INTERNSHIP_PROGRESS}!A:K`)),
    );
    expect(calls).toBe(1);
    expect(progressResults).toHaveLength(10);

    // Subsequent warm-cache read -> still 1 upstream call
    await cached.getValues(`${SHEET_TABS.INTERNSHIP_PROGRESS}!A:K`);
    expect(calls).toBe(1);

    // Interns tab MUST bypass cache & coalescing for live RBAC consistency
    await Promise.all([
      cached.getValues(`${SHEET_TABS.INTERNS}!A:P`),
      cached.getValues(`${SHEET_TABS.INTERNS}!A:P`),
    ]);
    expect(calls).toBe(3);

    // Write invalidates cache and forces next read to hit upstream
    await cached.updateRow(`${SHEET_TABS.INTERNSHIP_PROGRESS}!A2:K2`, ["x"]);
    await cached.getValues(`${SHEET_TABS.INTERNSHIP_PROGRESS}!A:K`);
    expect(calls).toBe(4);
  });

  it("applies bounded exponential backoff on HTTP 429 quota limits and fails fast on non-retryable 400 errors", async () => {
    const delays: number[] = [];
    let attempt = 0;

    const result = await executeWithRetry(
      "quotaTest",
      async () => {
        attempt++;
        if (attempt < 3) {
          throw Object.assign(new Error("Quota exceeded"), { response: { status: 429 } });
        }
        return "recovered";
      },
      {
        maxRetries: 3,
        baseDelayMs: 50,
        timeoutMs: 2000,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );

    expect(result).toBe("recovered");
    expect(attempt).toBe(3);
    expect(delays).toEqual([50, 100]);

    // Non-retryable 400 fails fast without sleep
    const failFastSleep = vi.fn();
    await expect(
      executeWithRetry(
        "badRequest",
        async () => {
          throw Object.assign(new Error("Invalid range"), { response: { status: 400 } });
        },
        { maxRetries: 3, baseDelayMs: 50, timeoutMs: 2000, sleep: failFastSleep },
      ),
    ).rejects.toThrow(/Invalid range/);
    expect(failFastSleep).not.toHaveBeenCalled();
  });
});

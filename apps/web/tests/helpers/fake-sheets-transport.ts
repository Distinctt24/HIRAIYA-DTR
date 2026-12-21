import type { BatchUpdateValueRange, SheetsTransport } from "@/lib/sheets/client";
import { SHEET_SCHEMAS, type SheetTabName } from "@/lib/sheets/schema";

interface ParsedRange {
  tab: string;
  startRow: number; // 1-based
}

function parseA1Range(range: string): ParsedRange {
  const bang = range.indexOf("!");
  const rawTab = bang >= 0 ? range.slice(0, bang) : range;
  const tab = rawTab.replace(/^'|'$/g, "");
  const cellPart = bang >= 0 ? range.slice(bang + 1) : "A1";
  const match = /^[A-Z]+(\d+)?(?::[A-Z]+(\d+)?)?$/.exec(cellPart);
  const startRow = match?.[1] ? Number(match[1]) : 1;
  return { tab, startRow };
}

export type FailureInjector = (
  op: "getValues" | "appendRow" | "updateRow" | "batchUpdateValues" | "clearRange",
  range: string,
) => Error | null;

/**
 * Strict offline Google Sheets API v4 test double.
 * Never performs network I/O; faithfully simulates tab ranges, row indexing,
 * RAW cell storage, async latency, and injectable operation failures.
 */
export class FakeSheetsTransport implements SheetsTransport {
  private readonly tabs = new Map<string, string[][]>();
  private readonly latencyMs: number;
  public failureInjector: FailureInjector | null = null;

  constructor(options?: { latencyMs?: number; seedHeaders?: boolean }) {
    this.latencyMs = options?.latencyMs ?? 0;
    if (options?.seedHeaders !== false) {
      for (const [tabName, headers] of Object.entries(SHEET_SCHEMAS)) {
        this.tabs.set(tabName, [[...headers]]);
      }
    }
  }

  private async maybeDelay(): Promise<void> {
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }
  }

  private checkFailure(
    op: "getValues" | "appendRow" | "updateRow" | "batchUpdateValues" | "clearRange",
    range: string,
  ): void {
    if (this.failureInjector) {
      const err = this.failureInjector(op, range);
      if (err) throw err;
    }
  }

  public getRawTabRows(tab: SheetTabName): string[][] {
    return (this.tabs.get(tab) ?? []).map((r) => [...r]);
  }

  public setRawTabRows(tab: string, rows: string[][]): void {
    this.tabs.set(
      tab,
      rows.map((r) => [...r]),
    );
  }

  public async getValues(range: string): Promise<string[][]> {
    await this.maybeDelay();
    this.checkFailure("getValues", range);
    const { tab } = parseA1Range(range);
    const rows = this.tabs.get(tab) ?? [];
    return rows.map((r) => [...r]);
  }

  public async appendRow(range: string, row: string[]): Promise<void> {
    await this.maybeDelay();
    this.checkFailure("appendRow", range);
    const { tab } = parseA1Range(range);
    const rows = this.tabs.get(tab) ?? [];
    rows.push([...row]);
    this.tabs.set(tab, rows);
  }

  public async updateRow(range: string, row: string[]): Promise<void> {
    await this.maybeDelay();
    this.checkFailure("updateRow", range);
    const { tab, startRow } = parseA1Range(range);
    const rows = this.tabs.get(tab) ?? [];
    while (rows.length < startRow) {
      rows.push([]);
    }
    rows[startRow - 1] = [...row];
    this.tabs.set(tab, rows);
  }

  public async batchUpdateValues(data: readonly BatchUpdateValueRange[]): Promise<void> {
    await this.maybeDelay();
    for (const item of data) {
      this.checkFailure("batchUpdateValues", item.range);
    }
    for (const item of data) {
      const { tab, startRow } = parseA1Range(item.range);
      const rows = this.tabs.get(tab) ?? [];
      for (let i = 0; i < item.values.length; i++) {
        const idx = startRow - 1 + i;
        while (rows.length <= idx) {
          rows.push([]);
        }
        rows[idx] = [...(item.values[i] ?? [])];
      }
      this.tabs.set(tab, rows);
    }
  }

  public async clearRange(range: string): Promise<void> {
    await this.maybeDelay();
    this.checkFailure("clearRange", range);
    const { tab, startRow } = parseA1Range(range);
    const rows = this.tabs.get(tab) ?? [];
    if (startRow <= 1) {
      this.tabs.set(tab, []);
    } else {
      this.tabs.set(tab, rows.slice(0, startRow - 1));
    }
  }
}

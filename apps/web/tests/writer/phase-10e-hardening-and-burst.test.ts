import { describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  SHEET_TABS,
  type InternProfile,
} from "@hiraiya/core";
import {
  AttendanceDataService,
  CachedSheetsTransport,
  InProcessWriteLockManager,
  SHEET_SCHEMAS,
  SheetsAdminAuditRepository,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsQuotaPacer,
  SheetsUserRepository,
  computeCalendarRevision,
  computeUserRevision,
  executeWithRetry,
  type BatchUpdateValueRange,
  type SheetsTransport,
} from "@/lib/sheets";
import {
  FetchUpstashCommandClient,
  type UpstashCommandClient,
} from "@/lib/state/upstash-rest";
import { createSignedWriteCommand } from "@/lib/writer/command-signing";
import {
  UpstashMutationDispatcher,
  lookupOwnedOperationStatus,
} from "@/lib/writer/mutation-dispatcher";
import { createPcWriterCommandExecutor } from "@/lib/writer/pc-writer-executor";
import { PcAuthoritativeWriterWorker } from "@/lib/writer/pc-writer-worker";
import { InMemoryRecoveryJournal } from "@/lib/writer/recovery-journal";
import { UpstashWriteCommandQueue } from "@/lib/writer/upstash-command-queue";
import { PC_WRITER_BATCH_SIZE, PC_WRITER_SINGLE_WRITER_CACHE_TTL_MS } from "@/scripts/run-pc-writer";

const CMD_SECRET = "phase-10e-dedicated-write-command-signing-secret-64-chars-0001";
const NAMESPACE = "staging-writer";

/**
 * Deterministic Upstash Redis Streams + KV fake with exact command accounting.
 */
class MeteredUpstashFake implements UpstashCommandClient {
  public kv = new Map<string, { value: string; expiresAtMs: number | null }>();
  public stream: Array<{
    id: string;
    fields: string[];
    deliveredTo: string | null;
    acked: boolean;
    deliveredAtMs: number;
  }> = [];
  private seq = 0;
  public commandUnits = 0;

  constructor(private readonly nowMs: () => number) {}

  private getLive(key: string): string | null {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs !== null && this.nowMs() > entry.expiresAtMs) {
      this.kv.delete(key);
      return null;
    }
    return entry.value;
  }

  public async execute<T = unknown>(args: readonly (string | number)[]): Promise<T> {
    const op = String(args[0]).toUpperCase();
    this.commandUnits += op === "EVAL" ? 4 : 1;

    if (op === "XGROUP") return "OK" as T;
    if (op === "SET") {
      const key = String(args[1]);
      const val = String(args[2]);
      const rest = args.slice(3).map((x) => String(x).toUpperCase());
      if (rest.includes("NX") && this.getLive(key) !== null) return null as T;
      let expiresAtMs: number | null = null;
      const pxIdx = rest.indexOf("PX");
      if (pxIdx >= 0) expiresAtMs = this.nowMs() + Number(args[3 + pxIdx + 1]);
      const exIdx = rest.indexOf("EX");
      if (exIdx >= 0) expiresAtMs = this.nowMs() + Number(args[3 + exIdx + 1]) * 1000;
      this.kv.set(key, { value: val, expiresAtMs });
      return "OK" as T;
    }
    if (op === "GET") return this.getLive(String(args[1])) as T;
    if (op === "DEL") return (this.kv.delete(String(args[1])) ? 1 : 0) as T;
    if (op === "EVAL") {
      const script = String(args[1]);
      const numKeys = Number(args[2]);
      if (script.includes("XLEN") && script.includes("XADD") && numKeys === 2) {
        const resultKey = String(args[4]);
        const maxLen = Number(args[5]);
        const initResult = String(args[6]);
        const ttlSec = Number(args[7]);
        const envJson = String(args[8]);
        if (this.stream.length >= maxLen) {
          return ["FULL", String(this.stream.length)] as T;
        }
        this.kv.set(resultKey, { value: initResult, expiresAtMs: this.nowMs() + ttlSec * 1000 });
        const id = `${this.nowMs()}-${++this.seq}`;
        this.stream.push({
          id,
          fields: ["envelope", envJson],
          deliveredTo: null,
          acked: false,
          deliveredAtMs: 0,
        });
        return ["OK", id] as T;
      }
      const key = String(args[3]);
      const ownerNeedle = String(args[4]);
      const current = this.getLive(key);
      if (script.includes("DEL")) {
        if (current && current.includes(ownerNeedle)) {
          this.kv.delete(key);
          return 1 as T;
        }
        return 0 as T;
      }
      if (script.includes("SET")) {
        if (!current || !current.includes(ownerNeedle)) return 0 as T;
        const nextVal = String(args[5]);
        const ttlMs = Number(args[6]);
        this.kv.set(key, { value: nextVal, expiresAtMs: this.nowMs() + ttlMs });
        return 1 as T;
      }
    }
    if (op === "XREADGROUP") {
      const consumer = String(args[3]);
      const count = Number(args[5]);
      const undelivered = this.stream.filter((e) => e.deliveredTo === null).slice(0, count);
      for (const e of undelivered) {
        e.deliveredTo = consumer;
        e.deliveredAtMs = this.nowMs();
      }
      if (undelivered.length === 0) return [] as T;
      return [[String(args[7]), undelivered.map((e) => [e.id, e.fields])]] as T;
    }
    if (op === "XAUTOCLAIM") {
      const consumer = String(args[3]);
      const minIdle = Number(args[4]);
      const count = Number(args[7]);
      const now = this.nowMs();
      const pending = this.stream
        .filter((e) => e.deliveredTo !== null && !e.acked && now - e.deliveredAtMs >= minIdle)
        .slice(0, count);
      for (const e of pending) {
        e.deliveredTo = consumer;
        e.deliveredAtMs = now;
      }
      return ["0-0", pending.map((e) => [e.id, e.fields]), []] as T;
    }
    if (op === "XACK") {
      const entry = this.stream.find((e) => e.id === String(args[3]));
      if (entry) entry.acked = true;
      return 1 as T;
    }
    if (op === "XDEL") {
      const idx = this.stream.findIndex((e) => e.id === String(args[2]));
      if (idx >= 0) this.stream.splice(idx, 1);
      return 1 as T;
    }
    throw new Error(`Unsupported Redis op: ${op}`);
  }
}

/**
 * Realistic simulated Google Sheets API v4 transport with:
 * - Virtual-clock network latency (reads ~220ms, writes ~320ms)
 * - Per-user 60 reads/min and 60 writes/min quota enforcement (returns HTTP 429 if breached!)
 * - Optional injected transient HTTP 429 responses with Retry-After header
 * - Full retry handling via production `executeWithRetry` + `SheetsQuotaPacer`
 */
class RealisticQuotaSheetsTransport implements SheetsTransport {
  public readonly tabs = new Map<string, string[][]>();
  public totalReads = 0;
  public totalWrites = 0;
  public injected429Count = 0;
  public quotaExceeded429Count = 0;
  private readonly readWindow: number[] = [];
  private readonly writeWindow: number[] = [];

  constructor(
    private readonly clock: { nowMs: () => number; advance: (ms: number) => void },
    private readonly options: {
      readLatencyMs?: number;
      writeLatencyMs?: number;
      inject429OnEveryNthRead?: number;
      pacer?: SheetsQuotaPacer;
    } = {},
  ) {
    for (const [tabName, headers] of Object.entries(SHEET_SCHEMAS)) {
      this.tabs.set(tabName, [[...headers]]);
    }
  }

  private extractTab(range: string): string {
    const bang = range.indexOf("!");
    const raw = bang >= 0 ? range.slice(0, bang) : range;
    return raw.replace(/^'|'$/g, "");
  }

  private enforcePerMinuteQuota(kind: "read" | "write"): void {
    const now = this.clock.nowMs();
    const bucket = kind === "read" ? this.readWindow : this.writeWindow;
    while (bucket.length > 0 && bucket[0]! <= now - 60_000) bucket.shift();
    if (bucket.length >= 60) {
      this.quotaExceeded429Count += 1;
      throw Object.assign(new Error(`Google Sheets 60 ${kind}/min/user quota exceeded`), {
        response: { status: 429, headers: { "retry-after": "2" } },
      });
    }
    bucket.push(now);
  }

  public async getValues(range: string): Promise<string[][]> {
    return executeWithRetry(
      `getValues:${range}`,
      async () => {
        if (this.options.pacer) await this.options.pacer.acquire("read");
        this.totalReads += 1;
        this.clock.advance(this.options.readLatencyMs ?? 220);
        this.enforcePerMinuteQuota("read");
        if (
          this.options.inject429OnEveryNthRead &&
          this.totalReads % this.options.inject429OnEveryNthRead === 0
        ) {
          this.injected429Count += 1;
          throw Object.assign(new Error("Injected transient HTTP 429"), {
            response: { status: 429, headers: { "retry-after": "1" } },
          });
        }
        const tab = this.extractTab(range);
        return (this.tabs.get(tab) ?? []).map((r) => [...r]);
      },
      {
        maxRetries: 3,
        timeoutMs: 10_000,
        sleep: async (ms) => this.clock.advance(ms),
      },
      true,
    );
  }

  public async appendRow(range: string, row: string[]): Promise<void> {
    await executeWithRetry(
      `appendRow:${range}`,
      async () => {
        if (this.options.pacer) await this.options.pacer.acquire("write");
        this.totalWrites += 1;
        this.clock.advance(this.options.writeLatencyMs ?? 320);
        this.enforcePerMinuteQuota("write");
        const tab = this.extractTab(range);
        const rows = this.tabs.get(tab) ?? [];
        rows.push([...row]);
        this.tabs.set(tab, rows);
      },
      {
        maxRetries: 3,
        timeoutMs: 10_000,
        sleep: async (ms) => this.clock.advance(ms),
      },
      false,
    );
  }

  public async updateRow(range: string, row: string[]): Promise<void> {
    await executeWithRetry(
      `updateRow:${range}`,
      async () => {
        if (this.options.pacer) await this.options.pacer.acquire("write");
        this.totalWrites += 1;
        this.clock.advance(this.options.writeLatencyMs ?? 320);
        this.enforcePerMinuteQuota("write");
        const tab = this.extractTab(range);
        const match = /![A-Z]+(\d+):/.exec(range);
        const rowNum = match ? Number(match[1]) : 2;
        const rows = this.tabs.get(tab) ?? [];
        while (rows.length < rowNum) rows.push([]);
        rows[rowNum - 1] = [...row];
        this.tabs.set(tab, rows);
      },
      {
        maxRetries: 3,
        timeoutMs: 10_000,
        sleep: async (ms) => this.clock.advance(ms),
      },
      true,
    );
  }

  public async batchUpdateValues(data: readonly BatchUpdateValueRange[]): Promise<void> {
    for (const d of data) {
      const tab = this.extractTab(d.range);
      const match = /![A-Z]+(\d+)/.exec(d.range);
      const startRow = match ? Number(match[1]) : 1;
      if (this.options.pacer) await this.options.pacer.acquire("write");
      this.totalWrites += 1;
      this.clock.advance(this.options.writeLatencyMs ?? 320);
      this.enforcePerMinuteQuota("write");
      const rows = this.tabs.get(tab) ?? [];
      for (let i = 0; i < d.values.length; i++) {
        while (rows.length < startRow + i) rows.push([]);
        rows[startRow - 1 + i] = [...d.values[i]!];
      }
      this.tabs.set(tab, rows);
    }
  }

  public async clearRange(range: string): Promise<void> {
    if (this.options.pacer) await this.options.pacer.acquire("write");
    this.totalWrites += 1;
    this.clock.advance(this.options.writeLatencyMs ?? 200);
    this.enforcePerMinuteQuota("write");
    const tab = this.extractTab(range);
    const rows = this.tabs.get(tab) ?? [];
    if (rows.length > 1) {
      this.tabs.set(tab, [rows[0]!]);
    }
  }
}

function buildTestEnvironment(internCount: number, inject429EveryNReads = 0) {
  let currentMs = Date.parse("2027-01-18T00:00:00.000Z"); // Mon 08:00:00 Asia/Manila
  const clock = {
    nowMs: () => currentMs,
    advance: (ms: number) => {
      currentMs += ms;
    },
  };

  const pacer = new SheetsQuotaPacer({
    maxReadsPerMinute: 54,
    maxWritesPerMinute: 54,
    nowMs: clock.nowMs,
    sleep: async (ms) => clock.advance(ms),
  });

  const rawSheets = new RealisticQuotaSheetsTransport(clock, {
    readLatencyMs: 220,
    writeLatencyMs: 320,
    inject429OnEveryNthRead: inject429EveryNReads,
    pacer,
  });

  const transport = new CachedSheetsTransport(rawSheets, {
    ttlMs: PC_WRITER_SINGLE_WRITER_CACHE_TTL_MS,
    nonCacheableTabs: [],
    nowMs: clock.nowMs,
  });

  const users = new SheetsUserRepository(transport);
  const attendance = new SheetsAttendanceRepository(transport);
  const corrections = new SheetsCorrectionRepository(transport);
  const auditLogs = new SheetsAuditLogRepository(transport);
  const adminAudit = new SheetsAdminAuditRepository(transport);
  const holidays = new SheetsHolidayRepository(transport);
  const locks = new InProcessWriteLockManager();
  const dataService = new AttendanceDataService({
    users,
    attendance,
    corrections,
    auditLogs,
    holidays,
    locks,
  });

  const seedUsers: InternProfile[] = [
    {
      internId: "ADM-001",
      discordUserId: "900000000000000001",
      fullName: "HIRAIYA Admin",
      email: "admin@hiraiya.example",
      school: "HIRAIYA",
      course: "Operations",
      team: "Takumi",
      role: "ADMIN",
      canEditAttendance: true,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2026-12-14",
      status: "ACTIVE",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    },
    {
      internId: "SUP-001",
      discordUserId: "900000000000000002",
      fullName: "HIRAIYA Supervisor",
      email: "sup@hiraiya.example",
      school: "HIRAIYA",
      course: "Engineering",
      team: "Takumi",
      role: "SUPERVISOR",
      canEditAttendance: true,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2026-12-14",
      status: "ACTIVE",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    },
  ];

  for (let i = 1; i <= internCount; i++) {
    const id = `INT-${String(i).padStart(3, "0")}`;
    seedUsers.push({
      internId: id,
      discordUserId: `80000000000000${String(i).padStart(4, "0")}`,
      fullName: `Synthetic Intern ${i}`,
      email: `intern${i}@hiraiya.example`,
      school: "Test University",
      course: "BS Computer Science",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      supervisorName: "HIRAIYA Supervisor",
      requiredMinutes: 29_160,
      startDate: "2026-12-14",
      status: "ACTIVE",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    });
  }

  const redis = new MeteredUpstashFake(clock.nowMs);
  const queue = new UpstashWriteCommandQueue({
    client: redis,
    namespace: NAMESPACE,
    signingSecret: CMD_SECRET,
  });
  const journal = new InMemoryRecoveryJournal();
  const executeMutation = createPcWriterCommandExecutor({
    users,
    holidays,
    adminAudit,
    dataService,
    locks,
    nowIso: () => new Date(clock.nowMs()).toISOString(),
  });
  const worker = new PcAuthoritativeWriterWorker({
    queue,
    journal,
    users: { findById: (id) => users.findByInternId(id) },
    signingSecret: CMD_SECRET,
    namespace: NAMESPACE,
    ownerId: "pc-writer-phase10e",
    nowMs: clock.nowMs,
    executeMutation,
  });

  return {
    clock,
    rawSheets,
    transport,
    users,
    attendance,
    adminAudit,
    holidays,
    dataService,
    redis,
    queue,
    journal,
    worker,
    seedUsers,
  };
}

describe("Phase 10E Pre-Cutover Engineering Hardening — Admin Writer & 20–30 Intern Realistic Bursts", () => {
  it("STEP 1: wires ADMIN_CREATE_USER, ADMIN_UPDATE_USER, and ADMIN_UPDATE_HOLIDAYS with RBAC, duplicate Discord ID guard, deactivation preserving DTRs, optimistic concurrency, idempotent replay, and Admin Audit Logs", async () => {
    const env = buildTestEnvironment(2);
    for (const u of env.seedUsers) await env.users.upsertUser(u);
    await env.worker.start({ pollIntervalMs: 10_000 });

    // Record historical attendance for INT-001 before deactivation
    const tiCmd = createSignedWriteCommand({
      idempotencyKey: "seed-ti-1",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { requestedAt: "2027-01-18T00:00:00.000Z" },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(tiCmd, env.clock.nowMs());
    await env.worker.processCycle({ batchSize: 10 });

    // 1. Authorized ADMIN_CREATE_USER (dynamic onboarding)
    const createCmd = createSignedWriteCommand({
      idempotencyKey: "admin-create-int-099",
      namespace: NAMESPACE,
      operationType: "ADMIN_CREATE_USER",
      targetScope: "tab:interns",
      actorUserId: "ADM-001",
      payload: {
        internId: "INT-099",
        discordUserId: "800000000000009999",
        fullName: "Newly Onboarded Intern",
        email: "new99@hiraiya.example",
        school: "Test State U",
        course: "BS IT",
        team: "Takumi",
        role: "INTERN",
        canEditAttendance: false,
        supervisorId: "SUP-001",
        requiredMinutes: 29_160,
        startDate: "2027-01-18",
        status: "ACTIVE",
        reason: "Phase 10E dynamic onboarding test",
      },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(createCmd, env.clock.nowMs());
    const [createRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(createRes?.state).toBe("SUCCEEDED");
    expect(createRes?.statusCode).toBe(201);
    const createdUser = await env.users.findByInternId("INT-099");
    expect(createdUser?.fullName).toBe("Newly Onboarded Intern");

    // 2. Duplicate Discord ID rejection (409)
    const dupDiscordCmd = createSignedWriteCommand({
      idempotencyKey: "admin-create-dup-discord",
      namespace: NAMESPACE,
      operationType: "ADMIN_CREATE_USER",
      targetScope: "tab:interns",
      actorUserId: "ADM-001",
      payload: {
        internId: "INT-100",
        discordUserId: "800000000000009999", // Already owned by INT-099
        fullName: "Duplicate Discord Intern",
        email: "dup100@hiraiya.example",
        school: "Test State U",
        course: "BS IT",
        team: "Takumi",
        role: "INTERN",
        canEditAttendance: false,
        supervisorId: "SUP-001",
        requiredMinutes: 29_160,
        startDate: "2027-01-18",
        status: "ACTIVE",
      },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(dupDiscordCmd, env.clock.nowMs());
    const [dupRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(dupRes?.state).toBe("FAILED");
    expect(dupRes?.statusCode).toBe(409);

    // 3. Dynamic deactivation (ADMIN_UPDATE_USER -> INACTIVE) preserves historical attendance
    const int001 = (await env.users.findByInternId("INT-001"))!;
    const deactivateCmd = createSignedWriteCommand({
      idempotencyKey: "admin-deactivate-int-001",
      namespace: NAMESPACE,
      operationType: "ADMIN_UPDATE_USER",
      targetScope: "tab:interns",
      actorUserId: "ADM-001",
      payload: {
        internId: int001.internId,
        discordUserId: int001.discordUserId,
        fullName: int001.fullName,
        email: int001.email ?? "",
        school: int001.school,
        course: int001.course,
        team: int001.team,
        role: "INTERN",
        canEditAttendance: false,
        supervisorId: "SUP-001",
        requiredMinutes: int001.requiredMinutes,
        startDate: int001.startDate,
        status: "INACTIVE",
        expectedRevision: computeUserRevision(int001),
        reason: "Internship concluded",
      },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(deactivateCmd, env.clock.nowMs());
    const [deactRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(deactRes?.state).toBe("SUCCEEDED");
    expect((await env.users.findByInternId("INT-001"))?.status).toBe("INACTIVE");
    // Historical attendance session is preserved!
    expect((await env.attendance.listSessionsByIntern("INT-001")).length).toBe(1);
    // Deactivated intern immediately rejected on subsequent TIME_IN (Interns cache invalidated!)
    const blockedTimeIn = createSignedWriteCommand({
      idempotencyKey: "blocked-ti-after-deact",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { requestedAt: "2027-01-19T00:00:00.000Z" },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(blockedTimeIn, env.clock.nowMs());
    const [blockedRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(blockedRes?.state).toBe("FAILED");
    expect(blockedRes?.statusCode).toBe(403);

    // 4. Unauthorized role rejection (SUPERVISOR attempting ADMIN_CREATE_USER -> 403)
    const unauthCmd = createSignedWriteCommand({
      idempotencyKey: "sup-trying-admin",
      namespace: NAMESPACE,
      operationType: "ADMIN_CREATE_USER",
      targetScope: "tab:interns",
      actorUserId: "SUP-001",
      payload: createCmd.payload,
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(unauthCmd, env.clock.nowMs());
    const [unauthRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(unauthRes?.state).toBe("FAILED");
    expect(unauthRes?.statusCode).toBe(403);

    // 5. Authorized ADMIN_UPDATE_HOLIDAYS + idempotent replay + stale version 409
    const currentHolidays = await env.holidays.listAll();
    const calVersion = computeCalendarRevision(currentHolidays);
    const holidayCmd = createSignedWriteCommand({
      idempotencyKey: "admin-holidays-v1",
      namespace: NAMESPACE,
      operationType: "ADMIN_UPDATE_HOLIDAYS",
      targetScope: "global:holidays",
      actorUserId: "ADM-001",
      payload: {
        holidays: [
          {
            holidayDate: "2027-03-10",
            name: "Eid'l Fitr (Tentative)",
            type: "OFF",
            notes: "Subject to official proclamation",
          },
        ],
        expectedCalendarVersion: calVersion,
        reason: "Seed holiday calendar",
      },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(holidayCmd, env.clock.nowMs());
    const [holRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(holRes?.state).toBe("SUCCEEDED");
    expect((await env.holidays.listAll()).length).toBe(1);

    // Idempotent replay with same key
    const holidayReplay = createSignedWriteCommand({
      idempotencyKey: "admin-holidays-v1",
      namespace: NAMESPACE,
      operationType: "ADMIN_UPDATE_HOLIDAYS",
      targetScope: "global:holidays",
      actorUserId: "ADM-001",
      payload: holidayCmd.payload,
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(holidayReplay, env.clock.nowMs());
    const [replayRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(replayRes?.state).toBe("SUCCEEDED");
    expect(replayRes?.resultData?.idempotentReplay).toBe(true);

    // Stale expectedCalendarVersion -> 409 CONFLICT
    const staleHolCmd = createSignedWriteCommand({
      idempotencyKey: "admin-holidays-stale",
      namespace: NAMESPACE,
      operationType: "ADMIN_UPDATE_HOLIDAYS",
      targetScope: "global:holidays",
      actorUserId: "ADM-001",
      payload: {
        holidays: [],
        expectedCalendarVersion: calVersion, // stale!
      },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(staleHolCmd, env.clock.nowMs());
    const [staleRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(staleRes?.state).toBe("FAILED");
    expect(staleRes?.statusCode).toBe(409);

    // Verify Admin Audit Logs persisted PREPARED + APPLIED events
    const auditEvents = await env.adminAudit.listAll();
    expect(auditEvents.some((e) => e.entityId === "INT-099" && e.operationState === "APPLIED")).toBe(true);
    expect(auditEvents.some((e) => e.entityId === "INT-001" && e.operationState === "APPLIED")).toBe(true);
    expect(auditEvents.some((e) => e.entityType === "HOLIDAY_CALENDAR" && e.operationState === "APPLIED")).toBe(true);

    await env.worker.stop();
  });

  it.each([20, 25, 30])(
    "STEP 2 & 4: processes %i simultaneous active interns under realistic Sheets latency, 60/min quota, and injected HTTP 429s with 100% completion and preserved authoritative timestamps",
    async (cohortSize) => {
      const env = buildTestEnvironment(cohortSize, 12); // Inject HTTP 429 every 12th read!
      for (const u of env.seedUsers) await env.users.upsertUser(u);
      await env.worker.start({ pollIntervalMs: 10_000 });

      const readsBefore = env.rawSheets.totalReads;
      const writesBefore = env.rawSheets.totalWrites;
      const redisBefore = env.redis.commandUnits;

      const burstStartMs = env.clock.nowMs();
      const submittedAtIso = new Date(burstStartMs).toISOString();

      // Enqueue all N interns clicking Time In simultaneously at 08:00:00 Asia/Manila
      const commandIds: string[] = [];
      for (let i = 1; i <= cohortSize; i++) {
        const internId = `INT-${String(i).padStart(3, "0")}`;
        const cmd = createSignedWriteCommand({
          idempotencyKey: `burst-${cohortSize}-ti-${internId}`,
          namespace: NAMESPACE,
          operationType: "TIME_IN",
          targetScope: `intern:${internId}`,
          actorUserId: internId,
          payload: { requestedAt: submittedAtIso },
          signingSecret: CMD_SECRET,
          nowMs: burstStartMs,
        });
        await env.queue.enqueueCommand(cmd, burstStartMs);
        commandIds.push(cmd.commandId);
      }

      // Simulate worst-case 10s initial idle poll delay before PC writer wakes up
      env.clock.advance(10_000);

      // Adaptive drain loop (mirrors run-pc-writer.ts: no inter-batch sleep while full batch returned)
      const allResults = [];
      let safetyLoops = 0;
      while (allResults.length < cohortSize && safetyLoops < 10) {
        safetyLoops += 1;
        const batch = await env.worker.processCycle({ batchSize: PC_WRITER_BATCH_SIZE });
        allResults.push(...batch);
        if (batch.length < PC_WRITER_BATCH_SIZE) break;
      }

      const burstDurationMs = env.clock.nowMs() - burstStartMs;
      const readsUsed = env.rawSheets.totalReads - readsBefore;
      const writesUsed = env.rawSheets.totalWrites - writesBefore;
      const redisUsed = env.redis.commandUnits - redisBefore;

      // 100% completion, 0 expired, 0 quota-429 breaches!
      expect(allResults.length).toBe(cohortSize);
      expect(allResults.every((r) => r.state === "SUCCEEDED")).toBe(true);
      expect(env.rawSheets.quotaExceeded429Count).toBe(0);
      expect(env.rawSheets.injected429Count).toBeGreaterThan(0);

      // Authoritative startTimestamp equals original submission time, NOT delayed completion time!
      const sessionsTab = env.rawSheets.tabs.get(SHEET_TABS.ATTENDANCE_SESSIONS) ?? [];
      expect(sessionsTab.length).toBe(cohortSize + 1); // header + N rows
      for (let i = 1; i <= cohortSize; i++) {
        const internId = `INT-${String(i).padStart(3, "0")}`;
        const sessions = await env.attendance.listSessionsByIntern(internId);
        expect(sessions.length).toBe(1);
        expect(sessions[0]?.startTimestamp).toBe(submittedAtIso);
      }

      // Verify reads stayed dramatically below naive 4*N reads thanks to single-writer write-invalidated cache
      expect(readsUsed).toBeLessThanOrEqual(cohortSize + 8);
      expect(writesUsed).toBe(cohortSize);
      expect(burstDurationMs).toBeLessThan(90_000);
      expect(redisUsed).toBeGreaterThan(0);

      console.info(
        `[Phase 10E Burst Sim | ${cohortSize} interns] completed=${allResults.length}/${cohortSize}, totalElapsedMs=${burstDurationMs}, sheetsReads=${readsUsed}, sheetsWrites=${writesUsed}, injected429s=${env.rawSheets.injected429Count}, quotaBreaches=${env.rawSheets.quotaExceeded429Count}, redisCmds=${redisUsed}`,
      );

      await env.worker.stop();
    },
  );

  it("STEP 4: handles mixed TIME_IN + TIME_OUT bursts, queue saturation, shutdown/restart recovery, pending status lookup, and duplicate requests", async () => {
    const env = buildTestEnvironment(20);
    for (const u of env.seedUsers) await env.users.upsertUser(u);
    await env.worker.start({ pollIntervalMs: 10_000 });

    // 1. Seed 10 interns clocked in at 08:00 so we can run a mixed 20-intern burst (10 TIME_OUT + 10 TIME_IN)
    const morningIso = "2027-01-18T00:00:00.000Z";
    for (let i = 1; i <= 10; i++) {
      const internId = `INT-${String(i).padStart(3, "0")}`;
      const cmd = createSignedWriteCommand({
        idempotencyKey: `mix-seed-${internId}`,
        namespace: NAMESPACE,
        operationType: "TIME_IN",
        targetScope: `intern:${internId}`,
        actorUserId: internId,
        payload: { requestedAt: morningIso },
        signingSecret: CMD_SECRET,
        nowMs: env.clock.nowMs(),
      });
      await env.queue.enqueueCommand(cmd, env.clock.nowMs());
    }
    await env.worker.processCycle({ batchSize: PC_WRITER_BATCH_SIZE });

    // Advance 9 hours to 17:00 Asia/Manila and run mixed burst: INT-001..010 TIME_OUT + INT-011..020 TIME_IN
    await env.worker.stop();
    env.clock.advance(9 * 60 * 60 * 1000);
    await env.worker.start({ pollIntervalMs: 10_000 });
    const mixedStartMs = env.clock.nowMs();
    const mixedIso = new Date(mixedStartMs).toISOString();

    for (let i = 1; i <= 10; i++) {
      const outId = `INT-${String(i).padStart(3, "0")}`;
      const inId = `INT-${String(i + 10).padStart(3, "0")}`;
      await env.queue.enqueueCommand(
        createSignedWriteCommand({
          idempotencyKey: `mix-to-${outId}`,
          namespace: NAMESPACE,
          operationType: "TIME_OUT",
          targetScope: `intern:${outId}`,
          actorUserId: outId,
          payload: { requestedAt: mixedIso },
          signingSecret: CMD_SECRET,
          nowMs: mixedStartMs,
        }),
        mixedStartMs,
      );
      await env.queue.enqueueCommand(
        createSignedWriteCommand({
          idempotencyKey: `mix-ti-${inId}`,
          namespace: NAMESPACE,
          operationType: "TIME_IN",
          targetScope: `intern:${inId}`,
          actorUserId: inId,
          payload: { requestedAt: mixedIso },
          signingSecret: CMD_SECRET,
          nowMs: mixedStartMs,
        }),
        mixedStartMs,
      );
    }

    const mixedResults = await env.worker.processCycle({ batchSize: PC_WRITER_BATCH_SIZE });
    expect(mixedResults.length).toBe(20);
    expect(mixedResults.every((r) => r.state === "SUCCEEDED")).toBe(true);
    expect(env.rawSheets.quotaExceeded429Count).toBe(0);

    // 2. Overlapping duplicate TIME_IN with a new idempotencyKey -> 409 DUPLICATE_TIME_IN
    const dupTimeIn = createSignedWriteCommand({
      idempotencyKey: "dup-overlap-int-011",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-011",
      actorUserId: "INT-011",
      payload: { requestedAt: mixedIso },
      signingSecret: CMD_SECRET,
      nowMs: env.clock.nowMs(),
    });
    await env.queue.enqueueCommand(dupTimeIn, env.clock.nowMs());
    const [dupTimeInRes] = await env.worker.processCycle({ batchSize: 10 });
    expect(dupTimeInRes?.state).toBe("FAILED");
    expect(dupTimeInRes?.errorCode).toBe(API_ERROR_CODES.DUPLICATE_TIME_IN);

    // 3. Pending HTTP 202 + owner-scoped status recovery + worker shutdown/restart
    const dispatcher = new UpstashMutationDispatcher({
      queue: env.queue,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
      distributedWritesEnabled: true,
      pollIntervalMs: 500,
      maxWaitMs: 1_000,
      sleep: async (ms) => env.clock.advance(ms),
      nowMs: env.clock.nowMs,
    });
    const pendingRes = await dispatcher.dispatchAndAwait({
      idempotencyKey: "pending-to-int-011",
      operationType: "TIME_OUT",
      targetScope: "intern:INT-011",
      actorUserId: "INT-011",
      payload: { requestedAt: new Date(env.clock.nowMs()).toISOString() },
    });
    expect(pendingRes.outcome).toBe("PENDING_OR_UNCERTAIN");
    expect(pendingRes.statusCode).toBe(202);

    // Foreign user CANNOT read INT-011's operation status
    const foreignLookup = await lookupOwnedOperationStatus({
      queue: env.queue,
      commandId: pendingRes.commandId,
      actorUserId: "INT-012",
    });
    expect(foreignLookup).toBeNull();

    // Shutdown worker -> new enqueues immediately fail closed with 503
    await env.worker.stop();
    await expect(
      dispatcher.dispatchAndAwait({
        idempotencyKey: "while-offline-ti",
        operationType: "TIME_IN",
        targetScope: "intern:INT-001",
        actorUserId: "INT-001",
        payload: { requestedAt: new Date(env.clock.nowMs()).toISOString() },
      }),
    ).rejects.toMatchObject({ statusCode: 503 });

    // Restart worker -> processes queued pending command -> owner status resolves to SUCCEEDED
    await env.worker.start({ pollIntervalMs: 10_000 });
    await env.worker.processCycle({ batchSize: 10 });
    const ownerLookup = await lookupOwnedOperationStatus({
      queue: env.queue,
      commandId: pendingRes.commandId,
      actorUserId: "INT-011",
    });
    expect(ownerLookup?.state).toBe("SUCCEEDED");

    // 4. Queue saturation backpressure (maxStreamLength = 2)
    const smallQueue = new UpstashWriteCommandQueue({
      client: env.redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
      maxStreamLength: 2,
    });
    for (let i = 1; i <= 2; i++) {
      await smallQueue.enqueueCommand(
        createSignedWriteCommand({
          idempotencyKey: `sat-${i}`,
          namespace: NAMESPACE,
          operationType: "TIME_IN",
          targetScope: `intern:INT-00${i}`,
          actorUserId: `INT-00${i}`,
          payload: { requestedAt: new Date(env.clock.nowMs()).toISOString() },
          signingSecret: CMD_SECRET,
          nowMs: env.clock.nowMs(),
        }),
        env.clock.nowMs(),
      );
    }
    await expect(
      smallQueue.enqueueCommand(
        createSignedWriteCommand({
          idempotencyKey: "sat-3",
          namespace: NAMESPACE,
          operationType: "TIME_IN",
          targetScope: "intern:INT-003",
          actorUserId: "INT-003",
          payload: { requestedAt: new Date(env.clock.nowMs()).toISOString() },
          signingSecret: CMD_SECRET,
          nowMs: env.clock.nowMs(),
        }),
        env.clock.nowMs(),
      ),
    ).rejects.toMatchObject({ statusCode: 503 });

    await env.worker.stop();
  });

  it("PART 1 REGRESSION: handles Upstash HTTP 400 BUSYGROUP cleanly on PC writer restart and preserves identical payloadSha256 across idempotent TIME_IN retries", async () => {
    // 1. FetchUpstashCommandClient surfaces safe BUSYGROUP message on HTTP 400 so ensureConsumerGroup succeeds on restart
    const fakeBusyGroupFetch = (async () =>
      new Response(
        JSON.stringify({ error: "BUSYGROUP Consumer Group name already exists" }),
        { status: 400, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const upstashClient = new FetchUpstashCommandClient(
      { restUrl: "https://example.upstash.io", restToken: "test-token-1234567890" },
      fakeBusyGroupFetch,
    );
    const queue = new UpstashWriteCommandQueue({
      client: upstashClient,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
    });
    await expect(queue.ensureConsumerGroup()).resolves.toBeUndefined();

    // 2. Two TIME_IN commands with the same idempotencyKey issued 8 seconds apart (no volatile requestedAt)
    // produce identical payloadSha256 and cleanly replay without 409 IDEMPOTENCY_CONFLICT
    const cmd1 = createSignedWriteCommand({
      idempotencyKey: "discord:1585205567004348519",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "800000000000000001", source: "DISCORD" },
      signingSecret: CMD_SECRET,
      nowMs: 1_800_000_000_000,
    });
    const cmd2 = createSignedWriteCommand({
      idempotencyKey: "discord:1585205567004348519",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "800000000000000001", source: "DISCORD" },
      signingSecret: CMD_SECRET,
      nowMs: 1_800_000_008_000,
    });
    expect(cmd1.payloadSha256).toBe(cmd2.payloadSha256);
  });
});

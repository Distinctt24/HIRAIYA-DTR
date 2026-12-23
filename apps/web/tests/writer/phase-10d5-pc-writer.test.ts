import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  type InternProfile,
  type SignedWriteCommandEnvelope,
} from "@hiraiya/core";
import {
  createSignedWriteCommand,
  verifySignedWriteCommand,
  verifySignedWriteResult,
} from "@/lib/writer/command-signing";
import { parseGoogleSheetsConfig } from "@/lib/sheets/config";
import { SheetsDataError } from "@/lib/sheets/errors";
import type { UpstashCommandClient } from "@/lib/state/upstash-rest";
import {
  UpstashCommandBudgetTracker,
  UpstashWriteCommandQueue,
  computeAdaptivePollDelayMs,
} from "@/lib/writer/upstash-command-queue";
import {
  FileRecoveryJournal,
  InMemoryRecoveryJournal,
  ProcessSingleWriterLock,
} from "@/lib/writer/recovery-journal";
import {
  PcAuthoritativeWriterWorker,
  type AuthoritativeActorLookup,
  type ReconciledOutcome,
} from "@/lib/writer/pc-writer-worker";
import {
  UpstashMutationDispatcher,
  lookupOwnedOperationStatus,
} from "@/lib/writer/mutation-dispatcher";
import { parsePendingOperationResponse } from "@/lib/writer/operation-status-client";
import {
  AttendanceDataService,
  InProcessWriteLockManager,
  SHEET_SCHEMAS,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsUserRepository,
  type SheetsTransport,
} from "@/lib/sheets";
import { POST as botTimeInPost } from "@/app/api/bot/time-in/route";
import { POST as botTimeOutPost } from "@/app/api/bot/time-out/route";
import { setAppRuntimeForTests, type AppRuntime } from "@/lib/auth/runtime";
import { NonceReplayCache } from "@/lib/auth/bot-hmac";
import { SlidingWindowRateLimiter } from "@/lib/auth/rate-limit";
import { OAuthStateNonceStore } from "@/lib/auth/session";
import {
  BOT_AUTH_HEADERS,
  BOT_SIGNATURE_VERSION,
  SHEET_TABS,
  buildCanonicalBotSigningStringV1,
} from "@hiraiya/core";
import crypto from "node:crypto";

const CMD_SECRET = "dedicated-write-command-signing-secret-64-chars-minimum-0001";
const NAMESPACE = "staging";

/**
 * Deterministic in-memory Upstash Redis Streams + KV fake supporting
 * XGROUP, XADD, XREADGROUP, XAUTOCLAIM, XACK, GET, SET, DEL, and Lua EVAL
 * plus fault injection (outages, state resets, lost ACKs).
 */
class FakeUpstashStreamsClient implements UpstashCommandClient {
  public kv = new Map<string, { value: string; expiresAtMs: number | null }>();
  public stream: Array<{ id: string; fields: string[]; deliveredTo: string | null; acked: boolean; deliveredAtMs: number }> = [];
  private seq = 0;
  public failNextCommand: string | null = null;
  public outage = false;
  public nowMs: () => number;

  constructor(nowMs: () => number = () => Date.now()) {
    this.nowMs = nowMs;
  }

  public wipeState(): void {
    this.kv.clear();
    this.stream = [];
  }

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
    if (this.outage) {
      throw new Error("Simulated Upstash Redis network outage");
    }
    if (this.failNextCommand === op) {
      this.failNextCommand = null;
      throw new Error(`Simulated Redis failure on ${op}`);
    }

    if (op === "XGROUP") return "OK" as T;

    if (op === "SET") {
      const key = String(args[1]);
      const val = String(args[2]);
      const rest = args.slice(3).map((x) => String(x).toUpperCase());
      const nx = rest.includes("NX");
      if (nx && this.getLive(key) !== null) return null as T;
      let expiresAtMs: number | null = null;
      const pxIdx = rest.indexOf("PX");
      if (pxIdx >= 0) expiresAtMs = this.nowMs() + Number(args[3 + pxIdx + 1]);
      const exIdx = rest.indexOf("EX");
      if (exIdx >= 0) expiresAtMs = this.nowMs() + Number(args[3 + exIdx + 1]) * 1000;
      this.kv.set(key, { value: val, expiresAtMs });
      return "OK" as T;
    }

    if (op === "GET") {
      return this.getLive(String(args[1])) as T;
    }

    if (op === "EVAL") {
      const script = String(args[1]);
      if (script.includes('redis.call("XLEN"') && script.includes('redis.call("XADD"')) {
        const resultKey = String(args[4]);
        const maxLen = Number(args[5]);
        const resultJson = String(args[6]);
        const resultTtlSec = Number(args[7]);
        const envelopeJson = String(args[8]);
        if (this.stream.length >= maxLen) {
          return ["FULL", String(this.stream.length)] as T;
        }
        this.kv.set(resultKey, {
          value: resultJson,
          expiresAtMs: this.nowMs() + resultTtlSec * 1000,
        });
        const id = `${this.nowMs()}-${++this.seq}`;
        this.stream.push({
          id,
          fields: ["envelope", envelopeJson],
          deliveredTo: null,
          acked: false,
          deliveredAtMs: 0,
        });
        return ["OK", id] as T;
      }
      const key = String(args[3]);
      const current = this.getLive(key);
      if (script.includes('redis.call("DEL"')) {
        const needle = String(args[4]);
        if (current && current.includes(needle)) {
          this.kv.delete(key);
          return 1 as T;
        }
        return 0 as T;
      }
      if (script.includes('redis.call("SET"')) {
        const needle = String(args[4]);
        const newVal = String(args[5]);
        const ttlMs = Number(args[6]);
        if (current && current.includes(needle)) {
          this.kv.set(key, { value: newVal, expiresAtMs: this.nowMs() + ttlMs });
          return 1 as T;
        }
        return 0 as T;
      }
      return 0 as T;
    }

    if (op === "XADD") {
      const envelopeIdx = args.indexOf("envelope");
      const envelopeJson = String(args[envelopeIdx + 1]);
      const id = `${this.nowMs()}-${++this.seq}`;
      this.stream.push({
        id,
        fields: ["envelope", envelopeJson],
        deliveredTo: null,
        acked: false,
        deliveredAtMs: 0,
      });
      return id as T;
    }

    if (op === "XREADGROUP") {
      const consumer = String(args[3]);
      const countIdx = args.indexOf("COUNT");
      const count = countIdx >= 0 ? Number(args[countIdx + 1]) : 5;
      const picked = this.stream
        .filter((e) => !e.acked && e.deliveredTo === null)
        .slice(0, count);
      for (const e of picked) {
        e.deliveredTo = consumer;
        e.deliveredAtMs = this.nowMs();
      }
      if (picked.length === 0) return null as T;
      return [[String(args[args.length - 2]), picked.map((e) => [e.id, e.fields])]] as T;
    }

    if (op === "XAUTOCLAIM") {
      const consumer = String(args[3]);
      const minIdleMs = Number(args[4]);
      const picked = this.stream.filter(
        (e) => !e.acked && e.deliveredTo !== null && this.nowMs() - e.deliveredAtMs >= minIdleMs,
      );
      for (const e of picked) {
        e.deliveredTo = consumer;
        e.deliveredAtMs = this.nowMs();
      }
      return ["0-0", picked.map((e) => [e.id, e.fields]), []] as T;
    }

    if (op === "XACK") {
      const entryId = String(args[3]);
      const found = this.stream.find((e) => e.id === entryId);
      if (found) found.acked = true;
      return (found ? 1 : 0) as T;
    }

    if (op === "XDEL") {
      const entryId = String(args[2]);
      const before = this.stream.length;
      this.stream = this.stream.filter((e) => e.id !== entryId);
      return (before - this.stream.length) as T;
    }

    if (op === "XLEN") {
      return this.stream.length as T;
    }

    throw new Error(`Unsupported fake Redis op: ${op}`);
  }
}

function makeIntern(overrides: Partial<InternProfile> = {}): InternProfile {
  return {
    internId: "INT-001",
    discordUserId: "100000000000000001",
    fullName: "Test Intern",
    email: "intern@example.com",
    school: "Test University",
    course: "BSCS",
    team: "Team Takumi",
    role: "INTERN",
    supervisorId: "SUP-001",
    supervisorName: "Test Supervisor",
    requiredMinutes: 29_160,
    startDate: "2026-12-14",
    status: "ACTIVE",
    canEditAttendance: false,
    createdAt: "2026-12-14T00:00:00Z",
    updatedAt: "2026-12-14T00:00:00Z",
    ...overrides,
  };
}

const tempDirs: string[] = [];
function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hiraiya-writer-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race on Windows
    }
  }
});

describe("Phase 10D.5 — Outbound-Only Single PC Writer & Failure Injection (Offline)", () => {
  it("enforces distinct WRITE_COMMAND_SIGNING_SECRET in config, prevents duplicate writers (OS lock + Redis lease), and recovers cleanly across restart", async () => {
    // 1. Config rejects missing or reused WRITE_COMMAND_SIGNING_SECRET
    const baseEnv = {
      GOOGLE_SHEETS_SPREADSHEET_ID: "test-spreadsheet-id-1234567890",
      GOOGLE_SERVICE_ACCOUNT_EMAIL: "writer@test.iam.gserviceaccount.com",
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nabcdef1234567890\\n-----END PRIVATE KEY-----",
      WRITER_COORDINATION_MODE: "upstash_pc_writer",
      SINGLE_INSTANCE_WRITER_MODE: "false",
      SHEETS_CACHE_TTL_MS: "0",
      UPSTASH_REDIS_REST_URL: "https://test-db.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "test-upstash-token-1234567890",
      REDIS_KEY_NAMESPACE: "staging",
      HIRAIYA_ENVIRONMENT: "staging",
      SESSION_SECRET: "session-secret-32-chars-minimum-aaaa",
      BOT_API_SHARED_SECRET: "bot-api-secret-32-chars-minimum-bbbb",
    };

    expect(() => parseGoogleSheetsConfig(baseEnv)).toThrow(/WRITE_COMMAND_SIGNING_SECRET/i);
    expect(() =>
      parseGoogleSheetsConfig({
        ...baseEnv,
        WRITE_COMMAND_SIGNING_SECRET: baseEnv.SESSION_SECRET,
      }),
    ).toThrow(/distinct/i);

    const parsed = parseGoogleSheetsConfig({
      ...baseEnv,
      WRITE_COMMAND_SIGNING_SECRET: CMD_SECRET,
    });
    expect(parsed.coordinationMode).toBe("upstash_pc_writer");
    expect(parsed.distributedWritesEnabled).toBe(false);

    // 2. OS-level ProcessSingleWriterLock prevents duplicate startup
    const tmpDir = createTempDir();
    const lockPath = path.join(tmpDir, "staging.writer.lock");
    const lock1 = new ProcessSingleWriterLock(lockPath, "owner-1");
    const lock2 = new ProcessSingleWriterLock(lockPath, "owner-2");
    lock1.acquire();
    expect(() => lock2.acquire()).toThrow(/Duplicate PC writer prevented/i);

    // 3. Redis lease prevents duplicate worker even with separate lock paths
    const redis = new FakeUpstashStreamsClient();
    const queue = new UpstashWriteCommandQueue({
      client: redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
    });
    const users: AuthoritativeActorLookup = { findById: async () => makeIntern() };

    const worker1 = new PcAuthoritativeWriterWorker({
      queue,
      journal: new InMemoryRecoveryJournal(),
      users,
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      ownerId: "worker-1",
      processLock: lock1,
      executeMutation: async () => ({ statusCode: 201, resultData: { ok: true } }),
    });
    await worker1.start();

    const worker2 = new PcAuthoritativeWriterWorker({
      queue,
      journal: new InMemoryRecoveryJournal(),
      users,
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      ownerId: "worker-2",
      executeMutation: async () => ({ statusCode: 201, resultData: { ok: true } }),
    });
    await expect(worker2.start()).rejects.toThrow(/Duplicate PC writer prevented/i);

    // Clean stop releases both Redis lease & OS lock, allowing clean restart
    await worker1.stop();
    await worker2.start();
    await worker2.stop();
  });

  it("rejects tampered signatures, enforces live RBAC (role change, disabled user, revoked assignment), and enforces strict command expiry", async () => {
    let now = 1_800_000_000_000;
    const redis = new FakeUpstashStreamsClient(() => now);
    const queue = new UpstashWriteCommandQueue({
      client: redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
    });

    const userMap = new Map<string, InternProfile>([
      ["INT-001", makeIntern()],
      [
        "SUP-001",
        makeIntern({
          internId: "SUP-001",
          role: "SUPERVISOR",
          canEditAttendance: true,
          supervisorId: undefined,
        }),
      ],
    ]);
    let executedCount = 0;

    const worker = new PcAuthoritativeWriterWorker({
      queue,
      journal: new InMemoryRecoveryJournal(),
      users: { findById: async (id) => userMap.get(id) ?? null },
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      nowMs: () => now,
      executeMutation: async () => {
        executedCount += 1;
        return { statusCode: 201, resultData: { sessionId: `SES-${executedCount}` } };
      },
    });
    await worker.start();

    // A. Tampered command signature rejected (401)
    const validCmd = createSignedWriteCommand({
      idempotencyKey: "idem-tamper",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    const tampered: SignedWriteCommandEnvelope = {
      ...validCmd,
      payload: { discordUserId: "999999999999999999" },
    };
    expect(verifySignedWriteCommand(tampered, { signingSecret: CMD_SECRET, expectedNamespace: NAMESPACE }).valid).toBe(false);
    const tamperRes = await worker.processEntry({ streamEntryId: "1-0", envelope: tampered });
    expect(tamperRes.state).toBe("FAILED");
    expect(tamperRes.statusCode).toBe(401);

    // B. Expired command before execution rejected (EXPIRED, 408) — never retroactively credited!
    const staleCmd = createSignedWriteCommand({
      idempotencyKey: "idem-stale",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
      signingSecret: CMD_SECRET,
      nowMs: now,
      ttlMs: 30_000,
    });
    now += 45_000; // PC was offline for 45s
    const expRes = await worker.processEntry({ streamEntryId: "2-0", envelope: staleCmd });
    expect(expRes.state).toBe("EXPIRED");
    expect(expRes.statusCode).toBe(408);

    // C. Actor disabled after enqueueing -> live RBAC rejects (403)
    const disabledCmd = createSignedWriteCommand({
      idempotencyKey: "idem-disabled",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    userMap.set("INT-001", makeIntern({ status: "INACTIVE" }));
    const disRes = await worker.processEntry({ streamEntryId: "3-0", envelope: disabledCmd });
    expect(disRes.state).toBe("FAILED");
    expect(disRes.statusCode).toBe(403);

    // D. Supervisor assignment revoked after enqueueing -> live RBAC rejects (403)
    userMap.set("INT-001", makeIntern({ status: "ACTIVE", supervisorId: "SUP-999" }));
    const supCmd = createSignedWriteCommand({
      idempotencyKey: "idem-revoked-sup",
      namespace: NAMESPACE,
      operationType: "REVIEW_CORRECTION",
      targetScope: "intern:INT-001",
      actorUserId: "SUP-001",
      payload: { requestId: "COR-1", decision: "APPROVED", reviewNotes: "Approved" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    const supRes = await worker.processEntry({ streamEntryId: "4-0", envelope: supCmd });
    expect(supRes.state).toBe("FAILED");
    expect(supRes.statusCode).toBe(403);

    // E. Role demoted after enqueueing -> live RBAC rejects (403)
    userMap.set("SUP-001", makeIntern({ internId: "SUP-001", role: "INTERN", supervisorId: undefined }));
    const demotedCmd = createSignedWriteCommand({
      idempotencyKey: "idem-demoted",
      namespace: NAMESPACE,
      operationType: "REVIEW_CORRECTION",
      targetScope: "intern:INT-001",
      actorUserId: "SUP-001",
      payload: { requestId: "COR-1", decision: "APPROVED", reviewNotes: "Approved" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    const demRes = await worker.processEntry({ streamEntryId: "5-0", envelope: demotedCmd });
    expect(demRes.state).toBe("FAILED");
    expect(demRes.statusCode).toBe(403);

    expect(executedCount).toBe(0);
    await worker.stop();
  });

  it("handles durable journal crash recovery, post-dispatch expiry reconciliation, ambiguous-scope quarantine, lost ACKs, and duplicate/conflicting deliveries", async () => {
    let now = 1_800_000_000_000;
    const tmpDir = createTempDir();
    const journalPath = path.join(tmpDir, "staging.recovery-journal.json");

    const redis = new FakeUpstashStreamsClient(() => now);
    const queue = new UpstashWriteCommandQueue({
      client: redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
    });
    const users: AuthoritativeActorLookup = { findById: async () => makeIntern() };

    // 1. Simulate Sheets timeout AFTER commit (outcome unknown -> AMBIGUOUS -> quarantines scope!)
    let nextReconcile: ReconciledOutcome = { status: "UNKNOWN", reason: "Sheets readback timed out" };
    const journal1 = new FileRecoveryJournal(journalPath);
    const worker1 = new PcAuthoritativeWriterWorker({
      queue,
      journal: journal1,
      users,
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      nowMs: () => now,
      executeMutation: async () => {
        throw new Error("ETIMEDOUT after Google Sheets commit");
      },
      reconcileAmbiguous: async () => nextReconcile,
    });
    await worker1.start();

    const ambigCmd = createSignedWriteCommand({
      idempotencyKey: "idem-ambig-1",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
      signingSecret: CMD_SECRET,
      nowMs: now,
      ttlMs: 30_000,
    });
    await queue.enqueueCommand(ambigCmd, now);
    const [ambigRes] = await worker1.processCycle();
    expect(ambigRes?.state).toBe("AMBIGUOUS");
    expect(journal1.isScopeQuarantined("intern:INT-001")).not.toBeNull();

    // Conflicting new command for same intern MUST be rejected while quarantined!
    const conflictingCmd = createSignedWriteCommand({
      idempotencyKey: "idem-other-op",
      namespace: NAMESPACE,
      operationType: "TIME_OUT",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    await queue.enqueueCommand(conflictingCmd, now);
    const [blockedRes] = await worker1.processCycle();
    expect(blockedRes?.state).toBe("FAILED");
    expect(blockedRes?.statusCode).toBe(409);
    await worker1.stop();

    // 2. Simulate host restart + expiry AFTER dispatch: reload FileRecoveryJournal from disk,
    //    advance time past expiresAt, and verify reconciliation confirms COMMITTED!
    now += 60_000;
    nextReconcile = {
      status: "COMMITTED",
      statusCode: 201,
      resultData: { sessionId: "SES-RECONCILED-1" },
    };
    const journal2 = new FileRecoveryJournal(journalPath);
    let mutationCallsAfterRestart = 0;
    const worker2 = new PcAuthoritativeWriterWorker({
      queue,
      journal: journal2,
      users,
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      nowMs: () => now,
      executeMutation: async () => {
        mutationCallsAfterRestart += 1;
        return { statusCode: 201, resultData: { sessionId: "SES-SHOULD-NOT-RUN" } };
      },
      reconcileAmbiguous: async () => nextReconcile,
    });
    await worker2.start();

    // Reclaim unacked entry from Redis PEL -> reconciles COMMITTED without re-executing!
    const reclaimedResults = await worker2.processCycle({ reclaimPending: true, minIdleMs: 10_000 });
    expect(reclaimedResults[0]?.state).toBe("SUCCEEDED");
    expect(reclaimedResults[0]?.resultData?.sessionId).toBe("SES-RECONCILED-1");
    expect(mutationCallsAfterRestart).toBe(0);
    expect(journal2.isScopeQuarantined("intern:INT-001")).toBeNull();

    // 3. Duplicate delivery with same payload -> idempotent replay; different payload -> 409 conflict
    const dupReplay = await worker2.processEntry({ streamEntryId: "99-1", envelope: ambigCmd });
    expect(dupReplay.state).toBe("SUCCEEDED");
    expect(dupReplay.resultData?.idempotentReplay).toBe(true);

    const conflictPayloadCmd = createSignedWriteCommand({
      idempotencyKey: "idem-ambig-1",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001", extra: "mutated" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    const conflictPayloadRes = await worker2.processEntry({
      streamEntryId: "99-2",
      envelope: conflictPayloadCmd,
    });
    expect(conflictPayloadRes.state).toBe("FAILED");
    expect(conflictPayloadRes.statusCode).toBe(409);
    expect(conflictPayloadRes.errorCode).toBe(API_ERROR_CODES.IDEMPOTENCY_CONFLICT);

    // 4. Redis state loss + lost ACK: durable journal still prevents double write!
    redis.wipeState();
    const afterWipeReplay = await worker2.processEntry({ streamEntryId: "100-1", envelope: ambigCmd });
    expect(afterWipeReplay.state).toBe("SUCCEEDED");
    expect(afterWipeReplay.resultData?.idempotentReplay).toBe(true);
    expect(mutationCallsAfterRestart).toBe(0);

    await worker2.stop();
  });

  it("handles 20+ concurrent active interns, operation-status ownership/confidentiality, Redis outage, fail-closed budget ceiling, and bounded adaptive polling", async () => {
    let now = Date.UTC(2026, 11, 22, 2, 0, 0); // Tue 10:00 Asia/Manila (work hours)
    const redis = new FakeUpstashStreamsClient(() => now);
    const budget = new UpstashCommandBudgetTracker({ limit: 1000 });
    const queue = new UpstashWriteCommandQueue({
      client: redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
      budget,
    });

    const internProfiles = new Map<string, InternProfile>();
    for (let i = 1; i <= 22; i++) {
      const id = `INT-${String(i).padStart(3, "0")}`;
      internProfiles.set(
        id,
        makeIntern({
          internId: id,
          discordUserId: String(100000000000000000n + BigInt(i)),
        }),
      );
    }

    const worker = new PcAuthoritativeWriterWorker({
      queue,
      journal: new InMemoryRecoveryJournal(),
      users: { findById: async (id) => internProfiles.get(id) ?? null },
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      nowMs: () => now,
      executeMutation: async (cmd) => ({
        statusCode: 201,
        resultData: { internId: cmd.actorUserId, committed: true },
      }),
    });
    await worker.start();

    // 14 concurrent interns enqueue commands
    const commandIds: Array<{ internId: string; commandId: string }> = [];
    await Promise.all(
      Array.from(internProfiles.values()).map(async (intern) => {
        const cmd = createSignedWriteCommand({
          idempotencyKey: `discord:burst-${intern.internId}`,
          namespace: NAMESPACE,
          operationType: "TIME_IN",
          targetScope: `intern:${intern.internId}`,
          actorUserId: intern.internId,
          actorDiscordUserId: intern.discordUserId,
          payload: { discordUserId: intern.discordUserId },
          signingSecret: CMD_SECRET,
          nowMs: now,
        });
        await queue.enqueueCommand(cmd, now);
        commandIds.push({ internId: intern.internId, commandId: cmd.commandId });
      }),
    );

    const processed = await worker.processCycle({ batchSize: 25 });
    expect(processed).toHaveLength(22);
    expect(processed.every((r) => r.state === "SUCCEEDED")).toBe(true);

    // Operation status ownership & confidentiality: owner sees safe status, foreign intern gets null (404)
    const first = commandIds[0]!;
    const second = commandIds[1]!;
    const ownerView = await lookupOwnedOperationStatus({
      queue,
      commandId: first.commandId,
      actorUserId: first.internId,
    });
    expect(ownerView?.state).toBe("SUCCEEDED");
    expect(ownerView?.commandId).toBe(first.commandId);

    const foreignView = await lookupOwnedOperationStatus({
      queue,
      commandId: first.commandId,
      actorUserId: second.internId,
    });
    expect(foreignView).toBeNull();

    // Dispatcher returns explicit 202 PENDING_OR_UNCERTAIN (never fake success!) when worker stalls
    const dispatcher = new UpstashMutationDispatcher({
      queue,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
      distributedWritesEnabled: true,
      pollIntervalMs: 1,
      maxWaitMs: 3,
      sleep: async (ms) => {
        now += ms;
      },
      nowMs: () => now,
    });
    const pendingRes = await dispatcher.dispatchAndAwait({
      idempotencyKey: "idem-slow-worker",
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
    });
    expect(pendingRes.outcome).toBe("PENDING_OR_UNCERTAIN");
    expect(pendingRes.statusCode).toBe(202);

    // Verify signed result integrity
    const rawResult = await queue.getVerifiedResult(pendingRes.commandId);
    expect(rawResult).not.toBeNull();
    expect(
      verifySignedWriteResult(rawResult!, {
        signingSecret: CMD_SECRET,
        expectedNamespace: NAMESPACE,
      }).valid,
    ).toBe(true);

    // Adaptive polling intervals (burst -> work hours -> off-hours -> budget backoff)
    expect(computeAdaptivePollDelayMs({ nowMs: now, lastCommandAtMs: now - 5_000 })).toBe(2_000);
    expect(computeAdaptivePollDelayMs({ nowMs: now, lastCommandAtMs: null })).toBe(10_000);
    expect(
      computeAdaptivePollDelayMs({
        nowMs: Date.UTC(2026, 11, 22, 16, 0, 0), // 00:00 Asia/Manila off-hours
        lastCommandAtMs: null,
      }),
    ).toBe(60_000);
    expect(computeAdaptivePollDelayMs({ nowMs: now, budgetBackoffActive: true })).toBe(120_000);

    // Redis outage fails closed
    redis.outage = true;
    await expect(
      dispatcher.dispatchAndAwait({
        idempotencyKey: "idem-outage",
        operationType: "TIME_IN",
        targetScope: "intern:INT-001",
        actorUserId: "INT-001",
        payload: { discordUserId: "100000000000000001" },
      }),
    ).rejects.toThrow(/outage/i);
    redis.outage = false;

    // Budget ceiling fails closed before breaching free-tier cap
    budget.record(960);
    expect(budget.snapshot().backoffActive).toBe(true);
    expect(budget.snapshot().exhausted).toBe(true);
    await expect(queue.getActiveWriterLease()).rejects.toBeInstanceOf(SheetsDataError);

    await worker.stop();
  });

  it("enforces XLEN backpressure, terminal-only XDEL pruning, polling-vs-expiry alignment, manual stale-lock recovery, and unsafe-readback quarantine", async () => {
    const now = Date.UTC(2026, 11, 22, 16, 0, 0); // Off-hours (00:00 Manila)
    const redis = new FakeUpstashStreamsClient(() => now);
    const queue = new UpstashWriteCommandQueue({
      client: redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
      maxStreamLength: 2,
    });
    const users: AuthoritativeActorLookup = { findById: async () => makeIntern() };

    // 1. Stale OS lock file from dead PID fails closed until explicit operator recovery flag
    const tmpDir = createTempDir();
    const lockPath = path.join(tmpDir, "stale.lock");
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, ownerId: "dead-owner" }), "utf8");
    const lock = new ProcessSingleWriterLock(lockPath, "new-owner");
    expect(() => lock.acquire()).toThrow(/--recover-stale-lock/i);
    lock.acquire({ allowOperatorStaleLockRecovery: true });
    lock.release();

    // 2. Off-hours 60s polling rejects 30s attendance commands immediately (503) while allowing 180s admin/supervisor commands
    const worker = new PcAuthoritativeWriterWorker({
      queue,
      journal: new InMemoryRecoveryJournal(),
      users,
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      nowMs: () => now,
      executeMutation: async () => {
        throw new Error("Simulated Sheets timeout");
      },
      reconcileAmbiguous: async () => ({
        status: "NOT_COMMITTED",
        safeToClear: false,
        reason: "Single readback absence cannot prove earlier write will not commit.",
      }),
    });
    await worker.start({ pollIntervalMs: 60_000 });

    const shortAttendanceCmd = createSignedWriteCommand({
      idempotencyKey: "idem-offhours-timein",
      namespace: NAMESPACE,
      operationType: "TIME_IN",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { discordUserId: "100000000000000001" },
      signingSecret: CMD_SECRET,
      nowMs: now,
      ttlMs: 30_000,
    });
    await expect(queue.enqueueCommand(shortAttendanceCmd, now)).rejects.toMatchObject({
      statusCode: 503,
    });

    // 180s correction/supervisor command IS accepted during 60s off-hours polling
    const corrCmd1 = createSignedWriteCommand({
      idempotencyKey: "idem-offhours-corr-1",
      namespace: NAMESPACE,
      operationType: "SUBMIT_CORRECTION",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { reason: "Off-hours correction 1" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    const corrCmd2 = createSignedWriteCommand({
      idempotencyKey: "idem-offhours-corr-2",
      namespace: NAMESPACE,
      operationType: "SUBMIT_CORRECTION",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { reason: "Off-hours correction 2" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });
    const corrCmd3 = createSignedWriteCommand({
      idempotencyKey: "idem-offhours-corr-3",
      namespace: NAMESPACE,
      operationType: "SUBMIT_CORRECTION",
      targetScope: "intern:INT-001",
      actorUserId: "INT-001",
      payload: { reason: "Off-hours correction 3" },
      signingSecret: CMD_SECRET,
      nowMs: now,
    });

    // 3 concurrent enqueues against maxStreamLength=2 -> atomic Lua admits strictly 2 and rejects 1 with 503!
    const concurrentAdmissions = await Promise.allSettled([
      queue.enqueueCommand(corrCmd1, now),
      queue.enqueueCommand(corrCmd2, now),
      queue.enqueueCommand(corrCmd3, now),
    ]);
    expect(concurrentAdmissions.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(concurrentAdmissions.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(redis.stream).toHaveLength(2);

    // Processing corrCmd1 hits NOT_COMMITTED with safeToClear: false -> stays AMBIGUOUS & NOT deleted from stream!
    const results = await worker.processCycle({ batchSize: 1 });
    expect(results[0]?.state).toBe("AMBIGUOUS");
    // Unresolved AMBIGUOUS entry remains in stream (never pruned by XDEL!)
    expect(redis.stream).toHaveLength(2);

    await worker.stop();
  });

  it("traverses real HTTP /api/bot/time-in & /api/bot/time-out routes through dispatcher, signed Redis stream, PC writer, and AttendanceDataService", async () => {
    let now = Date.UTC(2026, 11, 22, 1, 0, 0); // Tue 09:00 Asia/Manila
    const botSecret = "bot-hmac-e2e-test-secret-32-chars-minimum-123";
    const redis = new FakeUpstashStreamsClient(() => now);
    const queue = new UpstashWriteCommandQueue({
      client: redis,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
    });

    // Minimal in-memory SheetsTransport using authoritative SHEET_SCHEMAS backing real AttendanceDataService
    const tabs = new Map<string, string[][]>([
      [
        SHEET_TABS.INTERNS,
        [
          [...SHEET_SCHEMAS[SHEET_TABS.INTERNS]],
          [
            "INT-001",
            "100000000000000001",
            "Test Intern",
            "intern@example.com",
            "Test University",
            "BSCS",
            "Team Takumi",
            "INTERN",
            "FALSE",
            "SUP-001",
            "Test Supervisor",
            "29160",
            "2026-12-14",
            "ACTIVE",
            "2026-12-14T00:00:00Z",
            "2026-12-14T00:00:00Z",
          ],
        ],
      ],
      [SHEET_TABS.ATTENDANCE_SESSIONS, [[...SHEET_SCHEMAS[SHEET_TABS.ATTENDANCE_SESSIONS]]]],
      [SHEET_TABS.DAILY_SUMMARY, [[...SHEET_SCHEMAS[SHEET_TABS.DAILY_SUMMARY]]]],
      [SHEET_TABS.INTERNSHIP_PROGRESS, [[...SHEET_SCHEMAS[SHEET_TABS.INTERNSHIP_PROGRESS]]]],
      [SHEET_TABS.HOLIDAYS, [[...SHEET_SCHEMAS[SHEET_TABS.HOLIDAYS]]]],
      [SHEET_TABS.CORRECTION_REQUESTS, [[...SHEET_SCHEMAS[SHEET_TABS.CORRECTION_REQUESTS]]]],
      [SHEET_TABS.ADJUSTMENT_LOGS, [[...SHEET_SCHEMAS[SHEET_TABS.ADJUSTMENT_LOGS]]]],
    ]);

    const fakeTransport: SheetsTransport = {
      async getValues(range: string) {
        const tab = range.split("!")[0]!.replace(/^'|'$/g, "");
        return (tabs.get(tab) ?? []).map((r) => [...r]);
      },
      async appendRow(range: string, row: string[]) {
        const tab = range.split("!")[0]!.replace(/^'|'$/g, "");
        const existing = tabs.get(tab) ?? [];
        existing.push([...row]);
        tabs.set(tab, existing);
      },
      async updateRow(range: string, row: string[]) {
        const tab = range.split("!")[0]!.replace(/^'|'$/g, "");
        const rowMatch = /!A(\d+)/.exec(range);
        const rowIdx = rowMatch ? Number(rowMatch[1]) - 1 : 0;
        const existing = tabs.get(tab) ?? [];
        existing[rowIdx] = [...row];
        tabs.set(tab, existing);
      },
      async batchUpdateValues(data) {
        for (const item of data) {
          const tab = item.range.split("!")[0]!.replace(/^'|'$/g, "");
          const rowMatch = /!A(\d+)/.exec(item.range);
          const startRow = rowMatch ? Number(rowMatch[1]) - 1 : 0;
          const existing = tabs.get(tab) ?? [];
          for (let i = 0; i < item.values.length; i++) {
            existing[startRow + i] = [...item.values[i]!];
          }
          tabs.set(tab, existing);
        }
      },
      async clearRange() {},
    };

    const users = new SheetsUserRepository(fakeTransport);
    const attendance = new SheetsAttendanceRepository(fakeTransport);
    const corrections = new SheetsCorrectionRepository(fakeTransport);
    const auditLogs = new SheetsAuditLogRepository(fakeTransport);
    const holidays = new SheetsHolidayRepository(fakeTransport);
    const dataService = new AttendanceDataService({
      users,
      attendance,
      corrections,
      auditLogs,
      holidays,
      locks: new InProcessWriteLockManager(),
    });

    const worker = new PcAuthoritativeWriterWorker({
      queue,
      journal: new InMemoryRecoveryJournal(),
      users: { findById: (id) => users.findByInternId(id) },
      signingSecret: CMD_SECRET,
      namespace: NAMESPACE,
      nowMs: () => now,
      executeMutation: async (cmd, actor) => {
        if (cmd.operationType === "TIME_IN") {
          const data = await dataService.recordTimeIn({
            internId: actor.internId,
            nowTimestamp: String(cmd.payload.requestedAt ?? cmd.issuedAt),
            idempotencyKey: cmd.idempotencyKey,
            source: "DISCORD",
          });
          return { statusCode: 201, resultData: data as unknown as Record<string, unknown> };
        }
        const data = await dataService.recordTimeOut({
          internId: actor.internId,
          nowTimestamp: String(cmd.payload.requestedAt ?? cmd.issuedAt),
          idempotencyKey: cmd.idempotencyKey,
        });
        return { statusCode: 200, resultData: data as unknown as Record<string, unknown> };
      },
    });
    await worker.start({ pollIntervalMs: 10_000 });

    // Dispatcher processes worker cycle on poll sleep to simulate live async PC writer
    const dispatcher = new UpstashMutationDispatcher({
      queue,
      namespace: NAMESPACE,
      signingSecret: CMD_SECRET,
      distributedWritesEnabled: true,
      pollIntervalMs: 5,
      maxWaitMs: 50,
      sleep: async () => {
        await worker.processCycle({ batchSize: 5 });
      },
      nowMs: () => now,
    });

    setAppRuntimeForTests({
      authConfig: {
        nodeEnv: "test",
        appBaseUrl: "https://hiraiya-dtr-staging.vercel.app",
        appOrigin: "https://hiraiya-dtr-staging.vercel.app",
        trustedCsrfOrigins: ["https://hiraiya-dtr-staging.vercel.app"],
        sessionSecret: "session-secret-32-chars-minimum-1234",
        botApiSharedSecret: botSecret,
        discordClientId: "123",
        discordClientSecret: "456",
        discordRedirectUri: "https://hiraiya-dtr-staging.vercel.app/api/auth/discord/callback",
        discordGuildId: null,
        discordInternRoleIds: [],
        trustedProxyCount: 1,
        secureCookies: true,
      },
      discordOAuth: {} as never,
      users,
      attendance,
      corrections,
      auditLogs,
      adminAudit: {} as never,
      holidays,
      locks: new InProcessWriteLockManager(),
      dataService,
      nonceCache: new NonceReplayCache(),
      oauthStateStore: new OAuthStateNonceStore(),
      rateLimiter: new SlidingWindowRateLimiter(),
      mutationDispatcher: dispatcher,
      nowIso: () => new Date(now).toISOString(),
      nowMs: () => now,
    } as AppRuntime);

    try {
      const makeSignedBotRequest = (pathname: string, idemKey: string) => {
        const rawBody = JSON.stringify({ discordUserId: "100000000000000001" });
        const ts = String(Math.floor(now / 1000));
        const nonce = crypto.randomBytes(12).toString("hex");
        const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");
        const canonical = buildCanonicalBotSigningStringV1({
          version: BOT_SIGNATURE_VERSION,
          method: "POST",
          pathname,
          search: "",
          timestamp: ts,
          nonce,
          idempotencyKey: idemKey,
          bodySha256Hex: bodyHash,
        });
        const sig = crypto.createHmac("sha256", botSecret).update(canonical).digest("hex");
        return new Request(`https://hiraiya-dtr-staging.vercel.app${pathname}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [BOT_AUTH_HEADERS.VERSION]: BOT_SIGNATURE_VERSION,
            [BOT_AUTH_HEADERS.TIMESTAMP]: ts,
            [BOT_AUTH_HEADERS.NONCE]: nonce,
            [BOT_AUTH_HEADERS.SIGNATURE]: sig,
            [BOT_AUTH_HEADERS.IDEMPOTENCY_KEY]: idemKey,
          },
          body: rawBody,
        });
      };

      // E2E Time In
      const timeInResp = await botTimeInPost(
        makeSignedBotRequest("/api/bot/time-in", "discord:e2e-timein-1"),
      );
      expect(timeInResp.status).toBe(201);
      const timeInJson = (await timeInResp.json()) as { ok: boolean; data: { session: { status: string } } };
      expect(timeInJson.ok).toBe(true);
      expect(timeInJson.data.session.status).toBe("ACTIVE");
      // Terminal entry was pruned by XACK + XDEL
      expect(redis.stream).toHaveLength(0);

      // E2E Time Out (1 minute later, within active writer heartbeat)
      now += 60_000;
      const timeOutResp = await botTimeOutPost(
        makeSignedBotRequest("/api/bot/time-out", "discord:e2e-timeout-1"),
      );
      expect(timeOutResp.status).toBe(200);
      const timeOutJson = (await timeOutResp.json()) as { ok: boolean; data: { session: { status: string } } };
      expect(timeOutJson.ok).toBe(true);
      expect(timeOutJson.data.session.status).toBe("COMPLETED");

      // Verify parsePendingOperationResponse recognizes HTTP 202 PENDING_OR_UNCERTAIN cleanly
      const pending = parsePendingOperationResponse(202, {
        ok: true,
        data: {
          outcome: "PENDING_OR_UNCERTAIN",
          commandId: "CMD-12345678-9999",
          state: "QUEUED",
          statusUrl: "/api/operations/CMD-12345678-9999",
          message: "Pending confirmation",
        },
      });
      expect(pending?.commandId).toBe("CMD-12345678-9999");
      expect(parsePendingOperationResponse(200, { ok: true, data: {} })).toBeNull();
    } finally {
      setAppRuntimeForTests(null);
      await worker.stop();
    }
  });
});

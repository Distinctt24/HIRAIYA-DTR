import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  AttendanceDataService,
  CachedSheetsTransport,
  GoogleSheetsTransport,
  InProcessWriteLockManager,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsUserRepository,
  parseGoogleSheetsConfig,
} from "@/lib/sheets";
import { FetchUpstashCommandClient } from "@/lib/state/upstash-rest";
import {
  FileRecoveryJournal,
  ProcessSingleWriterLock,
} from "@/lib/writer/recovery-journal";
import {
  UpstashWriteCommandQueue,
  computeAdaptivePollDelayMs,
} from "@/lib/writer/upstash-command-queue";
import { PcAuthoritativeWriterWorker } from "@/lib/writer/pc-writer-worker";

/**
 * Standalone outbound-only PC authoritative writer entrypoint.
 *
 * SECURITY & OPERATIONAL INVARIANTS:
 * - Never opens an inbound TCP port or requires a tunnel.
 * - Exclusively holds write-capable Google Sheets Service Account credentials.
 * - Refuses to start unless `WRITER_COORDINATION_MODE=upstash_pc_writer` and
 *   `DISTRIBUTED_WRITES_ENABLED=true` are explicitly configured.
 * - Enforces both an OS-level lock file and an exclusive Redis writer lease.
 */
export async function runPcWriterMain(): Promise<void> {
  const config = parseGoogleSheetsConfig(process.env);
  if (config.coordinationMode !== "upstash_pc_writer" || !config.upstashRedis || !config.writeCommandSigningSecret) {
    throw new Error(
      "PC writer requires WRITER_COORDINATION_MODE=upstash_pc_writer with valid Upstash Redis and WRITE_COMMAND_SIGNING_SECRET.",
    );
  }
  if (!config.distributedWritesEnabled) {
    throw new Error(
      "Refusing to start PC writer while DISTRIBUTED_WRITES_ENABLED=false (fail-closed staging safeguard).",
    );
  }

  const runtimeDir = path.resolve(process.cwd(), ".hiraiya-writer-state");
  const lockPath = path.join(runtimeDir, `${config.upstashRedis.namespace}.writer.lock`);
  const journalPath = path.join(runtimeDir, `${config.upstashRedis.namespace}.recovery-journal.json`);

  const upstashClient = new FetchUpstashCommandClient({
    restUrl: config.upstashRedis.restUrl,
    restToken: config.upstashRedis.restToken,
  });

  const queue = new UpstashWriteCommandQueue({
    client: upstashClient,
    namespace: config.upstashRedis.namespace,
    signingSecret: config.writeCommandSigningSecret,
  });

  const journal = new FileRecoveryJournal(journalPath);
  const ownerId = `pc-writer-${process.pid}-${Date.now()}`;
  const processLock = new ProcessSingleWriterLock(lockPath, ownerId);

  // Authoritative local single-writer Sheets runtime (write-capable SA lives ONLY on PC)
  const rawTransport = new GoogleSheetsTransport({
    ...config,
    coordinationMode: "single_instance",
    singleInstanceWriterMode: true,
    distributedWritesEnabled: true,
    cacheTtlMs: 0,
    writeCommandSigningSecret: null,
    upstashRedis: null,
  });
  const transport = new CachedSheetsTransport(rawTransport, { ttlMs: 0 });
  const users = new SheetsUserRepository(transport);
  const attendance = new SheetsAttendanceRepository(transport);
  const corrections = new SheetsCorrectionRepository(transport);
  const auditLogs = new SheetsAuditLogRepository(transport);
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

  const worker = new PcAuthoritativeWriterWorker({
    queue,
    journal,
    users: { findById: (id) => users.findByInternId(id) },
    signingSecret: config.writeCommandSigningSecret,
    namespace: config.upstashRedis.namespace,
    ownerId,
    processLock,
    executeMutation: async (cmd, actor) => {
      const nowTimestamp =
        typeof cmd.payload.requestedAt === "string" && cmd.payload.requestedAt.length > 0
          ? cmd.payload.requestedAt
          : cmd.issuedAt;
      const actorCtx = {
        userId: actor.internId,
        fullName: actor.fullName,
        role: actor.role,
      };
      switch (cmd.operationType) {
        case "TIME_IN": {
          const data = await dataService.recordTimeIn({
            internId: actor.internId,
            nowTimestamp,
            idempotencyKey: cmd.idempotencyKey,
            source: "DISCORD",
          });
          return {
            statusCode: data.idempotentReplay ? 200 : 201,
            resultData: data as unknown as Record<string, unknown>,
          };
        }
        case "TIME_OUT": {
          const data = await dataService.recordTimeOut({
            internId: actor.internId,
            nowTimestamp,
            idempotencyKey: cmd.idempotencyKey,
          });
          return { statusCode: 200, resultData: data as unknown as Record<string, unknown> };
        }
        case "SUBMIT_CORRECTION": {
          const data = await dataService.submitCorrectionRequest({
            internId: actor.internId,
            idempotencyKey: cmd.idempotencyKey,
            nowTimestamp,
            attendanceDate: String(cmd.payload.attendanceDate ?? ""),
            requestType: cmd.payload.requestType as never,
            targetSessionId: (cmd.payload.targetSessionId as string | null) ?? null,
            proposedStartTimestamp: (cmd.payload.proposedStartTimestamp as string | null) ?? null,
            proposedEndTimestamp: (cmd.payload.proposedEndTimestamp as string | null) ?? null,
            reason: String(cmd.payload.reason ?? ""),
          });
          return { statusCode: 201, resultData: data as unknown as Record<string, unknown> };
        }
        case "REVIEW_CORRECTION": {
          const data = await dataService.reviewCorrectionRequest({
            requestId: String(cmd.payload.requestId ?? ""),
            actor: actorCtx,
            decision: cmd.payload.decision as "APPROVED" | "REJECTED",
            reviewNotes: String(cmd.payload.reviewNotes ?? ""),
            idempotencyKey: cmd.idempotencyKey,
            nowTimestamp,
          });
          return { statusCode: 200, resultData: data as unknown as Record<string, unknown> };
        }
        case "SUPERVISOR_ADD_SESSION":
        case "SUPERVISOR_EDIT_SESSION": {
          const data = await dataService.applySupervisorAdjustment({
            actor: actorCtx,
            internId: String(cmd.payload.internId ?? ""),
            actionType: cmd.payload.actionType as never,
            targetSessionId: (cmd.payload.targetSessionId as string | null) ?? null,
            patch: {
              attendanceDate: (cmd.payload.attendanceDate as string | undefined) ?? undefined,
              startTimestamp: (cmd.payload.startTimestamp as string | undefined) ?? undefined,
              endTimestamp: (cmd.payload.endTimestamp as string | null | undefined) ?? undefined,
              remarks: (cmd.payload.remarks as string | undefined) ?? undefined,
            },
            reason: String(cmd.payload.reason ?? ""),
            idempotencyKey: cmd.idempotencyKey,
            nowTimestamp,
          });
          return {
            statusCode: cmd.operationType === "SUPERVISOR_ADD_SESSION" ? 201 : 200,
            resultData: data as unknown as Record<string, unknown>,
          };
        }
        default:
          throw new Error(`Unsupported command operationType: ${cmd.operationType}`);
      }
    },
  });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.info("[hiraiya-writer] Shutting down PC writer gracefully...");
    await worker.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  const allowOperatorStaleLockRecovery = process.argv.includes("--recover-stale-lock");
  const initialPollMs = computeAdaptivePollDelayMs({ nowMs: Date.now() });
  await worker.start({
    allowOperatorStaleLockRecovery,
    pollIntervalMs: initialPollMs,
  });
  console.info(
    `[hiraiya-writer] Active (namespace=${config.upstashRedis.namespace}, owner=${ownerId}, pollIntervalMs=${initialPollMs})`,
  );

  let lastCommandAtMs: number | null = null;
  let lastReclaimAtMs = Date.now();

  while (!stopping) {
    const now = Date.now();
    const shouldReclaim = now - lastReclaimAtMs >= 300_000;
    const processed = await worker.processCycle({
      reclaimPending: shouldReclaim,
      minIdleMs: 30_000,
      batchSize: 5,
    });
    if (shouldReclaim) lastReclaimAtMs = now;
    if (processed.length > 0) lastCommandAtMs = Date.now();

    const delayMs = computeAdaptivePollDelayMs({
      nowMs: Date.now(),
      lastCommandAtMs,
      budgetBackoffActive: queue.budget.snapshot().backoffActive,
    });
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPcWriterMain().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[hiraiya-writer] Fatal startup error: ${msg}`);
    process.exit(1);
  });
}

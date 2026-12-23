import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  AttendanceDataService,
  GoogleSheetsTransport,
  InProcessWriteLockManager,
  RegistrationOnboardingService,
  ShiftAttendanceService,
  SheetsAdminAuditRepository,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsQuotaPacer,
  SheetsRegistrationRequestRepository,
  SheetsShiftEventRepository,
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
import { createPcWriterCommandExecutor } from "@/lib/writer/pc-writer-executor";

export const PC_WRITER_BATCH_SIZE = 20;
export const PC_WRITER_SINGLE_WRITER_CACHE_TTL_MS = 15_000;

/**
 * Standalone outbound-only PC authoritative writer entrypoint.
 *
 * SECURITY & OPERATIONAL INVARIANTS:
 * - Never opens an inbound TCP port or requires a tunnel.
 * - Exclusively holds write-capable Google Sheets Service Account credentials.
 * - Refuses to start unless `WRITER_COORDINATION_MODE=upstash_pc_writer` and
 *   `DISTRIBUTED_WRITES_ENABLED=true` are explicitly configured.
 * - Enforces both an OS-level lock file and an exclusive Redis writer lease.
 * - Uses single-writer write-invalidated read caching (15s TTL; every write
 *   immediately invalidates the affected tab including `Interns`) + distinct
 *   read/write quota pacing (54 req/min each) + immediate backlog draining
 *   without unnecessary inter-batch sleep so 20–30 intern simultaneous bursts
 *   process reliably without violating single-writer serialization.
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

  // Authoritative local single-writer Sheets runtime (write-capable SA lives ONLY on PC).
  // Because this process is the SOLE authoritative writer, write-invalidated tab caching
  // (including `Interns`, which is invalidated immediately on any ADMIN_* user write)
  // eliminates redundant per-command Sheets reads during 20–30 intern attendance bursts.
  const quotaPacer = new SheetsQuotaPacer({
    maxReadsPerMinute: 54,
    maxWritesPerMinute: 54,
  });
  const transport = new GoogleSheetsTransport(
    {
      ...config,
      coordinationMode: "single_instance",
      singleInstanceWriterMode: true,
      distributedWritesEnabled: true,
      cacheTtlMs: PC_WRITER_SINGLE_WRITER_CACHE_TTL_MS,
      writeCommandSigningSecret: null,
      upstashRedis: null,
    },
    {
      cacheOptions: {
        ttlMs: PC_WRITER_SINGLE_WRITER_CACHE_TTL_MS,
        nonCacheableTabs: [],
      },
      quotaPacer,
    },
  );
  const users = new SheetsUserRepository(transport);
  const attendance = new SheetsAttendanceRepository(transport);
  const corrections = new SheetsCorrectionRepository(transport);
  const auditLogs = new SheetsAuditLogRepository(transport);
  const adminAudit = new SheetsAdminAuditRepository(transport);
  const holidays = new SheetsHolidayRepository(transport);
  const shiftEvents = new SheetsShiftEventRepository(transport);
  const registrations = new SheetsRegistrationRequestRepository(transport);
  const locks = new InProcessWriteLockManager();
  const dataService = new AttendanceDataService({
    users,
    attendance,
    corrections,
    auditLogs,
    holidays,
    locks,
    shiftEvents,
  });
  const shiftService = new ShiftAttendanceService({
    shiftEvents,
    users,
    holidays,
    locks,
  });
  const adminServices = { users, holidays, adminAudit, dataService, locks };
  const onboardingService = new RegistrationOnboardingService({
    registrations,
    users,
    adminAudit,
    adminServices,
    locks,
  });

  const executeMutation = createPcWriterCommandExecutor({
    ...adminServices,
    shiftService,
    onboardingService,
  });

  const worker = new PcAuthoritativeWriterWorker({
    queue,
    journal,
    users: { findById: (id) => users.findByInternId(id) },
    signingSecret: config.writeCommandSigningSecret,
    namespace: config.upstashRedis.namespace,
    ownerId,
    processLock,
    executeMutation,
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
    `[hiraiya-writer] Active (namespace=${config.upstashRedis.namespace}, owner=${ownerId}, pollIntervalMs=${initialPollMs}, batchSize=${PC_WRITER_BATCH_SIZE})`,
  );

  let lastCommandAtMs: number | null = null;
  let lastReclaimAtMs = Date.now();

  while (!stopping) {
    const now = Date.now();
    const shouldReclaim = now - lastReclaimAtMs >= 300_000;
    const processed = await worker.processCycle({
      reclaimPending: shouldReclaim,
      minIdleMs: 30_000,
      batchSize: PC_WRITER_BATCH_SIZE,
    });
    if (shouldReclaim) lastReclaimAtMs = now;
    if (processed.length > 0) lastCommandAtMs = Date.now();

    // Adaptive queue draining: if a full batch was consumed, more commands may still
    // be queued — drain immediately without injecting an unnecessary inter-batch sleep.
    if (processed.length >= PC_WRITER_BATCH_SIZE && !stopping) {
      continue;
    }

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

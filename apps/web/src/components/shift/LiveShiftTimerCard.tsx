"use client";

import { useEffect, useMemo, useState } from "react";
import {
  formatSecondsAsHms,
  formatSecondsAsMmSs,
  reconstructShiftSnapshot,
  type ShiftSnapshot,
} from "@hiraiya/core";

export interface LiveShiftTimerCardProps {
  readonly snapshot: ShiftSnapshot;
  readonly serverGeneratedAtIso: string;
}

/**
 * Presentation-only live shift countdown reconstructed deterministically from
 * authoritative server `ShiftEvent` snapshots using `@hiraiya/core`.
 * Performs ZERO per-second API, Redis, or Google Sheets polling.
 * Recovers accurately across page reload, browser suspension, midnight rollover,
 * future official rounded start, automatic break overflow, and unlimited pauses.
 */
export function LiveShiftTimerCard({
  snapshot,
  serverGeneratedAtIso,
}: LiveShiftTimerCardProps) {
  const [elapsedSinceLoadMs, setElapsedSinceLoadMs] = useState(0);

  useEffect(() => {
    if (snapshot.state === "CLOSED" || snapshot.state === "OFF_DUTY") {
      setElapsedSinceLoadMs(0);
      return;
    }
    const baseMs = Date.parse(serverGeneratedAtIso);
    const computeDelta = () => {
      if (!Number.isFinite(baseMs)) return 0;
      return Math.max(0, Date.now() - baseMs);
    };
    setElapsedSinceLoadMs(computeDelta());
    const id = setInterval(() => {
      setElapsedSinceLoadMs(computeDelta());
    }, 1000);
    return () => clearInterval(id);
  }, [snapshot.state, serverGeneratedAtIso]);

  const liveSnapshot = useMemo(() => {
    if (
      snapshot.state === "CLOSED" ||
      snapshot.state === "OFF_DUTY" ||
      snapshot.events.length === 0
    ) {
      return snapshot;
    }
    const baseMs = Date.parse(serverGeneratedAtIso);
    const projectedNowIso = Number.isFinite(baseMs)
      ? new Date(baseMs + elapsedSinceLoadMs).toISOString()
      : new Date().toISOString();
    return (
      reconstructShiftSnapshot(snapshot.events, projectedNowIso, {
        requiresSupervisorApproval: snapshot.requiresSupervisorApproval,
      }) ?? snapshot
    );
  }, [snapshot, serverGeneratedAtIso, elapsedSinceLoadMs]);

  const stateLabel: Record<ShiftSnapshot["state"], string> = {
    OFF_DUTY: "Off Duty",
    WORKING: liveSnapshot.awaitingOfficialStart
      ? "Awaiting Official Shift Start"
      : "Working",
    ON_BREAK:
      liveSnapshot.activeOverflowBucket === "EXCESS"
        ? "On Break · Excess Break Active"
        : liveSnapshot.activeBreakType
          ? `On Break (${liveSnapshot.activeBreakType} · Timer Frozen)`
          : "On Break (Timer Frozen)",
    PAUSED: "Session Paused (Timer Frozen)",
    CLOSED: "Shift Closed",
  };

  const b = liveSnapshot.breaks;
  const elig = liveSnapshot.breakEligibility;

  return (
    <section
      aria-label="Active Flexible Shift Timer"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Tokimori · 時守 Flexible Shift ({liveSnapshot.attributionDate} · Asia/Manila)
          </p>
          <h2 className="text-lg font-bold text-[#354d5c]">
            {stateLabel[liveSnapshot.state]}
            {liveSnapshot.isOvernight ? " · Overnight Shift" : ""}
          </h2>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
            liveSnapshot.state === "WORKING"
              ? "bg-emerald-50 text-emerald-700"
              : liveSnapshot.state === "ON_BREAK" && liveSnapshot.excessBreakSeconds > 0
                ? "bg-red-50 text-red-700"
                : liveSnapshot.state === "ON_BREAK" || liveSnapshot.state === "PAUSED"
                  ? "bg-amber-50 text-amber-800"
                  : "bg-slate-100 text-slate-700"
          }`}
        >
          {liveSnapshot.state}
        </span>
      </div>

      {liveSnapshot.awaitingOfficialStart && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Official rounded shift starts at{" "}
          <strong className="font-mono">{liveSnapshot.officialTimeInTimestamp}</strong> (in{" "}
          <strong className="font-mono">
            {formatSecondsAsHms(liveSnapshot.secondsUntilOfficialStart)}
          </strong>
          ). Active work remains <code>00:00:00</code> until the official start time.
        </div>
      )}

      {/* Primary Shift Counters */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Active Work Remaining</p>
          <p className="mt-1 font-mono text-xl font-bold text-[#354d5c]">
            {formatSecondsAsHms(liveSnapshot.remainingWorkSeconds)}
          </p>
          <p className="text-xs text-slate-500">
            Completed: {formatSecondsAsHms(liveSnapshot.activeWorkSeconds)}
            {liveSnapshot.excessWorkSeconds > 0
              ? ` (+${formatSecondsAsHms(liveSnapshot.excessWorkSeconds)} excess)`
              : ""}
          </p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Total Break Allowance Left</p>
          <p className="mt-1 font-mono text-xl font-bold text-[#354d5c]">
            {formatSecondsAsHms(b.totalRemainingSeconds)}
          </p>
          <p className="text-xs text-slate-500">
            Consumed: {formatSecondsAsHms(b.totalConsumedSeconds)}
            {liveSnapshot.state === "ON_BREAK" && liveSnapshot.activeOverflowBucket
              ? ` · Now: ${liveSnapshot.activeOverflowBucket}`
              : ""}
          </p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Excess Break</p>
          <p
            className={`mt-1 font-mono text-xl font-bold ${
              liveSnapshot.excessBreakSeconds > 0 ? "text-red-700" : "text-slate-700"
            }`}
          >
            {formatSecondsAsHms(liveSnapshot.excessBreakSeconds)}
          </p>
          <p className="text-xs text-slate-500">Strict zero-grace exception tracking</p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Session Pause</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-700">
            {formatSecondsAsHms(liveSnapshot.pausedSeconds)}
          </p>
          <p className="text-xs text-slate-500">Non-creditable · Unlimited pause</p>
        </div>
      </div>

      {/* Three-Component Break Allowance Breakdown (LB / B1 / B2) */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#354d5c]">LUNCH BREAK (LB · 30m)</span>
            <span className="font-mono font-semibold text-slate-700">
              {formatSecondsAsMmSs(b.lbRemainingSeconds)} left
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {elig.lbAvailable
              ? `Available · Used ${formatSecondsAsMmSs(b.lbConsumedSeconds)} (overflow: LB → B1 → B2)`
              : elig.lbReason ?? "Unavailable"}
          </p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#354d5c]">BREAK 1 (B1 · 15m)</span>
            <span className="font-mono font-semibold text-slate-700">
              {formatSecondsAsMmSs(b.b1RemainingSeconds)} left
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {elig.b1Available
              ? `Available · Used ${formatSecondsAsMmSs(b.b1ConsumedSeconds)} (overflow: B1 → B2)`
              : elig.b1Reason ?? "Unavailable"}
          </p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#354d5c]">BREAK 2 (B2 · 15m)</span>
            <span className="font-mono font-semibold text-slate-700">
              {formatSecondsAsMmSs(b.b2RemainingSeconds)} left
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {elig.b2Available
              ? `Available · Used ${formatSecondsAsMmSs(b.b2ConsumedSeconds)}`
              : elig.b2Reason ?? "Locked until Break 1 is consumed"}
          </p>
        </div>
      </div>

      {/* Authoritative Timestamps & Completion Projection */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Official Time In: <strong className="font-mono">{liveSnapshot.officialTimeInTimestamp}</strong>{" "}
          (Actual: <span className="font-mono">{liveSnapshot.timeInTimestamp}</span>)
        </span>
        {liveSnapshot.timeOutTimestamp ? (
          <span>
            Official Time Out:{" "}
            <strong className="font-mono">
              {liveSnapshot.officialTimeOutTimestamp ?? liveSnapshot.timeOutTimestamp}
            </strong>{" "}
            (Actual: <span className="font-mono">{liveSnapshot.timeOutTimestamp}</span>)
          </span>
        ) : liveSnapshot.remainingWorkSeconds === 0 ? (
          <span className="font-semibold text-emerald-700">
            8-hour active work target met — ready for Time Out via Tokimori on Discord.
          </span>
        ) : liveSnapshot.expectedCompletionTimestamp && liveSnapshot.state === "WORKING" ? (
          <span>Est. Completion: {liveSnapshot.expectedCompletionTimestamp}</span>
        ) : null}
      </div>
    </section>
  );
}

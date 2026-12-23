"use client";

import { useEffect, useState } from "react";
import {
  SHIFT_BREAK_ALLOWANCE_SECONDS,
  SHIFT_WORK_TARGET_SECONDS,
  formatSecondsAsHms,
  type ShiftSnapshot,
} from "@hiraiya/core";

export interface LiveShiftTimerCardProps {
  readonly snapshot: ShiftSnapshot;
  readonly serverGeneratedAtIso: string;
}

/**
 * Presentation-only live shift countdown reconstructed from authoritative server
 * timestamps. Performs ZERO per-second API, Redis, or Google Sheets polling.
 * Freezes remaining work during ON_BREAK and PAUSED; tracks break overage >3,600s.
 */
export function LiveShiftTimerCard({
  snapshot,
  serverGeneratedAtIso,
}: LiveShiftTimerCardProps) {
  const [elapsedSinceLoadSec, setElapsedSinceLoadSec] = useState(0);

  useEffect(() => {
    if (snapshot.state === "CLOSED" || snapshot.state === "OFF_DUTY") {
      setElapsedSinceLoadSec(0);
      return;
    }
    const baseMs = Date.parse(serverGeneratedAtIso);
    const computeDelta = () => {
      if (!Number.isFinite(baseMs)) return 0;
      return Math.max(0, Math.floor((Date.now() - baseMs) / 1000));
    };
    setElapsedSinceLoadSec(computeDelta());
    const id = setInterval(() => {
      setElapsedSinceLoadSec(computeDelta());
    }, 1000);
    return () => clearInterval(id);
  }, [snapshot.state, serverGeneratedAtIso]);

  const activeWorkSec =
    snapshot.state === "WORKING"
      ? snapshot.activeWorkSeconds + elapsedSinceLoadSec
      : snapshot.activeWorkSeconds;
  const breakSec =
    snapshot.state === "ON_BREAK"
      ? snapshot.breakSeconds + elapsedSinceLoadSec
      : snapshot.breakSeconds;
  const pausedSec =
    snapshot.state === "PAUSED"
      ? snapshot.pausedSeconds + elapsedSinceLoadSec
      : snapshot.pausedSeconds;

  const remainingWorkSec = Math.max(0, SHIFT_WORK_TARGET_SECONDS - activeWorkSec);
  const excessWorkSec = Math.max(0, activeWorkSec - SHIFT_WORK_TARGET_SECONDS);
  const remainingBreakSec = Math.max(0, SHIFT_BREAK_ALLOWANCE_SECONDS - breakSec);
  const excessBreakSec = Math.max(0, breakSec - SHIFT_BREAK_ALLOWANCE_SECONDS);

  const stateLabel: Record<ShiftSnapshot["state"], string> = {
    OFF_DUTY: "Off Duty",
    WORKING: "Working",
    ON_BREAK: "On Break (Timer Frozen)",
    PAUSED: "Session Paused (Timer Frozen)",
    CLOSED: "Shift Closed",
  };

  return (
    <section
      aria-label="Active Flexible Shift Timer"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Flexible Shift Attendance ({snapshot.attributionDate} · Asia/Manila)
          </p>
          <h2 className="text-lg font-bold text-[#354d5c]">
            {stateLabel[snapshot.state]}
            {snapshot.isOvernight ? " · Overnight Shift" : ""}
          </h2>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
            snapshot.state === "WORKING"
              ? "bg-emerald-50 text-emerald-700"
              : snapshot.state === "ON_BREAK" || snapshot.state === "PAUSED"
                ? "bg-amber-50 text-amber-800"
                : "bg-slate-100 text-slate-700"
          }`}
        >
          {snapshot.state}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Remaining Work</p>
          <p className="mt-1 font-mono text-xl font-bold text-[#354d5c]">
            {formatSecondsAsHms(remainingWorkSec)}
          </p>
          <p className="text-xs text-slate-500">
            Active: {formatSecondsAsHms(activeWorkSec)}
            {excessWorkSec > 0 ? ` (+${formatSecondsAsHms(excessWorkSec)} excess)` : ""}
          </p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Break Allowance Left</p>
          <p className="mt-1 font-mono text-xl font-bold text-[#354d5c]">
            {formatSecondsAsHms(remainingBreakSec)}
          </p>
          <p className="text-xs text-slate-500">
            Consumed: {formatSecondsAsHms(breakSec)}
          </p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Excess Break Overage</p>
          <p
            className={`mt-1 font-mono text-xl font-bold ${
              excessBreakSec > 0 ? "text-red-700" : "text-slate-700"
            }`}
          >
            {formatSecondsAsHms(excessBreakSec)}
          </p>
          <p className="text-xs text-slate-500">Strict 01:00:00 limit (0 grace)</p>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500">Paused Duration</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-700">
            {formatSecondsAsHms(pausedSec)}
          </p>
          <p className="text-xs text-slate-500">Non-creditable pause time</p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>Time In: {snapshot.timeInTimestamp}</span>
        {snapshot.timeOutTimestamp ? (
          <span>Time Out: {snapshot.timeOutTimestamp}</span>
        ) : remainingWorkSec === 0 ? (
          <span className="font-semibold text-emerald-700">
            8-hour active work target met — ready for Time Out via JOEY.
          </span>
        ) : snapshot.expectedCompletionTimestamp && snapshot.state === "WORKING" ? (
          <span>Est. Completion: {snapshot.expectedCompletionTimestamp}</span>
        ) : null}
      </div>
    </section>
  );
}

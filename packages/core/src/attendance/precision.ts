/**
 * Precision-safe integer-minute conversion and presentation helpers.
 *
 * Precision Strategy (Phase 7A):
 * 1. Exact session durations are computed in integer milliseconds (endMs - startMs).
 * 2. When aggregating multiple sessions for a single attendance date, exact
 *    milliseconds are summed FIRST and converted to whole completed minutes ONCE
 *    at the daily boundary via Math.floor(totalMs / 60_000). This avoids
 *    cumulative rounding drift caused by rounding each session independently.
 * 3. All downstream daily, monthly, and cumulative calculations operate strictly
 *    on non-negative safe integer minutes.
 * 4. Decimal hours (e.g., "8.00") are formatted exclusively at presentation time.
 */

import { MS_PER_MINUTE } from "./timezone";

export function assertSafeMinutes(minutes: number): number {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError(`Expected a non-negative integer minute value, received: ${minutes}`);
  }
  return minutes;
}

/** Converts exact non-negative milliseconds to whole completed integer minutes. */
export function msToWholeMinutes(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new RangeError(
      `Expected a non-negative finite millisecond value, received: ${durationMs}`,
    );
  }
  return Math.floor(durationMs / MS_PER_MINUTE);
}

/** Formats integer minutes as fixed 2-decimal hours (e.g., 480 -> "8.00", 90 -> "1.50"). */
export function formatMinutesAsHours(minutes: number): string {
  const safe = assertSafeMinutes(minutes);
  const wholeHours = Math.floor(safe / 60);
  const remainderMinutes = safe % 60;
  const hundredths = Math.round((remainderMinutes * 100) / 60);
  if (hundredths === 100) {
    return `${wholeHours + 1}.00`;
  }
  return `${wholeHours}.${String(hundredths).padStart(2, "0")}`;
}

/** Formats integer minutes as compact human-readable duration (e.g., 510 -> "8h 30m"). */
export function formatMinutesAsDuration(minutes: number): string {
  const safe = assertSafeMinutes(minutes);
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

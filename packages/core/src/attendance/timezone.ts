import type { HolidayEntry } from "../types/index";

/**
 * Host-timezone-independent Asia/Manila (UTC+8) date and timestamp utilities.
 *
 * Asia/Manila observes a fixed UTC+08:00 offset year-round (no DST).
 * All date/weekday derivations shift epoch milliseconds by +8h and read UTC
 * calendar components so calculations produce identical results regardless of
 * the host machine's configured TZ environment variable.
 */

export const MANILA_OFFSET_HOURS = 8;
export const MANILA_OFFSET_MS = MANILA_OFFSET_HOURS * 60 * 60 * 1000;
export const MS_PER_MINUTE = 60_000;
export const MS_PER_DAY = 86_400_000;

/**
 * Requires full ISO-8601 date-time with explicit offset ("Z" or "+HH:MM" / "-HH:MM").
 * Rejects naive local timestamps that would depend on host timezone.
 */
const ISO_TIMESTAMP_WITH_OFFSET_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ParsedTimestamp {
  readonly raw: string;
  readonly epochMs: number;
  readonly manilaDate: string; // YYYY-MM-DD
  readonly manilaMonthKey: string; // YYYY-MM
}

function isValidCalendarDateParts(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Validates and parses an ISO-8601 timestamp string with explicit timezone offset.
 * Returns null if the format, calendar date, time components, or offset are invalid.
 */
export function parseStrictTimestamp(timestamp: string): ParsedTimestamp | null {
  if (typeof timestamp !== "string") return null;
  const match = ISO_TIMESTAMP_WITH_OFFSET_REGEX.exec(timestamp);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offset = match[8];

  if (!isValidCalendarDateParts(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  if (offset && offset !== "Z") {
    const offH = Number(offset.slice(1, 3));
    const offM = Number(offset.slice(4, 6));
    if (offH > 23 || offM > 59) return null;
  }

  const epochMs = Date.parse(timestamp);
  if (!Number.isFinite(epochMs)) return null;

  const manilaDate = epochMsToManilaDate(epochMs);
  return {
    raw: timestamp,
    epochMs,
    manilaDate,
    manilaMonthKey: manilaDate.slice(0, 7),
  };
}

/** Validates a YYYY-MM-DD calendar date string without relying on host TZ. */
export function isValidIsoDate(dateStr: string): boolean {
  const match = ISO_DATE_REGEX.exec(dateStr);
  if (!match) return false;
  return isValidCalendarDateParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** Converts UTC epoch milliseconds to an Asia/Manila YYYY-MM-DD date string. */
export function epochMsToManilaDate(epochMs: number): string {
  const shifted = new Date(epochMs + MANILA_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Returns epoch milliseconds for 00:00:00.000+08:00 of the given YYYY-MM-DD date. */
export function manilaMidnightEpochMs(dateStr: string): number {
  if (!isValidIsoDate(dateStr)) {
    throw new RangeError(`Invalid ISO calendar date: ${dateStr}`);
  }
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - MANILA_OFFSET_MS;
}

/** Adds signed integer calendar days to a YYYY-MM-DD date string. */
export function addCalendarDays(dateStr: string, deltaDays: number): string {
  if (!isValidIsoDate(dateStr) || !Number.isSafeInteger(deltaDays)) {
    throw new RangeError(`Invalid date arithmetic inputs: ${dateStr}, ${deltaDays}`);
  }
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

/** Returns day of week (0 = Sunday .. 6 = Saturday) for a YYYY-MM-DD date. */
export function getDayOfWeek(dateStr: string): number {
  if (!isValidIsoDate(dateStr)) {
    throw new RangeError(`Invalid ISO calendar date: ${dateStr}`);
  }
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function isWeekendDate(dateStr: string): boolean {
  const dow = getDayOfWeek(dateStr);
  return dow === 0 || dow === 6;
}

export function isNonWorkingHoliday(
  dateStr: string,
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[],
): boolean {
  return holidays.some((h) => h.holidayDate === dateStr && h.type === "OFF");
}

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_STATUS_CONFIG,
  CORRECTION_STATUS_CONFIG,
} from "../../src/components/ui/status-badge";
import {
  ROLE_NAVIGATION_MAP,
  getNavigationForRole,
  getPageContextTitle,
} from "../../src/components/layout/navigation";

function relativeLuminance(hex: string): number {
  const channels = hex
    .replace("#", "")
    .match(/.{2}/g)!
    .map((part) => parseInt(part, 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  const r = channels[0] ?? 0;
  const g = channels[1] ?? 0;
  const b = channels[2] ?? 0;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("Phase 8A.2 — HIRAIYA Design System, Contrast, Navigation & SVG Integrity", () => {
  it("maps every authoritative attendance and correction status with non-color-only presentation", () => {
    const attendanceStatuses = [
      "ACTIVE",
      "COMPLETED",
      "ADJUSTED",
      "PENDING_APPROVAL",
      "FLAGGED_MISSING_OUT",
      "REJECTED",
      "VOIDED",
    ] as const;

    for (const status of attendanceStatuses) {
      const cfg = ATTENDANCE_STATUS_CONFIG[status];
      expect(cfg).toBeDefined();
      expect(cfg.label.length).toBeGreaterThan(2);
      expect(cfg.description.length).toBeGreaterThan(10);
      expect(cfg.icon).toBeDefined();
    }

    const correctionStatuses = ["PENDING", "APPROVED", "REJECTED"] as const;
    for (const status of correctionStatuses) {
      const cfg = CORRECTION_STATUS_CONFIG[status];
      expect(cfg).toBeDefined();
      expect(cfg.label.length).toBeGreaterThan(2);
      expect(cfg.icon).toBeDefined();
    }
  });

  it("enforces strict role-specific navigation routes with zero cross-role leakage", () => {
    expect(getNavigationForRole(null)).toBeNull();
    expect(getNavigationForRole(undefined)).toBeNull();

    const internHrefs = ROLE_NAVIGATION_MAP.INTERN.items.map((i) => i.href);
    expect(internHrefs).toEqual(["/intern", "/intern/dtr", "/intern/corrections"]);

    const supHrefs = ROLE_NAVIGATION_MAP.SUPERVISOR.items.map((i) => i.href);
    expect(supHrefs).toEqual(["/supervisor", "/supervisor/corrections", "/supervisor/audit"]);

    const adminHrefs = ROLE_NAVIGATION_MAP.ADMIN.items.map((i) => i.href);
    expect(adminHrefs).toEqual(["/admin", "/admin/users", "/admin/holidays"]);

    // Contextual routes must never appear in static sidebar navigation
    const allStaticHrefs = [...internHrefs, ...supHrefs, ...adminHrefs];
    expect(allStaticHrefs.some((h) => h.includes("/print"))).toBe(false);
    expect(allStaticHrefs.some((h) => h.includes("/supervisor/interns/"))).toBe(false);

    expect(getPageContextTitle("/supervisor/interns/INT-DISC-001")).toBe(
      "Intern Attendance Detail",
    );
  });

  it("satisfies WCAG 2.2 AA contrast ratios for Option 1 CTA, text, status, and dual-surface focus rings", () => {
    // Approved Option 1 CTA: #1E2C35 on Future Orange (#F47721 normal, #F68436 hover, #EA6E19 active)
    expect(contrastRatio("#1E2C35", "#F47721")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1E2C35", "#F68436")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1E2C35", "#EA6E19")).toBeGreaterThanOrEqual(4.5);

    // Primary Deep Slate CTA & text hierarchy
    expect(contrastRatio("#FFFFFF", "#354D5C")).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio("#354D5C", "#F4EFDF")).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio("#556874", "#F4EFDF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#B04A07", "#F4EFDF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#B04A07", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);

    // Dual-surface focus rings (>= 3.0:1 non-text contrast)
    expect(contrastRatio("#354D5C", "#FFFFFF")).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio("#354D5C", "#F4EFDF")).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio("#F47721", "#354D5C")).toBeGreaterThanOrEqual(3.0);

    // Semantic status pairs (>= 4.5:1)
    expect(contrastRatio("#166534", "#E8F5EE")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#9A3412", "#FEF3C7")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#991B1B", "#FEE2E2")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1E40AF", "#EFF6FF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#475569", "#F1F5F9")).toBeGreaterThanOrEqual(4.5);
  });

  it("preserves all three official HIRAIYA SVG assets byte-for-byte unmodified", () => {
    const brandDir = path.resolve(process.cwd(), "public", "brand");
    const expectedHashes: Record<string, string> = {
      "hiraiya-emblem.svg":
        "E9ABA1A7D6EECA29863DF04AD7F88EF5671BDC3D4CB3FA463EB7288FBBEC9897",
      "hiraiya-wordmark.svg":
        "F73D6B0EB9000C4A874A8E6DF17C3F3CFF915E70CBFFA87BFF59B9CBB1592D02",
      "hiraiya-wordmark-reverse.svg":
        "5EE30444C846994CFF3CF4B288DC1967E914218ECDA82822E696765920863354",
    };

    for (const [filename, expectedHash] of Object.entries(expectedHashes)) {
      const content = fs.readFileSync(path.join(brandDir, filename));
      const actualHash = crypto.createHash("sha256").update(content).digest("hex").toUpperCase();
      expect(actualHash).toBe(expectedHash);
    }
  });
});

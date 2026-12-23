# Tokimori (時守 · Keeper of Time) — Attendance Policy Specification, Live Acceptance Plan & Production Cutover Checklist

**Project:** HIRAIYA Internship Attendance Management System — Team Takumi  
**Date:** December 23, 2026  
**Policy Version Identifier:** `TOKIMORI_FLEXIBLE_V2` (historical records preserved under `LEGACY_FIXED_BREAK_V1` and `FLEXIBLE_SHIFT_V1`)  
**Status:** Developer-confirmed development requirements implemented and verified offline. **Not** formal HIRAIYA management approval for official production DTR reporting (`HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=PENDING`).

---

## 1. Official Bot Identity (Rebranding from JOEY)

| Field | Value |
|---|---|
| Display Name | **Tokimori** |
| Japanese Identity | **時守** |
| English Meaning | **Keeper of Time** |
| System Affiliation | HIRAIYA (Team Takumi) |
| Discord Application | Existing application preserved (same App ID, Bot Token, OAuth2 Client ID/Secret, Guild ID, Channels, Panel Message ID, HMAC & Vercel Bypass) |

Manual Discord Developer Portal step required from developer: update the Discord Application name and Bot username to **Tokimori** (no token rotation or new permissions required).

---

## 2. Confirmed Development Attendance Policies (`TP-01`–`TP-07`)

All rules are implemented in one authoritative shared module (`packages/core/src/shift/shift-engine.ts`) consumed by `@hiraiya/web`, `@hiraiya/bot`, PC writer, live timers, and DTR reporting.

- **TP-01 (Rounded Official Start & End):** Both `TIME_IN` and `TIME_OUT` use `roundAttendanceTimestampManila()` in `Asia/Manila (UTC+8)`. The 8-hour (`28,800s` / `480m`) active work countdown starts from the **official rounded Time In**. Both actual authoritative and official rounded timestamps are permanently preserved. `BREAK_*`, `SESSION_PAUSE`, and `SESSION_RESUME` are **never** rounded.
- **TP-07 (15th Minute Inclusive):** For any hour `H`:
  - `H:00:00.000` – `H:15:59.999` → `H:00:00+08:00`
  - `H:16:00.000` – `H:44:59.999` → `H:30:00+08:00`
  - `H:45:00.000` – `H:59:59.999` → `(H + 1):00:00+08:00` (rolls over midnight, month-end, year-end, and leap-year boundaries)
- **TP-02 (Partial Break Consumption):** Three independent shift-based allowances totaling `3,600s` (`60m`):
  - **LB (Lunch Break):** `1,800s` (`30m`) — unlocks at `3:00:00` (`10,800s`) cumulative active work.
  - **B1 (Break 1):** `900s` (`15m`) — unlocks at `1:00:00` (`3,600s`) cumulative active work.
  - **B2 (Break 2):** `900s` (`15m`) — unlocks at `1:00:00` active work **and** full B1 exhaustion.
  - Unused allowance stays available within the same shift; pauses and breaks never advance unlock thresholds.
- **TP-03 (Sequential B1 → B2):** B2 is rejected (`409 BREAK_2_REQUIRES_BREAK_1`) while any B1 allowance remains. Automatic overflow during B1: `B1 → B2 → EXCESS`.
- **TP-04 (Asymmetric Overflow):**
  - Lunch Break: `LB → B1 → B2 → EXCESS` (skips exhausted buckets).
  - Short Breaks: `B1 → B2 → EXCESS` and `B2 → EXCESS` — **NEVER** automatically consume `LB`, even after 3+ hours of active work.
- **TP-05 (Strict Zero-Grace Excess Break):** Zero grace period; the first second beyond eligible allowances becomes `EXCESS_BREAK`, recorded separately in DTR remarks (`Excess Break — X minutes.`) and excluded from active work **once** without punitive double-deduction.
- **TP-06 (Unlimited Session Pause):** `SESSION_PAUSE` / `SESSION_RESUME` freeze active work without consuming LB/B1/B2, without advancing break unlocks, and without arbitrary pause caps. Direct `ON_BREAK → PAUSED` and `PAUSED → BREAK_*` transitions are rejected (`409`).

---

## 3. Effective Boundary & Mixed-Policy Reconciliation

- **Future Official Start (`now < officialTimeIn`):** `awaitingOfficialStart = true`, active work = `0` (never negative), breaks blocked until `officialTimeIn`.
- **Effective Work Calculation:** `activeWorkSeconds = max(0, floor((effectiveEndMs - officialTimeInMs) / 1000) - nonWorkOverlappingEffectiveWindowSeconds)`. Actual break and pause durations remain 100% auditable.
- **No Double Deduction:** For `TOKIMORI_FLEXIBLE_V2` shifts, `computeAllDailySummaries` uses actual tracked active work and break totals and does **not** apply the legacy fixed 1-hour daily break deduction. Historical `LEGACY_FIXED_BREAK_V1` and `FLEXIBLE_SHIFT_V1` records retain their original policy calculations unchanged.

---

## 4. Schema v2.1 Additive Migration (`Shift Events!L:N`)

- **Tab 9 (`Shift Events`):** Preserves base 11 columns (`A:K`) and adds 3 backward-compatible columns:
  - `L`: `official_timestamp`
  - `M`: `break_type` (`LB` | `B1` | `B2` | `""`)
  - `N`: `policy_version` (`TOKIMORI_FLEXIBLE_V2` | `FLEXIBLE_SHIFT_V1`)
- **Script:** `apps/web/src/scripts/migrate-schema-v2-1.ts` (defaults to `--dry-run`; requires `--apply --target-writer-test`; hard-blocks `HIRAIYA DTR — TEST`; writes pre-migration JSON backup into `.hiraiya-writer-state/`; validates headers before and after via readback).
- **Rollback:** Restore `Shift Events` from the pre-migration backup JSON or clear `L1:N1`; existing rows in `A:K` remain completely intact.

---

## 5. Recalculated Resource & Quota Budget (20–30 Active Interns, Expanded 11-Action Set)

Assuming 30 active interns per shift performing ~8 mutations/shift (`TIME_IN`, `B1`, `BREAK_IN`, `LB`, `BREAK_IN`, `PAUSE`, `RESUME`, `TIME_OUT` = `240` mutations/day):

| Resource | Estimated Daily Usage (30 Interns) | Free-Tier Ceiling | Margin / Notes |
|---|---|---|---|
| **Google Sheets Writes** | ~240 shift writes + ~60 summary/progress writes = ~300/day; peak burst ≤54/min paced | 60 writes/min/user (SheetsQuotaPacer caps at 54/min) | **PASS** — 20/25/30-intern bursts verified offline at 100% completion, 0 quota breaches |
| **Google Sheets Reads** | Write-invalidated 10s PC writer cache (~1.2–1.5 reads/cmd) | 60 reads/min/user (paced at 54/min) | **PASS** — 0 per-second polling |
| **Upstash Redis Commands** | 24/7 PC writer polling (`10s` day / `30s` overnight) ≈ 6,500–8,500 cmds/day + ~1,500 cmd/result/nonce cmds ≈ **~10,000 cmds/day** | 500,000 cmds/month (~16,600/day) | **PASS** (~60% of free tier; zero per-second polling) |
| **Vercel Serverless Invocations** | ~240 bot mutations + ~1,440 registration polls (60s) + ~500 dashboard/DTR reads ≈ **~2,200/day** (~66k/month) | 100k–1M/month (Hobby plan eligibility still pending `M-01`/hosting review) | **CONDITIONAL** — technical quota fits; non-commercial Hobby eligibility pending management review |

---

## 6. Consolidated Live Acceptance Plan (Disposable `HIRAIYA DTR — WRITER TEST` Only)

**Not yet executed.** Awaiting explicit authorization after offline verification.

- **GROUP A — Safety & Schema:** Confirm `WRITER TEST` targeting, ACL isolation (Vercel Viewer-only, PC Writer Editor-only), `HIRAIYA DTR — TEST` SHA-256 unchanged, run `migrate-schema-v2-1.ts --dry-run` then `--apply --target-writer-test`, verify Vercel protection & deployed commit.
- **GROUP B — Tokimori Rebranding:** Confirm manual Discord Developer Portal rename to Tokimori, update existing `#intern-attendance-test` panel (`1583503417400365260`) in-place to 11 actions across 4 rows, confirm `0` duplicates.
- **GROUP C — Attendance Rounding:** Synthetic live + interactive verification of actual vs official timestamps, 15th-minute inclusive boundaries, 8h countdown, overnight attribution.
- **GROUP D — Break Policy:** First-hour restriction, B1 unlock, B2 rejection while B1 remains, partial consumption, LB unlock after 3h active work, asymmetric overflow (`LB → B1 → B2 → Excess`, `B1 → B2 → Excess` never touching `LB`), strict excess-break recording with zero double-deduction.
- **GROUP E — Flexible Pauses:** Pause, Resume, multiple cycles, frozen work countdown, zero break consumption during pause, `ON_BREAK → PAUSED` & `PAUSED → BREAK_*` rejection.
- **GROUP F — Portals & DTR:** Intern Dashboard, Supervisor Dashboard, Admin Portal, Monthly & Consolidated A4 Portrait DTRs, verified legal name, separate break/excess fields, overnight next-day notation, historical records preserved.
- **GROUP G — Onboarding & Authorization:** Eligible unregistered synthetic intern, Tokimori `#intern-approval-requests` card, `ONBOARDING_REVIEW` grant, approve/deny, self-approval rejection, complete-profile activation by Admin, deactivation, no automatic `HIRAIYA CORE` escalation.
- **GROUP H — Reliability & Capacity:** HTTP 202 pending operations, double-click debounce, 20–30 intern concurrent burst, writer shutdown + read-only Vercel availability, restart & stale-lock recovery, recovery journal reconciliation.
- **GROUP I — Final Shutdown & Restoration:** Stop Tokimori & PC writer, disable distributed writes locally and in Vercel, restore original `HIRAIYA DTR — TEST` read-only staging config, verify `0` mutations on `HIRAIYA DTR — TEST`.

---

## 7. Final Production Cutover Checklist (15 Items)

| # | Item | Owner | Status |
|---|---|---|---|
| 1 | Approve Vercel hosting plan & non-commercial eligibility (`M-01` / Hosting) | HIRAIYA Management | `BLOCKED — MANAGEMENT APPROVAL` |
| 2 | Sign off pending policies `M-01`–`M-12`, `S-01`–`S-04`, and `TP-01`–`TP-07` | HIRAIYA Management | `BLOCKED — MANAGEMENT APPROVAL` |
| 3 | Provision dedicated HIRAIYA-owned production Upstash Redis database | Developer Manual | `BLOCKED — MANUAL CONFIGURATION` |
| 4 | Provision isolated 10-tab Schema v2.1 production Google Sheet | Developer Manual | `BLOCKED — MANUAL CONFIGURATION` |
| 5 | Create dedicated Viewer-only (Vercel) and Editor (PC Writer) service accounts | Developer Manual | `BLOCKED — MANUAL CONFIGURATION` |
| 6 | Configure production environment variables & fresh signing/session/HMAC secrets | Developer Manual | `BLOCKED — MANUAL CONFIGURATION` |
| 7 | Configure production Discord channels (`#intern-attendance`, `#intern-approval-requests`) & rename app to Tokimori | Developer Manual | `BLOCKED — MANUAL CONFIGURATION` |
| 8 | Assign initial production Admin, Supervisor, and `ONBOARDING_REVIEW` accounts | HIRAIYA Management + Developer | `BLOCKED — MANAGEMENT APPROVAL` |
| 9 | Execute pre-cutover backup & restore drill | Antigravity + Developer | `NOT EXECUTED` |
| 10 | Configure Windows Task Scheduler / supervised auto-restart for Tokimori & PC writer | Developer Manual | `BLOCKED — MANUAL CONFIGURATION` |
| 11 | Document 24/7 PC writer uptime dependency vs independent Vercel read-only availability | Completed in docs | `PASS — VERIFIED OFFLINE` |
| 12 | Verify production OAuth2 callback & HTTPS access controls | Developer + Colleagues | `NOT EXECUTED` |
| 13 | Disposition remaining 2 transitive `postcss@8.4.31` build-time advisories (`M-09`) | HIRAIYA Management | `BLOCKED — MANAGEMENT APPROVAL` |
| 14 | Conduct controlled multi-role pilot (Intern, Supervisor, Admin, Unregistered Intern) | Developer + Colleagues | `NOT EXECUTED` |
| 15 | Authorize `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED` & production cutover | HIRAIYA Management | `BLOCKED — MANAGEMENT APPROVAL` |

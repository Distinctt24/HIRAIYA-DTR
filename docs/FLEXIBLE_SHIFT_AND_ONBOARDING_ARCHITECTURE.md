# HIRAIYA DTR — Flexible Shift Attendance, Discord Onboarding & Schema v2 Architecture

**Date:** December 23, 2026 · **Team Takumi**  
**Status:** **IMPLEMENTED & VERIFIED OFFLINE (`191/191` Tests, `46/46` Files, `35` Next.js Routes) — PRODUCTION CUTOVER PENDING MANAGEMENT APPROVALS**

---

## 1. Versioned 10-Tab Google Sheets Schema v2 (Backward-Compatible Migration)

| Tab | Version | Purpose & Legacy Compatibility |
|---|---|---|
| `1–8` (`Interns`..`Admin Audit Logs`) | v1 (preserved) | All 8 existing tabs preserved unchanged. `Interns` adds optional trailing column `Q` (`permissions`, comma-separated `ONBOARDING_REVIEW`); legacy 16-column rows remain 100% valid. Existing `Attendance Sessions` rows continue calculating under legacy rules without retroactive reinterpretation. |
| `9. Shift Events` | **v2 (new)** | Append-only, second-accurate shift state transitions (`event_id`, `shift_id`, `intern_id`, `attribution_date`, `event_type`, `event_timestamp`, `resulting_state`, `source`, `idempotency_key`, `notes`, `created_at`). |
| `10. Registration Requests` | **v2 (new)** | Deduplicated onboarding requests (`request_id`, `discord_user_id`, `discord_username`, `guild_nickname`, `guild_id`, `matched_role_ids`, `status`, `notification_state`, `discord_message_id`, `discord_channel_id`, `proposed_*`, `reviewed_by`, `reviewed_at`, `review_notes`, `created_at`, `updated_at`). |

### Reversible Migration & Rollback Procedure
1. **Pre-migration backup:** Export full JSON/CSV snapshot of all existing tabs via GAS backup script before running initialization.
2. **Idempotent schema extension:** Run `init-spreadsheet.ts --dry-run` first, then `--apply` (strictly gated by `ALLOW_TEST_SHEET_INIT=true` for test sheets or controlled one-time production setup) to append only missing tabs (`Shift Events`, `Registration Requests`) without altering existing tabs or rows.
3. **Rollback:** Because legacy tabs `1–8` are untouched, rolling back requires only stopping v2 writers and reverting to the pre-migration backup snapshot if needed.

---

## 2. Recalculated Resource Usage (`20–30` Active Interns + 24/7 Flexible Shifts & Onboarding)

**Polling Update (`upstash-command-queue.ts`):**
- Daytime (Mon–Fri `07:00–20:00` PHT, `286h`): `10s` (`102,960` cmds/mo)
- Off-hours / Overnight / Weekends (`434h`): **`30s`** (`52,080` cmds/mo — cuts worst-case overnight latency from `60s` → `30s`, keeping `60s` of headroom inside the bounded `90s` attendance deadline so overnight shifts are NEVER rejected!)
- Lease + heartbeat (`90s`, 3-cmd Lua): `86,400` cmds/mo; `XAUTOCLAIM` (`300s`): `8,640` cmds/mo.
- **Fixed Baseline:** `250,080` cmds/mo (30d/22d).
- **Per-Intern Shift Event Load:** ~`6` events/workday (`TIME_IN`, `BREAK_OUT`, `BREAK_IN`, `PAUSE`, `RESUME`, `TIME_OUT`) × `22` days = `132` writes/intern/mo × `~14` Redis cmds/write (with `15s` bot timeout & `2s` burst polling) + auth/rate/onboarding polls (`~12K`/mo):
  - **20 Active Interns:** `250,080 + 36,960 + 18,000` ≈ **`305,040` cmds/mo (`61.0%` of 500K Free Tier)**
  - **25 Active Interns:** `250,080 + 46,200 + 21,000` ≈ **`317,280` cmds/mo (`63.5%` of 500K Free Tier)**
  - **30 Active Interns:** `250,080 + 55,440 + 24,000` ≈ **`329,520` cmds/mo (`65.9%` of 500K Free Tier — below `75%` / `337,500` soft backoff)**
- **Google Sheets API v4:** Protected by single-writer `15s` write-invalidated tab cache + distinct `SheetsQuotaPacer` (`54` reads/min, `54` writes/min) + `Retry-After` `429` backoff. Zero per-second Sheets writes for timers (browser & JOEY reconstruct timers purely from authoritative timestamps).

---

## 3. Management Policy Confirmations Required Before Official Cutover

In addition to existing `M-01`–`M-12` (`docs/MANAGEMENT_POLICY_DECISIONS.md`), management must formally confirm:
- **S-01 (Break Compliance Mode):** Confirm whether the `3,600s` (1-hour) break is a **maximum unpaid allowance** (`MAX_ALLOWANCE`, current default) or a **mandatory minimum break** (`MANDATORY_BREAK`).
- **S-02 (Overnight Attribution):** Confirm attributing overnight shifts (e.g., Dec 23 9:00 PM → Dec 24 6:00 AM) to the original `TIME_IN` date without creating a second Dec 24 credit.
- **S-03 (Forgotten Time Out / Max Shift Span / Multiple Shifts):** Confirm maximum open-shift span before flagging, policy for forgotten `TIME_OUT`s, early closure rules, and whether multiple shifts on the same attribution date share a single 8-hour credit cap.
- **S-04 (Authorized `ONBOARDING_REVIEW` Reviewers):** Explicitly approve which accounts (never auto-granted from `HIRAIYA CORE` Discord role) receive `ONBOARDING_REVIEW` permission and confirm `#intern-approval-requests` channel ID.

---

## 4. Consolidated Live Acceptance Sequence (Disposable `HIRAIYA DTR — WRITER TEST` Only)

> **STOP GATE:** Do NOT enable live writes or start `JOEY`/PC Writer until explicitly authorized.

1. Run `init-spreadsheet.ts --apply` on disposable `HIRAIYA DTR — WRITER TEST` to add tabs 9 (`Shift Events`) & 10 (`Registration Requests`) while confirming `HIRAIYA DTR — TEST` remains untouched.
2. Deploy the 9-action `JOEY` panel to `#intern-attendance-test` (`--dry-run` → `--apply`) and verify `Break-Out`, `Break-In`, `Session Pause`, `Session Resume`, `Time In`, `Time Out`, live timer snapshots, and post-fix `15s` timeout + debounce (confirming `Duplicate Request Conflict` is eliminated!).
3. Verify overnight shift attribution, break overage (`>3,600s`), and `LiveShiftTimerCard` browser countdown on `/intern`.
4. Verify end-to-end Discord onboarding: eligible unregistered synthetic intern login → deduplicated `PENDING` row → `#intern-approval-requests` card → authorized `ONBOARDING_REVIEW` approve/deny + self-approval `403` + incomplete-profile activation `400` + complete activation `201`.
5. Restore Vercel staging to protected read-only `HIRAIYA DTR — TEST` (`DISTRIBUTED_WRITES_ENABLED=false`, `WRITER_COORDINATION_MODE=upstash_redis`, `REDIS_KEY_NAMESPACE=staging`) and stop both workers.

---

## Tokimori v2 Addendum (December 23, 2026)

Superseded for new shifts (`policyVersion = "TOKIMORI_FLEXIBLE_V2"`) by the centralized policy specification in `docs/TOKIMORI_ATTENDANCE_POLICY_AND_ACCEPTANCE.md`:
- Bot rebranded from JOEY to **Tokimori (時守 · Keeper of Time)** with an **11-action 4-row** panel (`Time In`, `Time Out`, `My Progress` | `LB · 30m`, `B1 · 15m`, `B2 · 15m`, `Break In` | `Session Pause`, `Session Resume` | `Request Correction`, `My DTR`).
- Additive Schema v2.1 columns on `Shift Events` (`L: official_timestamp`, `M: break_type`, `N: policy_version`) via `apps/web/src/scripts/migrate-schema-v2-1.ts` (legacy `FLEXIBLE_SHIFT_V1` rows preserved unchanged).
- Confirmed development rules `TP-01`–`TP-07` implemented in `packages/core/src/shift/shift-engine.ts`.

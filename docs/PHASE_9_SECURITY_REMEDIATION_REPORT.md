# HIRAIYA — Phase 9A Security & Dependency Remediation Report

**Date:** December 21, 2026  
**Node.js / npm:** `v24.24.0` LTS / `11.21.3`  
**Status:** **PHASE 9A COMPLETE — DIRECT PRODUCTION HIGH ADVISORY REMEDIATED; RESIDUAL TRANSITIVE/DEV ADVISORIES DOCUMENTED**

---

## 1. Dependency Remediation Applied
| Package | Previous | New | Advisory Addressed | Compatibility & Regression Evidence |
|---|---|---|---|---|
| `zod` (`@hiraiya/core`, `@hiraiya/bot`) | `^3.24.2` | `^4.6.7` | **GHSA-mrhx-c7xc-m3w5** (`HIGH`, `PROD`, `DIRECT` — memory exhaustion on oversized constrained collections) | **RESOLVED — VERIFIED.** Zero source breaking changes required; `tsc --noEmit`, ESLint, `next build`, and all automated tests pass under Zod `4.6.7`. |

---

## 2. Post-Remediation `npm audit` Classification (`9` Total: `6` Prod Transitive, `3` Dev-Only)
| Package | Scope | Direct? | Severity | Advisory IDs | Practical Runtime Exploitability & Status |
|---|---|---|---|---|---|
| `postcss` (via `next`) | PROD (Build-time) | Transitive | `HIGH` | `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` | **Non-Exploitable at Runtime.** Runs strictly at build time on trusted first-party CSS (`globals.css`, `print.css`). Fix requires major `next@16.5.3` migration (deferred to controlled framework upgrade). |
| `uuid` (via `googleapis` → `googleapis-common` / `gaxios`) | PROD | Transitive | `MODERATE` | `GHSA-w5hq-g745-h8pq` | **Low / Non-Exploitable Path.** HIRAIYA never invokes `uuid` v3/v5/v6 with user-controlled buffers. Fix requires major `googleapis@191.0.0` jump (evaluate before public production release). |
| `vitest`, `@vitest/mocker`, `tinypool` | DEV-ONLY | Direct / Transitive | `CRITICAL` / `MODERATE` | `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`, `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | **Zero Production Runtime Impact.** Never bundled or deployed. Fix requires major `vitest@5.1.2` upgrade (schedule in dev-tooling maintenance). |

---

## 3. Application Security Controls Verified (`phase-9a-security-audit.test.ts`)
- **OAuth2 & Sessions:** `identify`-only Discord scope, `HttpOnly` + `SameSite=Lax` cookies, open-redirect prevention (`https://`, `//`, `/\`, `javascript:` rejected), malformed/missing/expired JWT rejection (`401`), CSRF-protected `POST /api/auth/logout` (`403` without CSRF header).
- **Bot-to-API HMAC:** Constant-time comparison (`crypto.timingSafeEqual` in `src/lib/auth/hmac.ts`), unsigned/invalid/expired requests rejected (`401`) with zero mutations.
- **Strict Zod 4 Validation:** Unknown extra fields rejected (`.strict()` → `400`), oversized payloads (`>500` char reasons) rejected (`400`), malformed emails rejected (`400`).
- **Secrets & Git Hygiene:** `.gitignore` excludes `.env`, `.env.local`, `.env.*.local`; `0` credentials in source, client chunks, rollback snapshots, or synthetic PDF artifacts. Git is not yet initialized (`HAS_DOT_GIT=False`); initialize with pre-commit secret verification in Phase 10.

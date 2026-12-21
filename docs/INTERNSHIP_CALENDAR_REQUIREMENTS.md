# HIRAIYA — Internship Calendar & Request-Letter Requirements Analysis

**Document Status:** Requirements Analysis & Compatibility Assessment (Phase 8D.4 — December 21, 2026)  
**Primary Visual Reference:** `hiraiya_internship_calendar_redesign` (Dec 14, 2026 — Mar 16, 2027) + explicit user-confirmed December clarifications  
**Timezone Authority:** `Asia/Manila` (`UTC+8`)

---

## 1. Confirmed Baseline Cohort Schedule
- **Internship Period:** December 14, 2026 — March 16, 2027
- **Regular Working Days:** Monday through Friday (Saturday & Sunday do not require attendance)
- **Daily Planned Credit:** `8` hours (`480` minutes) per regular working day; final day (`2027-03-16`) planned for `6` hours (`360` minutes) *(does not alter the global `480`-minute daily cap)*
- **Total Required Internship Hours:** `486` hours (`29,160` integer minutes) across **`61` baseline scheduled attendance days**

### Monthly Baseline Breakdown (Before Individual Exceptions)
| Month | Scheduled Working Days | Attendance Days | Planned Credited Hours | Planned Credited Minutes | Notable Exceptions |
|---|---|---:|---:|---:|---|
| **December 2026** | Dec 14–18, 21–23, 28–29 | 10 | 80 h | 4,800 min | Dec 24 & 31 HIRAIYA non-working (`OFF`); Dec 25 Christmas (`OFF`); Dec 30 Rizal Day (`OFF`); Dec 26–27 regular weekend |
| **January 2027** | Jan 4–8, 11–15, 18–22, 25–29 | 20 | 160 h | 9,600 min | Jan 1 New Year's Day (`OFF`) |
| **February 2027** | Feb 1–5, 8–12, 15–19, 22–26 | 20 | 160 h | 9,600 min | Feb 25 EDSA Anniversary explicitly designated `WORKING` (`480` min) |
| **March 2027** | Mar 1–5, 8–9, 11–12, 15–16 | 11 | 86 h | 5,160 min | Mar 10 Eid'l Fitr **tentative** (`OFF`, pending official proclamation); Mar 16 final `6h` (`360` min) |
| **Combined Baseline** | **Dec 14, 2026 – Mar 16, 2027** | **61** | **486 h** | **29,160 min** | Verified via `calculateProjectedCompletionDate` → **`2027-03-16`** |

---

## 2. Confirmed December Request-Letter Arrangements
- **2026-12-24 (Thu):** `OFF` — HIRAIYA non-working day (`0` planned min)
- **2026-12-25 (Fri):** `OFF` — Christmas Day (`0` planned min)
- **2026-12-26 (Sat) & 2026-12-27 (Sun):** Regular weekend (`0` planned min; **not** part of the special request-letter arrangement)
- **2026-12-28 (Mon):** `WORKING` (`480` planned min) — interns may submit an individual request letter asking **not to work**. Must **not** be globally reclassified as `OFF`.
- **2026-12-29 (Tue):** `WORKING` (`480` planned min) — interns may submit an individual request letter asking **not to work**. Must **not** be globally reclassified as `OFF`.
- **2026-12-30 (Wed):** `OFF` — Rizal Day (`0` planned min) — interns may submit an individual request letter asking **permission to work**. Must **not** be globally reclassified as `WORKING`.
- **2026-12-31 (Thu):** `OFF` — HIRAIYA non-working day (`0` planned min)

---

## 3. Compatibility Assessment & Domain Boundaries
- **Supported Today (Shared Calendar):** Existing `OFF` / `WORKING` holiday classifications and `calculateProjectedCompletionDate` fully support Mon–Fri schedules, weekends, HIRAIYA non-working weekdays (`Dec 24`, `Dec 31`), official holidays (`Dec 25`, `Dec 30`, `Jan 1`), explicit working overrides (`Feb 25`), and tentative holidays (`Mar 10`), yielding the exact `2027-03-16` baseline completion date.
- **Unsupported Today (Individual Schedule Exceptions):** Per-intern request-letter exceptions (`Dec 28/29` request not to work; `Dec 30` request to work) are **not** modeled in the current 7-tab schema. Individual exceptions must **never** mutate the shared holiday calendar, must **never** auto-credit hours, and remain distinct from attendance correction requests.
- **Planned vs. Actual:** Actual credited hours and remaining minutes are strictly derived from recorded attendance sessions and approved attendance rules. `2027-03-16` is a baseline planned target, not a guaranteed completion date.

---

## 4. Pending Management Governance Decisions (Request Letters)
1. Who receives and approves individual request letters?
2. Are request letters currently submitted outside the application (e.g., email/Discord/PDF)?
3. Should a future authorized checkpoint add electronic submission & approval inside HIRAIYA DTR?
4. Does an approved request not to work classify the date as an excused absence, approved leave, or another status?
5. Must missed planned hours be completed on another eligible attendance date (maintaining `486` total credited hours)?
6. Does an approved request to work on Dec 30 satisfy `POL-08` non-working-day supervisor approval, or is separate attendance verification still required after Time Out?
7. Should exceptional attendance on other weekends/holidays be blocked or permitted subject to supervisor approval?

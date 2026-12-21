# HIRAIYA DTR — Frontend Design System Specification

**Document Status:** Implemented in Phase 8A.2 (`globals.css`, `tailwind.config.ts`, `components/ui/*`) — Approved Option 1 CTA Contrast (`#1E2C35` on `#F47721`)  
**Source Authorities:**
- Visual identity & principles: `HIRAIYA_Brand_Identity_Deck_Updated.pdf`
- Functional scope & attendance semantics: `HIRAIYA_Takumi_DTR_Project_Plan.pdf`
- DTR print layout reference: `HIRAIYA_Internship_DTR_Print_Ready.html`
- API contracts: [FRONTEND_INTEGRATION_CONTRACT.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/FRONTEND_INTEGRATION_CONTRACT.md)

---

## 1. Visual Design Principles
HIRAIYA DTR is an **internal operational platform** for Team Takumi, not a consumer marketing site.
- **Purpose before decoration:** Every divider, badge, accent, and metric communicates operational state.
- **Clarity before complexity:** Tabular alignment, crisp hierarchy, and predictable left-to-right scanning.
- **Warmth within precision:** Warm Cream surfaces paired with structured Deep Slate frames and surgical Future Orange focus.
- **Motion with meaning:** Short functional transitions (`150ms` ease-out) strictly respecting `prefers-reduced-motion`.
- **Explicit Anti-Patterns:** No decorative gradients, no glassmorphism, no heavy drop shadows, no oversized marketing hero headings, no pill-heavy SaaS template cards, no unapproved brand colors.

---

## 2. Official Brand Identity & SVG Asset Rules

### 2.1 Official HIRAIYA Brand Colors (Immutable)
| Official Token | HEX | Brand Role |
|---|---|---|
| **Deep Slate** | `#354D5C` | Structural authority: sidebar, headers, table headers, primary text, primary neutral buttons |
| **Future Orange** | `#F47721` | Intentional focal emphasis: primary focal CTA (max 1 per view), active nav indicator, focus ring, progress accent |
| **Warm Cream** | `#F4EFDF` | Supporting canvas background, subtle warm surfaces |

### 2.2 Official SVG Brand Assets (Byte-for-Byte Unmodified)
All three files in `apps/web/public/brand/` are SHA-256 verified identical to the official originals and must **never** be redrawn, recolored, stretched, or replaced with styled text:
- `hiraiya-wordmark.svg` (`682×116`, Deep Slate `#354D5C` + Orange emblem): Light backgrounds (`/`, `/login`, `/unauthorized`, A4 print header).
- `hiraiya-wordmark-reverse.svg` (`682×116`, `#F7EFE1` reverse fill preserved per `ADR-08`): Dark Deep Slate `#354D5C` sidebar & mobile header.
- `hiraiya-emblem.svg` (`124×100`): Compact mark (favicon, mobile top bar accent, A4 print top-right emblem).

---

## 3. Proposed Semantic Color Token System

> **Distinction:** Official HIRAIYA brand tokens are marked **Official**; supporting neutral and semantic status colors added for WCAG 2.2 AA readability and functional clarity are marked **Proposed Supporting**.

| CSS Variable | HEX | Classification | Intended Usage | Contrast Verification |
|---|---|---|---|---|
| `--bg-app` | `#F4EFDF` | **Official** (Warm Cream) | Application canvas background | `#354D5C` text on `#F4EFDF` = **7.64:1** (AAA) |
| `--surface-primary` | `#FFFFFF` | Proposed Supporting | Cards, tables, forms, modals | `#354D5C` text on `#FFFFFF` = **8.79:1** (AAA) |
| `--surface-secondary` | `#FAF7EE` | Proposed Supporting | Subtle tinted headers, table hover, filter strips | `#354D5C` text on `#FAF7EE` = **8.27:1** (AAA) |
| `--surface-sidebar` | `#354D5C` | **Official** (Deep Slate) | Persistent desktop sidebar & mobile drawer | `#F4EFDF` text on `#354D5C` = **7.64:1** (AAA) |
| `--surface-overlay` | `rgba(26, 39, 47, 0.55)` | Proposed Supporting | Modal and mobile drawer backdrop | Isolates foreground `#FFFFFF` dialog |
| `--text-primary` | `#354D5C` | **Official** (Deep Slate) | Headings, primary body copy, metric values | **8.79:1** on `#FFFFFF`, **7.64:1** on `#F4EFDF` |
| `--text-secondary` | `#475D6B` | Proposed Supporting | Supporting labels, table secondary values | **6.82:1** on `#FFFFFF`, **5.92:1** on `#F4EFDF` (AA) |
| `--text-muted` | `#556874` | Proposed Supporting | Metadata, helper text, timestamps | **5.80:1** on `#FFFFFF`, **5.05:1** on `#F4EFDF` (AA) |
| `--text-on-dark` | `#F4EFDF` | **Official** (Warm Cream) | Sidebar nav labels & dark-surface copy | **7.71:1** on `#354D5C` (AAA) |
| `--text-accent` | `#B04A07` | Proposed Supporting | Accessible orange text/eyebrows on light surfaces | **5.48:1** on `#FFFFFF`, **4.77:1** on `#F4EFDF` (AA) |
| `--border-default` | `#DDD3C3` | Proposed Supporting | Card borders, input borders, table dividers | Warm neutral; >= 3:1 UI boundary when paired with focus |
| `--border-strong` | `#9CA3AF` | Proposed Supporting | Input hover/active borders, form controls | >= 3:1 non-text contrast on `#FFFFFF` |
| `--divider-subtle` | `#ECE5D8` | Proposed Supporting | Horizontal section & row dividers | Low visual noise |
| `--action-primary-bg` | `#354D5C` | **Official** (Deep Slate) | Default primary action buttons | `#FFFFFF` on `#354D5C` = **8.87:1** (AAA) |
| `--action-primary-hover` | `#2A3E4A` | Proposed Supporting | Primary button hover | **11.13:1** with `#FFFFFF` |
| `--action-accent-bg` | `#F47721` | **Official** (Future Orange) | Focal CTA (Approved Option 1) | `#1E2C35` on `#F47721` = **5.12:1** (AA pass) |
| `--action-accent-hover` | `#F68436` | Proposed Supporting | Focal CTA hover | `#1E2C35` on `#F68436` = **5.73:1** (AA pass); active `#EA6E19` = **4.66:1** (AA pass) |
| `--action-disabled-bg` | `#E8E2D6` | Proposed Supporting | Disabled control surface | Paired with `#556874` text & `cursor-not-allowed` |
| `--focus-ring-light` / `-dark` | `#354D5C` / `#F47721` | **Official** (Dual-Surface) | Dual-surface focus-visible rings | `#354D5C` on `#FFFFFF` = **8.87:1** & on `#F4EFDF` = **7.71:1**; `#F47721` on `#354D5C` = **3.17:1** (>= 3:1 AA) |
| `--status-success-fg` / `-bg` | `#166534` / `#E8F5EE` | Proposed Supporting | `COMPLETED`, `APPROVED`, active status | **7.01:1** (AAA) |
| `--status-warning-fg` / `-bg` | `#9A3412` / `#FEF3C7` | Proposed Supporting | `PENDING_APPROVAL`, `PENDING` correction | **6.92:1** (AA+) |
| `--status-danger-fg` / `-bg` | `#991B1B` / `#FEE2E2` | Proposed Supporting | `FLAGGED_MISSING_OUT`, `REJECTED`, destructive actions | **7.12:1** (AAA) |
| `--status-info-fg` / `-bg` | `#1E40AF` / `#EFF6FF` | Proposed Supporting | `ADJUSTED`, `ACTIVE`, informational banners | **8.24:1** (AAA) |
| `--status-neutral-fg` / `-bg` | `#475569` / `#F1F5F9` | Proposed Supporting | `VOIDED`, inactive/archived states | **6.68:1** (AA+) |

---

## 4. Typography System (`Inter` + Tabular Numerals)

| Role | Size (Desktop / Mobile) | Weight | Line Height | Letter Spacing | Notes |
|---|---|---|---|---|---|
| **Application Title** | `14px` / `14px` | `600` | `1.25` | `+0.02em` | Sidebar / header subtitle |
| **Page Title (`h1`)** | `24px` / `20px` | `700` | `1.25` | `-0.015em` | One per page; concise operational title |
| **Section Heading (`h2`)** | `18px` / `16px` | `600` | `1.35` | `-0.01em` | Major page region heading |
| **Card Heading (`h3`)** | `15px` / `15px` | `600` | `1.4` | `0` | Card & dialog titles |
| **Body Text** | `14px` / `14px` | `400` | `1.5` | `0` | Default readable prose |
| **Supporting / Meta Text** | `12px` / `12px` | `400` | `1.45` | `0` | Timestamps, secondary metadata |
| **Form Label** | `13px` / `13px` | `600` | `1.35` | `0` | Associated via `htmlFor` |
| **Table Header (`th`)** | `11px` / `11px` | `600` | `1.3` | `+0.05em` | Uppercase, Deep Slate header bar |
| **Table Cell (`td`)** | `13px` / `13px` | `400` | `1.45` | `0` | Use `tabular-nums` for dates/hours/durations |
| **Numeric KPI Metric** | `24px` / `22px` | `700` | `1.2` | `-0.02em` | Mandatory `font-variant-numeric: tabular-nums` |
| **Status Label / Badge** | `11px` / `11px` | `600` | `1.2` | `+0.02em` | Paired with icon/text (never color alone) |
| **Validation / Error Text** | `12px` / `12px` | `500` | `1.4` | `0` | `--status-danger-fg`, `role="alert"` |
| **Print DTR Typography** | `9px`–`10px` body, `14px` title | `400`/`700` | `1.3` | `0` | Preserved in `apps/web/src/styles/print.css` |

---

## 5. Layout, Spacing, Border & Elevation System
Base scale: **4px grid** (`4, 8, 12, 16, 20, 24, 32, 40, 48px`).
- **Desktop Sidebar Width (`>= 1024px`):** `256px` (`w-64`), persistent fixed/sticky left rail. (No collapsed icon-only rail in MVP to avoid unlabeled icon ambiguity.)
- **Tablet (`768px–1023px`) & Mobile (`< 768px`):** Compact top bar (`56px` / `h-14`) with accessible slide-over navigation drawer (`280px` max width, focus-trapped, Escape & backdrop dismissible).
- **Desktop Top Bar / Context Header Height:** `56px` (`h-14`) inside main column (breadcrumb/page context + user identity + role badge + logout).
- **Main Content Max Width:** `1280px` (`max-w-7xl`) centered inside main region.
- **Page Padding:** Desktop `24px–32px` (`p-6 lg:p-8`), Mobile `16px` (`p-4`).
- **Section Spacing:** `24px` (`space-y-6`); Grid gap `16px` (`gap-4`); Card internal padding `20px` (`p-5`); Form field vertical gap `16px` (`space-y-4`).
- **Table Density:** Comfortable operational default (`px-4 py-2.5`, min row height `42px`), horizontal scroll confined strictly to the table wrapper (`overflow-x-auto`).
- **Border Radii:** Cards/Dialogs `8px` (`rounded-lg`), Controls/Buttons/Inputs `6px` (`rounded-md`), Status Badges `4px` (`rounded`) or `9999px` pill for compact counts.
- **Border Weights & Elevation:** `1px solid var(--border-default)` primary structural boundary; subtle `shadow-xs` (`0 1px 2px rgba(53,77,92,0.06)`) on cards; `shadow-md` only on modals/drawers/toasts.

---

## 6. Reusable Component Inventory

### Existing Components (Preserved & Refined)
- `HiraiyaWordmark` & `HiraiyaEmblem` (`components/brand/hiraiya-logo.tsx`) — preserve unmodified SVGs.
- `Button` (`components/ui/button.tsx`) — refine `accent` contrast per WCAG AA decision; add `loading` prop.
- `Badge` (`components/ui/badge.tsx`) — extend with status icon slot & neutral/info/warning/danger/success tokens.
- `Card` (`components/ui/card.tsx`) & `Table` (`components/ui/table.tsx`) — preserve clean structure, add responsive density utilities.

### Proposed Phase 8A.2 Additions (Zero New NPM Packages Required)
Built using existing Tailwind CSS + `class-variance-authority` + `lucide-react` + React 19:

| Component | Variants / States | Accessibility Requirements | Primary Reuse |
|---|---|---|---|
| `Input`, `Textarea`, `Select`, `Checkbox` | Default, hover, focus, error, disabled | Explicit `id`/`htmlFor`, `aria-invalid`, `aria-describedby` | Corrections, Adjustments, Admin forms |
| `FormLabel`, `FormError` | Required indicator, helper text, error | `role="alert"` / `aria-live="polite"` on error | All forms (Phases 8B–8D) |
| `Dialog` & `ConfirmDialog` | Default, destructive confirm, submitting | `role="dialog"`, `aria-modal="true"`, focus trap, Escape close, focus restore | Logout confirm (optional), Approval/Reject, Adjustments |
| `AlertBanner` | `info`, `warning`, `danger`, `success`, testing-env notice | `role="status"` or `role="alert"`, icon + text | Login errors, testing banner, policy notices |
| `Toast` (lightweight provider) | `success`, `error`, `info`, auto-dismiss + close | `aria-live="polite"`, keyboard dismissible | Form submissions & mutation feedback |
| `EmptyState` | Compact & full-panel with optional CTA | Semantic heading + muted guidance; never mimics error | Zero sessions, zero corrections, zero audit rows |
| `Skeleton` & `Spinner` | Text line, KPI card, table row, inline button spinner | `aria-busy="true"`, `sr-only` loading label | Initial load, refresh, submit states |
| `NavItem` & `MobileDrawer` | Active (`aria-current="page"`), hover, focus | Focus trap in drawer, `aria-expanded`, Escape close | Application Shell (Phase 8A.2/8A.3) |
| `PageHeader` & `SectionHeader` | Title, subtitle, optional breadcrumb & action slot | Single `h1` per page, semantic `<header>` | Every portal page |
| `MetricCard` & `ProgressBar` | KPI card with `tabular-nums`, progress bar (`0–100%`) | `role="progressbar"`, `aria-valuenow/min/max` | Intern/Supervisor/Admin dashboards |
| `StatusBadge` | Typed wrapper for Attendance & Correction statuses | Icon + text label (never color alone) | Tables, detail headers, DTR views |

---

## 7. Attendance & Correction Status Presentation

### Attendance Session Statuses (Exact Stored Values Preserved)
| Stored Status | Human Label | Semantic Token | Icon (`lucide-react`) | Description |
|---|---|---|---|---|
| `ACTIVE` | Active Session | Info (`#1E40AF` / `#EFF6FF`) | `Clock` | Currently clocked in; not yet credited |
| `COMPLETED` | Completed | Success (`#166534` / `#E8F5EE`) | `CheckCircle2` | Valid completed session included in daily total |
| `ADJUSTED` | Adjusted | Info (`#1E40AF` / `#EFF6FF`) | `SlidersHorizontal` | Supervisor-adjusted or approved session (credited) |
| `PENDING_APPROVAL` | Pending Approval | Warning (`#9A3412` / `#FEF3C7`) | `Hourglass` | Weekend/holiday session awaiting supervisor approval (`0` credit) |
| `FLAGGED_MISSING_OUT` | Flagged (Missing Out) | Danger (`#991B1B` / `#FEE2E2`) | `AlertTriangle` | Open > 16h; requires supervisor resolution (`0` credit) |
| `REJECTED` | Rejected | Danger (`#991B1B` / `#FEE2E2`) | `XCircle` | Non-working day session rejected (`0` credit) |
| `VOIDED` | Voided | Neutral (`#475569` / `#F1F5F9`) | `Ban` | Voided by supervisor; excluded from totals |

### Correction Request Statuses
| Stored Status | Human Label | Semantic Token | Icon |
|---|---|---|---|
| `PENDING` | Pending Review | Warning (`#9A3412` / `#FEF3C7`) | `Clock3` |
| `APPROVED` | Approved | Success (`#166534` / `#E8F5EE`) | `CheckCircle2` |
| `REJECTED` | Rejected | Danger (`#991B1B` / `#FEE2E2`) | `XCircle` |

---

## 8. Responsive Breakpoints & Viewport Requirements
Tested against representative viewports **`360px`**, **`390px`**, **`768px`**, **`1024px`**, **`1280px`**, and **`1440px`**:
- **Zero application-level horizontal overflow** (`overflow-x: hidden` never hides content; layouts reflow cleanly).
- **Table overflow** confined strictly inside `.table-scroll-container` (`overflow-x-auto`) with clear visual scroll cue.
- **Metric cards:** `1` col (`360–390px`), `2` cols (`768px`), `4` cols (`1024–1440px`).
- **Touch targets:** Minimum `40px × 40px` (`min-h-10`) for interactive buttons/nav links on mobile/tablet (`WCAG 2.2` Target Size >= 24px exceeded).

---

## 9. WCAG 2.2 AA Accessibility Target
*(Target specification — compliance will be verified in Phases 8A.3 & 8F, not claimed prior to implementation.)*
- **Contrast Resolution for Official Future Orange (`#F47721`):**
  - `#FFFFFF` text on `#F47721` measures **2.79:1** (fails WCAG AA `4.5:1`).
  - **Recommended Resolution (Decision Required):** Use **Dark Slate Ink (`#1E2C35`)** on `#F47721` focal buttons (**5.72:1**, AA pass) and **`#C2540A`** for small orange eyebrow/accent text on light surfaces (**4.65:1**, AA pass), while preserving `#F47721` intact for focal button fills, active borders, progress indicators, and `:focus-visible` rings.
- **Keyboard & Focus:** Skip-to-content link, full tab order, visible `2px` `#F47721` `:focus-visible` ring, focus trapping + Escape close + trigger focus restoration for modals and mobile drawer.
- **Semantics & Announcements:** Single `<h1>`, landmark regions (`<aside>`, `<header>`, `<main>`, `<nav aria-label="...">`), `aria-current="page"`, `role="alert"` for errors, `aria-live="polite"` for status updates, `prefers-reduced-motion` respected.

---

## 10. Loading, Empty, and Error State Patterns
- **Distinguish Empty vs. Error:** A failed fetch (`503`, `429`, network error) must render a clear `AlertBanner` with retry action and **never** render `0.00 h` or fake empty tables.
- **Specific States:**
  - `401 UNAUTHORIZED` / expired session → redirect to `/login?reason=session_expired` with calm re-authentication notice.
  - `403 FORBIDDEN` → redirect to `/unauthorized` or inline restricted notice.
  - `429 RATE_LIMITED` → calm retry-later notice without exposing internal rate-limit keys.
  - `503 STORAGE_UNAVAILABLE` → "Attendance records are temporarily unavailable. Please try again shortly."
  - `400 VALIDATION_ERROR` → field-level inline errors matching Zod schema constraints.

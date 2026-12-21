/**
 * PHASE 6 SCAFFOLD PLACEHOLDER DATA ONLY.
 *
 * Clearly labeled illustrative data used strictly to validate layout,
 * brand tokens, and component hierarchy during Phase 6 scaffolding.
 * Live Google Sheets and Discord OAuth2 integrations begin in Phase 7.
 */

import { APPROVED_SUPERVISORS, DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";

export interface PlaceholderDailyRow {
  date: string;
  day: string;
  sessionsCount: number;
  sessionsSummary: string;
  renderedMinutes: number;
  breakMinutes: number;
  creditedMinutes: number;
  remarks: string;
}

export const PLACEHOLDER_INTERN = {
  internId: "INT-001",
  fullName: "Sample Intern (Placeholder)",
  school: "Sample University",
  course: "BS Computer Science",
  team: "Takumi",
  supervisorName: APPROVED_SUPERVISORS[0],
  startDate: "2027-01-04",
  projectedEndDate: "2027-03-31",
  requiredMinutes: DEFAULT_ATTENDANCE_POLICY.defaultRequiredMinutes,
  totalCreditedMinutes: 168 * 60,
  remainingMinutes: (486 - 168) * 60,
  completionPercent: 34.6,
} as const;

export const PLACEHOLDER_DAILY_ROWS: readonly PlaceholderDailyRow[] = [
  {
    date: "2027-01-18",
    day: "Mon",
    sessionsCount: 3,
    sessionsSummary: "08:00–11:00, 13:00–16:00, 19:00–22:00",
    renderedMinutes: 9 * 60,
    breakMinutes: 60,
    creditedMinutes: 8 * 60,
    remarks: "Illustrative 3-session flexible day (Project Plan p.2 example)",
  },
  {
    date: "2027-01-19",
    day: "Tue",
    sessionsCount: 2,
    sessionsSummary: "09:00–12:00, 13:00–17:00",
    renderedMinutes: 7 * 60,
    breakMinutes: 60,
    creditedMinutes: 6 * 60,
    remarks: "Illustrative 7h rendered → 6h credited",
  },
  {
    date: "2027-01-20",
    day: "Wed",
    sessionsCount: 2,
    sessionsSummary: "08:00–13:00, 14:00–19:00",
    renderedMinutes: 10 * 60,
    breakMinutes: 60,
    creditedMinutes: 8 * 60,
    remarks: "Illustrative 10h rendered → 8h cap (1h excess logged, not carried)",
  },
];

export const PLACEHOLDER_ASSIGNED_INTERNS = [
  {
    internId: "INT-001",
    fullName: "Sample Intern A (Placeholder)",
    team: "Takumi",
    status: "Clocked In (Provisional)",
    monthlyCreditedMinutes: 22 * 60,
    remainingMinutes: 318 * 60,
    pendingCorrections: 1,
  },
  {
    internId: "INT-002",
    fullName: "Sample Intern B (Placeholder)",
    team: "Takumi",
    status: "Offline",
    monthlyCreditedMinutes: 40 * 60,
    remainingMinutes: 280 * 60,
    pendingCorrections: 0,
  },
] as const;

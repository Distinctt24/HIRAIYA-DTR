import type { ComponentType } from "react";
import {
  Calendar,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  ShieldCheck,
  Users,
} from "lucide-react";
import type { UserRole } from "@hiraiya/core";

export interface NavItemConfig {
  readonly href: string;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}

export interface RoleNavigationConfig {
  readonly groupLabel: string;
  readonly roleBadgeLabel: string;
  readonly homeHref: string;
  readonly items: readonly NavItemConfig[];
}

/**
 * Approved Role-Specific Navigation Matrix (existing routes only).
 * Contextual routes (/supervisor/interns/[internId], /dtr/[internId]/print)
 * are intentionally excluded from static sidebar navigation.
 *
 * NOTE: Navigation filtering is for UX clarity only and NEVER replaces
 * server-side `requirePageAccess()` or API RBAC enforcement.
 */
export const ROLE_NAVIGATION_MAP: Record<UserRole, RoleNavigationConfig> = {
  INTERN: {
    groupLabel: "Intern Portal",
    roleBadgeLabel: "Intern",
    homeHref: "/intern",
    items: [
      { href: "/intern", label: "Dashboard", icon: LayoutDashboard },
      { href: "/intern/dtr", label: "My DTR", icon: FileSpreadsheet },
      { href: "/intern/corrections", label: "Corrections", icon: ClipboardCheck },
    ],
  },
  SUPERVISOR: {
    groupLabel: "Supervisor Portal",
    roleBadgeLabel: "Supervisor",
    homeHref: "/supervisor",
    items: [
      { href: "/supervisor", label: "Assigned Interns", icon: Users },
      { href: "/supervisor/corrections", label: "Correction Queue", icon: Clock },
      { href: "/supervisor/audit", label: "Audit History", icon: History },
    ],
  },
  ADMIN: {
    groupLabel: "Administration",
    roleBadgeLabel: "Administrator",
    homeHref: "/admin",
    items: [
      { href: "/admin", label: "System Overview", icon: ShieldCheck },
      { href: "/admin/users", label: "Users & Roles", icon: Users },
      { href: "/admin/holidays", label: "Holidays", icon: Calendar },
    ],
  },
};

export function getNavigationForRole(role: UserRole | null | undefined): RoleNavigationConfig | null {
  if (!role) return null;
  return ROLE_NAVIGATION_MAP[role] ?? null;
}

export function getPageContextTitle(pathname: string): string {
  if (pathname === "/intern") return "Intern Dashboard";
  if (pathname === "/intern/dtr") return "My Monthly DTR";
  if (pathname === "/intern/corrections") return "Correction Requests";
  if (pathname === "/supervisor") return "Assigned Interns";
  if (pathname === "/supervisor/corrections") return "Correction Approval Queue";
  if (pathname === "/supervisor/audit") return "Adjustment Audit History";
  if (pathname.startsWith("/supervisor/interns/")) return "Intern Attendance Detail";
  if (pathname === "/admin") return "Administration Overview";
  if (pathname === "/admin/users") return "Users & Roles";
  if (pathname === "/admin/holidays") return "Holiday Configuration";
  return "HIRAIYA DTR";
}

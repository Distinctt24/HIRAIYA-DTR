"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Menu } from "lucide-react";
import type { UserRole } from "@hiraiya/core";
import { HiraiyaEmblem, HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MobileDrawer } from "./mobile-drawer";
import { getNavigationForRole, getPageContextTitle } from "./navigation";

export interface AppShellUser {
  readonly fullName: string;
  readonly role: UserRole;
  readonly team?: string;
}

export interface AppShellProps {
  children: React.ReactNode;
  /**
   * Authoritative server-resolved user identity passed from `(portal)/layout.tsx` in Phase 8A.3.
   * When omitted during Phase 8A.2, renders a safe minimal navigation presentation without
   * exposing unauthorized role groups or inventing a fake identity.
   */
  user?: AppShellUser | null;
  onLogout?: () => void;
  logoutLoading?: boolean;
  isTestingEnvironment?: boolean;
}

export function AppShell({
  children,
  user = null,
  onLogout,
  logoutLoading = false,
  isTestingEnvironment = true,
}: AppShellProps) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  const roleNav = getNavigationForRole(user?.role);
  const pageTitle = getPageContextTitle(pathname);

  // Close mobile drawer automatically on route navigation
  React.useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const navContent = (
    <nav aria-label="Primary navigation" className="space-y-4">
      {roleNav ? (
        <div>
          <p className="px-2.5 pb-2 text-[11px] font-semibold uppercase tracking-wider text-brand-orange">
            {roleNav.groupLabel}
          </p>
          <ul className="space-y-1">
            {roleNav.items.map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href ||
                (item.href !== roleNav.homeHref && pathname.startsWith(`${item.href}/`));
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex min-h-[40px] items-center gap-2.5 rounded-md border-l-2 px-2.5 py-2 text-sm font-medium transition-colors",
                      isActive
                        ? "border-brand-orange bg-white/15 text-white"
                        : "border-transparent text-ink-on-dark/90 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="rounded-md border border-white/15 bg-white/5 px-3 py-3 text-xs leading-relaxed text-ink-on-dark/90">
          <p className="font-semibold text-white">Navigation Pending Session</p>
          <p className="mt-1 text-ink-on-dark/80">
            Role-specific navigation links appear once server-resolved authentication is connected
            in Phase 8A.3.
          </p>
        </div>
      )}
    </nav>
  );

  const sidebarFooter = (
    <div className="space-y-1.5 text-[11px] text-ink-on-dark/80">
      {isTestingEnvironment && (
        <div className="inline-flex items-center rounded border border-brand-orange/60 bg-brand-orange/15 px-2 py-0.5 font-semibold text-ink-on-dark">
          Testing Environment
        </div>
      )}
      <p>Asia/Manila (UTC+8)</p>
      <p className="text-ink-on-dark/65">HIRAIYA · Team Takumi</p>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-surface-app lg:flex-row">
      {/* Desktop Persistent 256px Deep Slate Sidebar (>= 1024px) */}
      <aside className="no-print on-dark hidden w-64 shrink-0 flex-col border-r border-brand-slate-hover bg-surface-sidebar text-ink-on-dark lg:flex">
        <div className="flex h-14 shrink-0 items-center border-b border-white/10 px-5">
          <Link
            href={roleNav?.homeHref ?? "/"}
            className="flex items-center gap-2 rounded focus-visible:outline-none"
            aria-label="HIRAIYA DTR Home"
          >
            <HiraiyaWordmark variant="reverse" className="w-28" />
          </Link>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4">{navContent}</div>

        <div className="shrink-0 border-t border-white/10 px-5 py-3.5">{sidebarFooter}</div>
      </aside>

      {/* Mobile & Tablet Compact Top Bar (< 1024px) */}
      <header className="no-print on-dark sticky top-0 z-30 flex h-14 items-center justify-between border-b border-brand-slate-hover bg-surface-sidebar px-3 text-ink-on-dark lg:hidden">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            className="flex h-10 w-10 items-center justify-center rounded-md text-ink-on-dark transition-colors hover:bg-white/10"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link
            href={roleNav?.homeHref ?? "/"}
            className="flex items-center rounded"
            aria-label="HIRAIYA DTR Home"
          >
            <HiraiyaWordmark variant="reverse" className="w-24" />
          </Link>
        </div>
        <div className="flex items-center gap-2">
          {roleNav && (
            <Badge variant="cream" className="border-white/20 bg-white/15 text-white">
              {roleNav.roleBadgeLabel}
            </Badge>
          )}
          <HiraiyaEmblem className="w-6" />
        </div>
      </header>

      {/* Accessible Slide-Over Mobile/Tablet Drawer */}
      <MobileDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        footer={
          <div className="space-y-3">
            {user && (
              <div className="space-y-1 border-b border-white/10 pb-3">
                <p className="truncate text-sm font-semibold text-white">{user.fullName}</p>
                {roleNav && (
                  <p className="text-xs text-ink-on-dark/80">{roleNav.roleBadgeLabel}</p>
                )}
              </div>
            )}
            {onLogout && (
              <Button
                variant="outline"
                size="sm"
                onClick={onLogout}
                loading={logoutLoading}
                loadingText="Signing out..."
                className="w-full justify-center border-white/25 bg-white/10 text-white hover:bg-white/20"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Sign out</span>
              </Button>
            )}
            {sidebarFooter}
          </div>
        }
      >
        {navContent}
      </MobileDrawer>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Desktop 56px Top Context Bar */}
        <header className="no-print hidden h-14 shrink-0 items-center justify-between gap-4 border-b border-surface-border bg-surface-primary px-6 lg:flex">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate text-sm font-semibold text-ink-primary">{pageTitle}</span>
            {isTestingEnvironment && (
              <Badge variant="warning" className="text-[10px]">
                Testing Environment
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {user ? (
              <>
                <div className="text-right">
                  <p className="text-xs font-semibold leading-tight text-ink-primary">
                    {user.fullName}
                  </p>
                  {user.team && (
                    <p className="text-[11px] leading-tight text-ink-muted">Team {user.team}</p>
                  )}
                </div>
                {roleNav && <Badge variant="slate">{roleNav.roleBadgeLabel}</Badge>}
              </>
            ) : (
              <span className="text-xs text-ink-muted">Session context pending (Phase 8A.3)</span>
            )}

            {onLogout ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onLogout}
                loading={logoutLoading}
                loadingText="Signing out..."
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign out</span>
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled title="Logout connects in Phase 8A.3">
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign out</span>
              </Button>
            )}
          </div>
        </header>

        {/* Main Content Region */}
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-7xl flex-1 p-4 focus:outline-none lg:p-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}

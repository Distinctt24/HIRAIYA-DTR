import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { HiraiyaEmblem, HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { getOptionalAuthenticatedUser } from "@/lib/auth/page-guard";
import { defaultHomeRouteForRole } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const auth = await getOptionalAuthenticatedUser();
  if (auth.status === "authenticated") {
    redirect(defaultHomeRouteForRole(auth.user.role));
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface-app">
      {/* Compact Brand Header */}
      <header className="border-b border-surface-border bg-surface-primary">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <HiraiyaWordmark variant="primary" className="w-32 sm:w-36" />
          </div>
          <Badge variant="warning">Testing Environment</Badge>
        </div>
      </header>

      {/* Main Internal Operations Entry */}
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-10 sm:px-6"
      >
        <Card className="border-t-4 border-t-brand-slate">
          <CardHeader className="space-y-3 pb-4">
            <div className="flex items-center gap-2.5">
              <HiraiyaEmblem className="w-7" />
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-accent">
                Team Takumi · Internal Operations
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-ink-primary sm:text-[26px]">
              Internship Attendance &amp; Daily Time Record System
            </h1>
            <p className="text-sm leading-relaxed text-ink-secondary">
              Centralized internship attendance tracking integrated with Tokimori (時守 · Keeper of
              Time) on Discord, supervisor correction review, audited adjustments, and official A4
              Daily Time Record (DTR) reporting.
            </p>
          </CardHeader>

          <CardContent className="space-y-5">
            {auth.status === "service_unavailable" && (
              <AlertBanner variant="danger" title="Service Temporarily Unavailable">
                We couldn&apos;t verify your session because the attendance backend is temporarily
                unavailable. Please try again shortly.
              </AlertBanner>
            )}

            <AlertBanner variant="warning" title="Integration Testing Environment">
              This local instance is configured for Team Takumi system integration testing. Records
              displayed here are synthetic test data and do not represent official HIRAIYA
              internship attendance.
            </AlertBanner>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button asChild variant="accent" size="lg" className="w-full sm:w-auto">
                <Link href="/login">
                  <span>Continue to Sign In</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </CardContent>

          <CardFooter className="flex-col items-start gap-2 bg-surface-secondary sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-xs text-ink-secondary">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
              <span>
                Access is restricted to registered HIRAIYA interns, supervisors, and
                administrators.
              </span>
            </div>
          </CardFooter>
        </Card>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-surface-border bg-surface-primary">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-ink-muted sm:px-6">
          <span>HIRAIYA Internal Operations · Team Takumi</span>
          <span className="tabular-nums">Attendance Timezone: Asia/Manila (UTC+8)</span>
        </div>
      </footer>
    </div>
  );
}

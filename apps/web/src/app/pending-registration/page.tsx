import Link from "next/link";
import { ArrowLeft, Clock } from "lucide-react";
import { HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

/**
 * Branded HIRAIYA Pending Registration page (M-10).
 *
 * Displayed when Discord OAuth2 succeeded and the user's HIRAIYA guild membership
 * plus approved Intern Discord role were recognized, but an Administrator has not
 * yet completed their authoritative internship profile in the system.
 *
 * Security Guarantee:
 * - Zero privileged application session is issued to pending users.
 * - Zero automatic Google Sheets enrollment writes are performed.
 * - Zero internal account identifiers or private attendance data are exposed.
 */
export default function PendingRegistrationPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface-app px-4 py-10">
      <main id="main-content" tabIndex={-1} className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center space-y-2 text-center">
          <HiraiyaWordmark variant="primary" className="w-40" />
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-accent">
            Team Takumi · Internship Attendance System
          </p>
        </div>

        <Card className="border-t-4 border-t-brand-orange">
          <CardHeader className="space-y-2">
            <div className="flex items-center gap-2 text-brand-slate">
              <Clock className="h-4 w-4 shrink-0 text-brand-orange" aria-hidden="true" />
              <span className="text-xs font-semibold uppercase tracking-wider">
                Pending Administrative Review
              </span>
            </div>
            <CardTitle className="text-xl font-bold">Internship Profile Pending</CardTitle>
            <CardDescription>
              Your Discord sign-in succeeded and your HIRAIYA internship eligibility was recognized.
              Your internship profile must be completed by an authorized Administrator before
              attendance and DTR access is activated.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <AlertBanner variant="info" title="Next Step — Contact Your Administrator">
              Please reach out to an authorized HIRAIYA or Team Takumi Administrator so they can
              complete your verified full name, team assignment, internship start date, required
              hours, and assigned supervisor.
            </AlertBanner>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Button asChild variant="primary" className="w-full sm:w-auto">
                <Link href="/login">Return to Sign In</Link>
              </Button>
              <Button asChild variant="outline" className="w-full sm:w-auto">
                <Link href="/">
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>System Overview</span>
                </Link>
              </Button>
            </div>
          </CardContent>

          <CardFooter className="bg-surface-secondary text-xs text-ink-muted">
            <span>HIRAIYA Internal Operations · Admin-Reviewed Intern Onboarding</span>
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { DiscordSignInButton } from "@/components/auth/discord-sign-in-button";
import { HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getAuthErrorPresentation } from "@/lib/auth/auth-errors";
import { resolveAuthorizedRedirectPath, validateRedirectPath } from "@/lib/auth/discord-oauth";
import { getOptionalAuthenticatedUser } from "@/lib/auth/page-guard";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; redirectTo?: string }>;
}) {
  const params = await searchParams;
  const safeRedirectTo = validateRedirectPath(params.redirectTo);

  const auth = await getOptionalAuthenticatedUser();
  if (auth.status === "authenticated") {
    redirect(resolveAuthorizedRedirectPath(safeRedirectTo, auth.user.role));
  }

  const errorBanner =
    auth.status === "service_unavailable"
      ? getAuthErrorPresentation("service_unavailable")
      : getAuthErrorPresentation(params.error);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface-app px-4 py-10">
      <main id="main-content" tabIndex={-1} className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center space-y-2 text-center">
          <HiraiyaWordmark variant="primary" className="w-44" />
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-accent">
            Team Takumi · Internship Attendance System
          </p>
        </div>

        <Card className="border-t-4 border-t-brand-slate">
          <CardHeader className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-xl font-bold">Sign in to HIRAIYA DTR</CardTitle>
              <Badge variant="warning">Test Env</Badge>
            </div>
            <CardDescription>
              Authenticate using your registered HIRAIYA Discord account to view your attendance
              records, internship progress, and Daily Time Record.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {errorBanner && (
              <AlertBanner variant={errorBanner.variant} title={errorBanner.title}>
                {errorBanner.message}
              </AlertBanner>
            )}

            <AlertBanner variant="warning" title="Testing Environment">
              This local instance connects to the Team Takumi integration test environment.
            </AlertBanner>

            <div className="space-y-2">
              <DiscordSignInButton redirectTo={safeRedirectTo === "/" ? null : safeRedirectTo} />
              <p id="discord-signin-note" className="text-center text-xs text-ink-muted">
                Uses Discord <code className="font-mono">identify</code> scope only. No separate
                password is required.
              </p>
            </div>

            <div className="rounded-md border border-surface-divider bg-surface-secondary p-3 text-xs leading-relaxed text-ink-secondary">
              <div className="flex items-start gap-2">
                <ShieldAlert
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate"
                  aria-hidden="true"
                />
                <p>
                  Application access and roles are governed strictly by your registered HIRAIYA
                  profile. Discord server roles do not grant HIRAIYA administrator or attendance
                  editing permissions.
                </p>
              </div>
            </div>
          </CardContent>

          <CardFooter className="justify-between bg-surface-secondary text-xs text-ink-muted">
            <Link
              href="/"
              className="inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-ink-primary hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to System Overview</span>
            </Link>
            <span className="tabular-nums">UTC+8</span>
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}

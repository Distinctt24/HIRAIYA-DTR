import Link from "next/link";
import { ArrowLeft, ShieldOff } from "lucide-react";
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
import { getOptionalAuthenticatedUser } from "@/lib/auth/page-guard";
import { defaultHomeRouteForRole } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

export default async function UnauthorizedPage() {
  const auth = await getOptionalAuthenticatedUser();
  const homeHref =
    auth.status === "authenticated" ? defaultHomeRouteForRole(auth.user.role) : null;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface-app px-4 py-10">
      <main id="main-content" tabIndex={-1} className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center space-y-2 text-center">
          <HiraiyaWordmark variant="primary" className="w-40" />
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-accent">
            Team Takumi · Internship Attendance System
          </p>
        </div>

        <Card className="border-t-4 border-t-semantic-danger">
          <CardHeader className="space-y-2">
            <div className="flex items-center gap-2 text-semantic-danger">
              <ShieldOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold uppercase tracking-wider">
                Access Restricted
              </span>
            </div>
            <CardTitle className="text-xl font-bold">Account Not Authorized</CardTitle>
            <CardDescription>
              Your account is not provisioned for this resource, is currently inactive, or does not
              have permission to view the requested page.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <AlertBanner variant="danger" title="Need Access?">
              Contact your assigned HIRAIYA Supervisor or Team Takumi Administrator to confirm your
              registered profile status and role assignment.
            </AlertBanner>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              {homeHref ? (
                <Button asChild variant="primary" className="w-full sm:w-auto">
                  <Link href={homeHref}>Return to My Portal</Link>
                </Button>
              ) : (
                <>
                  <Button asChild variant="primary" className="w-full sm:w-auto">
                    <Link href="/login">Return to Sign In</Link>
                  </Button>
                  <Button asChild variant="outline" className="w-full sm:w-auto">
                    <Link href="/">
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      <span>System Overview</span>
                    </Link>
                  </Button>
                </>
              )}
            </div>
          </CardContent>

          <CardFooter className="bg-surface-secondary text-xs text-ink-muted">
            <span>HIRAIYA Internal Operations · Server-Side Access Control</span>
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}

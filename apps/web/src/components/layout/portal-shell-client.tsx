"use client";

import * as React from "react";
import { AppShell, type AppShellUser } from "@/components/layout/app-shell";
import { AlertBanner } from "@/components/ui/alert-banner";

export const WEB_CSRF_HEADER_NAME = "x-requested-with";
export const WEB_CSRF_HEADER_VALUE = "hiraiya-web";

/**
 * Executes CSRF-protected logout against `POST /api/auth/logout`.
 * Clears the HIRAIYA HttpOnly session cookie without signing out of Discord globally.
 */
export async function performWebLogout(fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean }> {
  const response = await fetchImpl("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      [WEB_CSRF_HEADER_NAME]: WEB_CSRF_HEADER_VALUE,
    },
  });
  if (!response.ok) {
    return { ok: false };
  }
  return { ok: true };
}

export function PortalShellClient({
  user,
  children,
}: {
  user: AppShellUser | null;
  children: React.ReactNode;
}) {
  const [logoutLoading, setLogoutLoading] = React.useState(false);
  const [logoutError, setLogoutError] = React.useState<string | null>(null);

  const handleLogout = React.useCallback(async () => {
    if (logoutLoading) return;
    setLogoutLoading(true);
    setLogoutError(null);

    try {
      const result = await performWebLogout();
      if (!result.ok) {
        setLogoutError("We couldn't sign you out right now. Please try again.");
        setLogoutLoading(false);
        return;
      }
      // Full navigation ensures Next.js client router cache is cleared after logout
      window.location.assign("/login");
    } catch {
      setLogoutError("Network error while signing out. Please check your connection and try again.");
      setLogoutLoading(false);
    }
  }, [logoutLoading]);

  return (
    <AppShell user={user} onLogout={handleLogout} logoutLoading={logoutLoading}>
      {logoutError && (
        <div className="mb-4">
          <AlertBanner variant="danger" title="Sign-out failed">
            {logoutError}
          </AlertBanner>
        </div>
      )}
      {children}
    </AppShell>
  );
}

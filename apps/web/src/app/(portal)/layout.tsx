import { getOptionalAuthenticatedUser } from "@/lib/auth/page-guard";
import { PortalShellClient } from "@/components/layout/portal-shell-client";
import type { AppShellUser } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const auth = await getOptionalAuthenticatedUser();

  // Pass only minimal browser-safe presentation fields — never discordUserId, email, or tokens.
  const shellUser: AppShellUser | null =
    auth.status === "authenticated"
      ? {
          fullName: auth.displayName ?? auth.user.fullName,
          role: auth.user.role,
          team: auth.user.team,
        }
      : null;

  return <PortalShellClient user={shellUser}>{children}</PortalShellClient>;
}

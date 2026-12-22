import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { API_ERROR_CODES, type InternProfile, type UserRole } from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";
import { assertCanReadIntern, assertRole, resolveAuthenticatedUser } from "./rbac";
import { getAppRuntime } from "./runtime";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./session";

export type OptionalAuthResult =
  | {
      readonly status: "authenticated";
      readonly user: InternProfile;
      readonly displayName?: string;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing" | "invalid_or_expired";
    }
  | { readonly status: "service_unavailable" };

/**
 * Pure, testable optional session resolver that distinguishes:
 * - Valid active user -> `authenticated`
 * - Missing / invalid / expired / inactive session -> `unauthenticated`
 * - Backend / Google Sheets / config outage -> `service_unavailable`
 *   (NEVER misclassifies a storage outage as unauthorized and NEVER grants access.)
 */
export async function resolveOptionalSession(params: {
  sessionCookie: string | undefined;
}): Promise<OptionalAuthResult> {
  if (!params.sessionCookie) {
    return { status: "unauthenticated", reason: "missing" };
  }

  let runtime;
  try {
    runtime = getAppRuntime();
  } catch {
    return { status: "service_unavailable" };
  }

  try {
    const nowDate = new Date(runtime.nowMs());
    const user = await resolveAuthenticatedUser({
      sessionCookie: params.sessionCookie,
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate,
    });
    const verifiedToken = await verifySessionToken(
      params.sessionCookie,
      runtime.authConfig.sessionSecret,
      nowDate,
    );
    return { status: "authenticated", user, displayName: verifiedToken?.displayName };
  } catch (err) {
    if (err instanceof SheetsDataError && err.code === API_ERROR_CODES.UNAUTHORIZED) {
      return { status: "unauthenticated", reason: "invalid_or_expired" };
    }
    return { status: "service_unavailable" };
  }
}

/**
 * Request-scoped (per-render) memoized optional identity lookup.
 * Shares one authoritative non-cached Google Sheets lookup between `(portal)/layout.tsx`
 * and inner `page.tsx` within the same HTTP request without any cross-request caching.
 */
export const getOptionalAuthenticatedUser = cache(async (): Promise<OptionalAuthResult> => {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return resolveOptionalSession({ sessionCookie });
});

/**
 * Server-side route protection guard for protected Next.js pages (including /dtr/[internId]/print).
 *
 * Evaluates live server-side authentication, role, and optional target-intern scoping:
 * - Missing session -> redirects to `/login`
 * - Invalid/expired session -> redirects to `/login?error=session_expired`
 * - Backend service unavailable -> redirects to `/login?error=service_unavailable`
 * - Authenticated but unauthorized / unassigned -> redirects to `/unauthorized`
 */
export async function requirePageAccess(params: {
  allowedRoles: readonly UserRole[];
  targetInternId?: string;
}): Promise<InternProfile> {
  const auth = await getOptionalAuthenticatedUser();

  if (auth.status === "service_unavailable") {
    redirect("/login?error=service_unavailable");
  }
  if (auth.status === "unauthenticated") {
    redirect(auth.reason === "invalid_or_expired" ? "/login?error=session_expired" : "/login");
  }

  const actor = auth.user;
  const runtime = getAppRuntime();

  try {
    assertRole(actor, params.allowedRoles);
    if (params.targetInternId) {
      await assertCanReadIntern(actor, params.targetInternId, runtime.users);
    }
  } catch (err) {
    if (err instanceof SheetsDataError && (err.statusCode === 403 || err.statusCode === 404)) {
      redirect("/unauthorized");
    }
    redirect("/login?error=service_unavailable");
  }

  return actor;
}

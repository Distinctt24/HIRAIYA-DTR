import type { InternProfile, UserRole } from "@hiraiya/core";
import type { DiscordUserIdentity } from "./discord-oauth";

export type OnboardingEligibilityOutcome =
  | {
      readonly status: "AUTHORIZED_EXISTING";
      readonly role: UserRole;
      readonly internId: string;
    }
  | {
      readonly status: "ELIGIBLE_PENDING_REGISTRATION";
      readonly proposedRole: "INTERN";
      readonly matchedRoleIds: readonly string[];
    }
  | {
      readonly status: "DENIED";
      readonly reason:
        | "BOT_ACCOUNT_NOT_ALLOWED"
        | "INACTIVE_ACCOUNT"
        | "DUPLICATE_IDENTITY_CONFLICT"
        | "NOT_IN_APPROVED_GUILD"
        | "MISSING_INTERN_ROLE"
        | "UNREGISTERED_USER";
    };

/**
 * Pure offline evaluator for authorized HIRAIYA intern onboarding eligibility.
 *
 * Security & Governance Guarantees:
 * - Never performs live spreadsheet writes or auto-activates incomplete profiles.
 * - Never grants SUPERVISOR or ADMIN roles from Discord guild roles or server admin flags.
 * - Preserves authoritative provisioned roles for existing ACTIVE users.
 * - Blocks INACTIVE accounts and duplicate Discord identity conflicts unconditionally.
 */
export function evaluateInternOnboardingEligibility(params: {
  readonly identity: DiscordUserIdentity;
  readonly existingProfile: InternProfile | null;
  readonly duplicateDiscordIdConflict?: boolean;
  readonly approvedGuildId: string | null;
  readonly approvedInternRoleIds: readonly string[];
}): OnboardingEligibilityOutcome {
  if (params.identity.isBot === true) {
    return { status: "DENIED", reason: "BOT_ACCOUNT_NOT_ALLOWED" };
  }

  if (params.duplicateDiscordIdConflict) {
    return { status: "DENIED", reason: "DUPLICATE_IDENTITY_CONFLICT" };
  }

  if (params.existingProfile) {
    if (params.existingProfile.status !== "ACTIVE") {
      return { status: "DENIED", reason: "INACTIVE_ACCOUNT" };
    }
    return {
      status: "AUTHORIZED_EXISTING",
      role: params.existingProfile.role,
      internId: params.existingProfile.internId,
    };
  }

  // Unregistered user: evaluate guild + approved internship role eligibility only.
  // Never auto-grants SUPERVISOR or ADMIN privileges.
  if (!params.approvedGuildId || params.approvedInternRoleIds.length === 0) {
    return { status: "DENIED", reason: "UNREGISTERED_USER" };
  }

  if (params.identity.inApprovedGuild !== true) {
    return { status: "DENIED", reason: "NOT_IN_APPROVED_GUILD" };
  }

  const userRoles = params.identity.guildRoleIds ?? [];
  const matchedRoleIds = params.approvedInternRoleIds.filter((roleId) =>
    userRoles.includes(roleId),
  );
  if (matchedRoleIds.length === 0) {
    return { status: "DENIED", reason: "MISSING_INTERN_ROLE" };
  }

  return {
    status: "ELIGIBLE_PENDING_REGISTRATION",
    proposedRole: "INTERN",
    matchedRoleIds,
  };
}

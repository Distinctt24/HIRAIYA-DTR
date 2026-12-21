/**
 * Server-only evaluation of whether printed DTR documents must carry the
 * non-production TEST / REVIEW COPY designation.
 *
 * Security & Governance Guarantee (Phase 8E.4 Section 17):
 * - NEVER relies solely on `NODE_ENV` (so a production build connected to
 *   `HIRAIYA DTR — TEST` still visibly stamps TEST / REVIEW COPY).
 * - NEVER accepts untrusted client input or query parameters.
 * - Requires explicit server-side production approval AND a non-test spreadsheet
 *   before removing the test/review designation.
 */
export interface DtrEnvironmentDesignation {
  readonly isProductionBuild: boolean;
  readonly targetsApprovedTestSheet: boolean;
  readonly hasOfficialProductionApproval: boolean;
  readonly isTestOrReviewCopy: boolean;
}

export function resolveDtrEnvironmentDesignation(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DtrEnvironmentDesignation {
  const isProductionBuild = env.NODE_ENV === "production";
  const sheetId = env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() ?? "";
  const approvedTestId = env.APPROVED_TEST_SPREADSHEET_ID?.trim() ?? "";
  const targetsApprovedTestSheet =
    sheetId.length > 0 && approvedTestId.length > 0 && sheetId === approvedTestId;
  const hasOfficialProductionApproval =
    env.HIRAIYA_OFFICIAL_PRODUCTION_REPORTING === "APPROVED" &&
    env.HIRAIYA_ENVIRONMENT === "production";

  const isTestOrReviewCopy =
    !isProductionBuild || targetsApprovedTestSheet || !hasOfficialProductionApproval;

  return {
    isProductionBuild,
    targetsApprovedTestSheet,
    hasOfficialProductionApproval,
    isTestOrReviewCopy,
  };
}

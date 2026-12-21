import { z } from "zod";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const UserRoleSchema = z.enum(["INTERN", "SUPERVISOR", "ADMIN"]);
export const AccountStatusSchema = z.enum(["ACTIVE", "COMPLETED", "INACTIVE"]);

export const SessionSourceSchema = z.enum([
  "DISCORD",
  "SUPERVISOR_MANUAL",
  "CORRECTION_APPROVAL",
]);

export const SessionStatusSchema = z.enum([
  "ACTIVE",
  "COMPLETED",
  "PENDING_APPROVAL",
  "FLAGGED_MISSING_OUT",
  "ADJUSTED",
  "REJECTED",
  "VOIDED",
]);

export const CorrectionRequestTypeSchema = z.enum([
  "EDIT_TIME",
  "ADD_MISSING_SESSION",
  "RESOLVE_MISSING_OUT",
  "REMARK_UPDATE",
]);

export const BotTimeActionInputSchema = z.object({
  discordUserId: z.string().min(1, "Discord user ID is required"),
  idempotencyKey: z.string().min(4, "Idempotency key is required"),
});

export const CreateCorrectionRequestSchema = z.object({
  targetSessionId: z.string().nullable().optional(),
  attendanceDate: z.string().regex(ISO_DATE_REGEX, "Use YYYY-MM-DD date format"),
  requestType: CorrectionRequestTypeSchema,
  proposedStartTimestamp: z.string().datetime({ offset: true }).nullable().optional(),
  proposedEndTimestamp: z.string().datetime({ offset: true }).nullable().optional(),
  reason: z.string().trim().min(10, "Please provide a clear reason (at least 10 characters)"),
});

export const SupervisorAdjustSessionSchema = z.object({
  attendanceDate: z.string().regex(ISO_DATE_REGEX).optional(),
  startTimestamp: z.string().datetime({ offset: true }).optional(),
  endTimestamp: z.string().datetime({ offset: true }).nullable().optional(),
  status: SessionStatusSchema.optional(),
  remarks: z.string().max(500).optional(),
  reason: z.string().trim().min(10, "Adjustment reason is required (min 10 characters)"),
});

export const ReviewCorrectionRequestSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  reviewNotes: z.string().trim().min(5, "Review note is required (min 5 characters)"),
});

export type BotTimeActionInput = z.infer<typeof BotTimeActionInputSchema>;
export type CreateCorrectionRequestInput = z.infer<typeof CreateCorrectionRequestSchema>;
export type SupervisorAdjustSessionInput = z.infer<typeof SupervisorAdjustSessionSchema>;
export type ReviewCorrectionRequestInput = z.infer<typeof ReviewCorrectionRequestSchema>;

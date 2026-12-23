import { z } from "zod";
import {
  AccountStatusSchema,
  CorrectionRequestTypeSchema,
  SessionStatusSchema,
  UserRoleSchema,
} from "@hiraiya/core";

const ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY_REGEX = /^\d{4}-\d{2}$/;

export const StrictIdSchema = z.string().regex(ID_REGEX, "Invalid identifier format");
export const StrictDateSchema = z.string().regex(ISO_DATE_REGEX, "Use YYYY-MM-DD format");
export const StrictMonthSchema = z.string().regex(MONTH_KEY_REGEX, "Use YYYY-MM format");
export const StrictTimestampSchema = z.string().datetime({ offset: true }).max(64);

export const BotTimeMutationSchema = z
  .object({
    discordUserId: z.string().min(1).max(64),
  })
  .strict();

export const BotCorrectionBodySchema = z
  .object({
    discordUserId: z.string().min(1).max(64),
    targetSessionId: StrictIdSchema.nullable().optional(),
    attendanceDate: StrictDateSchema,
    requestType: CorrectionRequestTypeSchema,
    proposedStartTimestamp: StrictTimestampSchema.nullable().optional(),
    proposedEndTimestamp: StrictTimestampSchema.nullable().optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const WebCreateCorrectionSchema = z
  .object({
    targetSessionId: StrictIdSchema.nullable().optional(),
    attendanceDate: StrictDateSchema,
    requestType: CorrectionRequestTypeSchema,
    proposedStartTimestamp: StrictTimestampSchema.nullable().optional(),
    proposedEndTimestamp: StrictTimestampSchema.nullable().optional(),
    reason: z.string().trim().min(10).max(500),
    idempotencyKey: z.string().min(4).max(128).optional(),
  })
  .strict();

export const WebReviewCorrectionSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    reviewNotes: z.string().trim().min(5).max(500),
    idempotencyKey: z.string().min(4).max(128).optional(),
  })
  .strict();

export const WebAddSessionSchema = z
  .object({
    internId: StrictIdSchema,
    attendanceDate: StrictDateSchema.optional(),
    startTimestamp: StrictTimestampSchema,
    endTimestamp: StrictTimestampSchema,
    remarks: z.string().max(500).optional(),
    reason: z.string().trim().min(10).max(500),
    idempotencyKey: z.string().min(4).max(128).optional(),
  })
  .strict();

export const WebAdjustSessionSchema = z
  .object({
    internId: StrictIdSchema,
    actionType: z.enum([
      "EDIT_SESSION",
      "RESOLVE_FLAGGED",
      "APPROVE_NON_WORKING_DAY",
      "REJECT_NON_WORKING_DAY",
      "VOID_SESSION",
    ]),
    attendanceDate: StrictDateSchema.optional(),
    startTimestamp: StrictTimestampSchema.optional(),
    endTimestamp: StrictTimestampSchema.nullable().optional(),
    status: SessionStatusSchema.optional(),
    remarks: z.string().max(500).optional(),
    reason: z.string().trim().min(10).max(500),
    idempotencyKey: z.string().min(4).max(128).optional(),
  })
  .strict();

export const AdminUpsertUserSchema = z
  .object({
    internId: StrictIdSchema,
    discordUserId: z.string().min(1).max(64),
    fullName: z.string().trim().min(2).max(120),
    email: z.string().email().max(160).optional(),
    school: z.string().trim().min(2).max(160),
    course: z.string().trim().min(2).max(160),
    team: z.string().trim().min(1).max(80),
    role: UserRoleSchema,
    canEditAttendance: z.boolean().default(false),
    permissions: z.array(z.enum(["ONBOARDING_REVIEW"])).max(4).optional(),
    supervisorId: StrictIdSchema.optional(),
    supervisorName: z.string().trim().max(120).default(""),
    requiredMinutes: z.number().int().min(60).max(100000).default(29160),
    startDate: StrictDateSchema,
    status: AccountStatusSchema.default("ACTIVE"),
    expectedRevision: z.string().min(8).max(128).optional(),
    expectedUpdatedAt: z.string().min(8).max(128).optional(),
    idempotencyKey: z.string().min(4).max(128).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const AdminSaveHolidaysSchema = z
  .object({
    holidays: z
      .array(
        z
          .object({
            holidayDate: StrictDateSchema,
            name: z.string().trim().min(1).max(120),
            type: z.enum(["OFF", "WORKING"]),
            notes: z.string().max(300).optional(),
          })
          .strict(),
      )
      .max(100),
    expectedCalendarVersion: z.string().min(8).max(128).optional(),
    idempotencyKey: z.string().min(4).max(128).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const BotShiftEventSchema = z
  .object({
    discordUserId: z.string().trim().min(1).max(64),
    eventType: z.enum([
      "BREAK_OUT",
      "LUNCH_BREAK_OUT",
      "BREAK_1_OUT",
      "BREAK_2_OUT",
      "BREAK_IN",
      "SESSION_PAUSE",
      "SESSION_RESUME",
    ]),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const RegistrationDecisionSchema = z
  .object({
    decision: z.enum(["APPROVED", "DENIED"]),
    reviewerDiscordUserId: z.string().trim().min(1).max(64).optional(),
    reviewNotes: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().min(4).max(128).optional(),
  })
  .strict();

export const ActivateApprovedInternSchema = z
  .object({
    internId: StrictIdSchema,
    fullName: z.string().trim().min(2).max(120),
    email: z.string().email().max(160).optional(),
    school: z.string().trim().min(2).max(160),
    course: z.string().trim().min(2).max(160),
    team: z.string().trim().min(1).max(80),
    supervisorId: StrictIdSchema,
    requiredMinutes: z.number().int().min(60).max(100000).default(29160),
    startDate: StrictDateSchema,
    idempotencyKey: z.string().min(4).max(128).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

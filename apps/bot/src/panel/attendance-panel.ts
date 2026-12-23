import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

/**
 * Stable, versioned, namespaced component IDs for the #intern-attendance panel
 * and correction request modal.
 */
export const ATTENDANCE_PANEL_IDS = {
  TIME_IN: "hiraiya:v1:attendance:time_in",
  TIME_OUT: "hiraiya:v1:attendance:time_out",
  LUNCH_BREAK_OUT: "hiraiya:v1:attendance:lunch_break_out",
  BREAK_1_OUT: "hiraiya:v1:attendance:break_1_out",
  BREAK_2_OUT: "hiraiya:v1:attendance:break_2_out",
  /** Legacy break-out custom ID retained for backward compatibility. */
  BREAK_OUT: "hiraiya:v1:attendance:break_out",
  BREAK_IN: "hiraiya:v1:attendance:break_in",
  SESSION_PAUSE: "hiraiya:v1:attendance:session_pause",
  SESSION_RESUME: "hiraiya:v1:attendance:session_resume",
  MY_PROGRESS: "hiraiya:v1:attendance:my_progress",
  REQUEST_CORRECTION: "hiraiya:v1:attendance:request_correction",
} as const;

export const APPROVAL_BUTTON_PREFIX = {
  APPROVE: "hiraiya:v1:reg_approve:",
  DENY: "hiraiya:v1:reg_deny:",
} as const;

export const CORRECTION_MODAL_IDS = {
  MODAL: "hiraiya:v1:modal:correction_request",
  DATE: "attendance_date",
  TYPE: "request_type",
  SESSION_REF: "target_session_id",
  PROPOSED_TIMES: "proposed_times",
  REASON: "reason",
} as const;

export const ATTENDANCE_PANEL_TITLE = "Tokimori · 時守 — HIRAIYA Intern Attendance";
export const LEGACY_ATTENDANCE_PANEL_TITLE = "HIRAIYA · Intern Attendance Tracker";

/**
 * Application-level mention protection for all Discord.js client, panel,
 * and interaction message payloads. Disables automatic @everyone, @here,
 * user, and role mention parsing and suppresses replied-user pings.
 */
export const SAFE_ALLOWED_MENTIONS = {
  parse: [] as never[],
  repliedUser: false,
} as const;

/**
 * Equivalent snake_case payload for standalone Discord REST API v10 requests.
 */
export const SAFE_REST_ALLOWED_MENTIONS = {
  parse: [] as never[],
  replied_user: false,
} as const;

/**
 * Validates and constructs the trusted My DTR web portal URL.
 * Never embeds session tokens, secrets, or user-controlled redirect targets.
 */
export function buildTrustedMyDtrUrl(appBaseUrl: string): string {
  const parsed = new URL(appBaseUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("APP_BASE_URL must use http or https protocol.");
  }
  const cleanOrigin = `${parsed.protocol}//${parsed.host}`;
  return `${cleanOrigin}/intern/dtr`;
}

/**
 * Pure builder for the Tokimori (時守 · Keeper of Time) #intern-attendance
 * interactive panel containing all eleven documented actions arranged in
 * four Discord-compliant ActionRows:
 * Row 1: Time In, Time Out, My Progress
 * Row 2: LB · 30m, B1 · 15m, B2 · 15m, Break In
 * Row 3: Session Pause, Session Resume
 * Row 4: Request Correction, My DTR (native Link)
 */
export function buildAttendancePanelPayload(appBaseUrl: string) {
  const myDtrUrl = buildTrustedMyDtrUrl(appBaseUrl);

  const embed = new EmbedBuilder()
    .setColor(0x354d5c) // HIRAIYA Deep Slate
    .setTitle(ATTENDANCE_PANEL_TITLE)
    .setDescription(
      "**Tokimori (時守 · Keeper of Time)** — Record your flexible internship shift, manage structured breaks and session pauses, review credited hours, or open your Daily Time Record (DTR).\n\n" +
        "**TESTING ENVIRONMENT**\n" +
        "This panel is for Team Takumi's system integration testing. Attendance recorded here is not an official internship attendance record.\n\n" +
        "**Attendance Policy (Asia/Manila · UTC+8)**\n" +
        "• **8-Hour Flexible Shift:** Countdown (`08:00:00`) begins from your official rounded Time In (15th minute inclusive). Both actual and official timestamps are preserved.\n" +
        "• **Structured Breaks (60m total, zero grace):** **B1 (15m)** unlocks after 1h active work; **B2 (15m)** unlocks after B1 is fully consumed; **LB (30m)** unlocks after 3h active work. Unused break allowance stays available within the same shift.\n" +
        "• **Overflow Rules:** `LB → B1 → B2 → Excess`; `B1 → B2 → Excess` (short breaks never consume Lunch).\n" +
        "• **Session Pause / Resume:** Non-creditable pauses stop work accumulation without consuming breaks. Midnight never resets an active shift (subject to management approval).\n" +
        "• All confirmations, live timer snapshots, and error notices are sent privately.",
    )
    .setFooter({ text: "Tokimori · 時守 (Keeper of Time) · HIRAIYA Team Takumi" });

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.TIME_IN)
      .setLabel("Time In")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.TIME_OUT)
      .setLabel("Time Out")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.MY_PROGRESS)
      .setLabel("My Progress")
      .setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.LUNCH_BREAK_OUT)
      .setLabel("LB · 30m")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.BREAK_1_OUT)
      .setLabel("B1 · 15m")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.BREAK_2_OUT)
      .setLabel("B2 · 15m")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.BREAK_IN)
      .setLabel("Break In")
      .setStyle(ButtonStyle.Success),
  );

  const row3 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.SESSION_PAUSE)
      .setLabel("Session Pause")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.SESSION_RESUME)
      .setLabel("Session Resume")
      .setStyle(ButtonStyle.Primary),
  );

  const row4 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(ATTENDANCE_PANEL_IDS.REQUEST_CORRECTION)
      .setLabel("Request Correction")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setLabel("My DTR")
      .setStyle(ButtonStyle.Link)
      .setURL(myDtrUrl),
  );

  return {
    embeds: [embed],
    components: [row1, row2, row3, row4],
    allowedMentions: {
      parse: [...SAFE_ALLOWED_MENTIONS.parse],
      repliedUser: SAFE_ALLOWED_MENTIONS.repliedUser,
    },
  };
}

/**
 * Privacy-safe approval request card posted exclusively to the restricted
 * `#intern-approval-requests` channel. Excludes legal names, school info,
 * attendance records, and credentials.
 */
export function buildRegistrationApprovalPayload(req: {
  requestId: string;
  discordUserId: string;
  discordUsername: string;
  guildNickname: string;
  matchedRoleIds: readonly string[];
  createdAt: string;
}) {
  const embed = new EmbedBuilder()
    .setColor(0xf47721)
    .setTitle("New Intern Registration Request")
    .setDescription(
      "An eligible HIRAIYA guild member signed into the web portal and is awaiting onboarding review. " +
        "Approving records your review decision; full profile details must still be completed in the Admin portal before activation.",
    )
    .addFields(
      { name: "Request ID", value: `\`${req.requestId}\``, inline: true },
      { name: "Server Nickname", value: req.guildNickname || req.discordUsername, inline: true },
      { name: "Discord User ID", value: `\`${req.discordUserId}\``, inline: true },
      {
        name: "Matched Role ID(s)",
        value:
          req.matchedRoleIds.length > 0
            ? req.matchedRoleIds.map((r) => `\`${r}\``).join(", ")
            : "None",
        inline: false,
      },
    )
    .setFooter({ text: "Tokimori · 時守 · HIRAIYA Onboarding · Authorized Reviewers Only" });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${APPROVAL_BUTTON_PREFIX.APPROVE}${req.requestId}`)
      .setLabel("Approve")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`${APPROVAL_BUTTON_PREFIX.DENY}${req.requestId}`)
      .setLabel("Deny")
      .setStyle(ButtonStyle.Danger),
  );

  return {
    embeds: [embed],
    components: [row],
    allowedMentions: {
      parse: [...SAFE_ALLOWED_MENTIONS.parse],
      repliedUser: SAFE_ALLOWED_MENTIONS.repliedUser,
    },
  };
}

/**
 * Discord modal for submitting an attendance correction request.
 * Interns cannot directly modify attendance; submissions go to their assigned supervisor.
 */
export function buildCorrectionRequestModal(): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(CORRECTION_MODAL_IDS.MODAL)
    .setTitle("Request Attendance Correction");

  const dateInput = new TextInputBuilder()
    .setCustomId(CORRECTION_MODAL_IDS.DATE)
    .setLabel("Attendance Date (YYYY-MM-DD)")
    .setPlaceholder("2027-01-18")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMinLength(10)
    .setMaxLength(10);

  const typeInput = new TextInputBuilder()
    .setCustomId(CORRECTION_MODAL_IDS.TYPE)
    .setLabel("Type (EDIT_TIME / ADD_MISSING / MISSING_OUT)")
    .setPlaceholder("RESOLVE_MISSING_OUT")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMinLength(4)
    .setMaxLength(32);

  const sessionRefInput = new TextInputBuilder()
    .setCustomId(CORRECTION_MODAL_IDS.SESSION_REF)
    .setLabel("Session ID (Optional)")
    .setPlaceholder("SES-... (leave blank if adding a missing session)")
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(64);

  const proposedTimesInput = new TextInputBuilder()
    .setCustomId(CORRECTION_MODAL_IDS.PROPOSED_TIMES)
    .setLabel("Proposed Times (HH:MM - HH:MM, Manila, Opt)")
    .setPlaceholder("08:00 - 17:00")
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(32);

  const reasonInput = new TextInputBuilder()
    .setCustomId(CORRECTION_MODAL_IDS.REASON)
    .setLabel("Reason (Min 10 characters)")
    .setPlaceholder("Explain what happened and what needs supervisor review.")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(10)
    .setMaxLength(500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(dateInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(typeInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(sessionRefInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(proposedTimesInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput),
  );

  return modal;
}

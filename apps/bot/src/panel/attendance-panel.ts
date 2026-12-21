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
  MY_PROGRESS: "hiraiya:v1:attendance:my_progress",
  REQUEST_CORRECTION: "hiraiya:v1:attendance:request_correction",
} as const;

export const CORRECTION_MODAL_IDS = {
  MODAL: "hiraiya:v1:modal:correction_request",
  DATE: "attendance_date",
  TYPE: "request_type",
  SESSION_REF: "target_session_id",
  PROPOSED_TIMES: "proposed_times",
  REASON: "reason",
} as const;

export const ATTENDANCE_PANEL_TITLE = "HIRAIYA · Intern Attendance Tracker";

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
 * Pure builder for the #intern-attendance interactive panel containing all
 * five documented actions: Time In, Time Out, My Progress, Request Correction, My DTR.
 */
export function buildAttendancePanelPayload(appBaseUrl: string) {
  const myDtrUrl = buildTrustedMyDtrUrl(appBaseUrl);

  const embed = new EmbedBuilder()
    .setColor(0x354d5c) // HIRAIYA Deep Slate
    .setTitle(ATTENDANCE_PANEL_TITLE)
    .setDescription(
      "Record your daily internship attendance, review your credited hours, or access your Daily Time Record (DTR).\n\n" +
        "**TESTING ENVIRONMENT**\n" +
        "This panel is for Team Takumi's system integration testing. Attendance recorded here is not an official internship attendance record.\n\n" +
        "**Attendance Rules (Asia/Manila · UTC+8)**\n" +
        "• Multiple attendance sessions per day are supported.\n" +
        "• Current test configuration: maximum **8.00 credited hours** per day with a fixed **1.00-hour** daily break deduction, subject to management approval.\n" +
        "• Attendance confirmations, progress updates, and error responses are sent privately.\n" +
        "• My DTR requires the local web application to be running.",
    )
    .setFooter({ text: "HIRAIYA Internal Operations · Team Takumi" });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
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
    components: [row],
    allowedMentions: { parse: [...SAFE_ALLOWED_MENTIONS.parse], repliedUser: SAFE_ALLOWED_MENTIONS.repliedUser },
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

import { z } from "zod";
import { TRIGGERS, type Allowlist, type Trigger } from "./domain";
import type { EmailBinding, Env, QueueProducer } from "./env";
import type { Notification } from "./domain";
import { normalizeTemplateEscapes, validateTemplate } from "./template";

const REQUIRED_KEYS = [
  "SLACK_SIGNING_SECRET",
  "SLACK_APP_ID",
  "SLACK_TEAM_ID",
  "SLACK_BOT_ID",
  "SLACK_BOT_USER_ID",
  "ENABLED_TRIGGERS",
  "ALLOWED_CHANNEL_IDS",
  "ALLOWED_USER_IDS",
  "ALLOWED_BOT_IDS",
  "EMAIL_FROM",
  "EMAIL_TO",
  "EMAIL_SUBJECT_TEMPLATE",
  "EMAIL_BODY_TEMPLATE",
] as const;

type RequiredKey = (typeof REQUIRED_KEYS)[number];

const CHANNEL_TRIGGERS: readonly Trigger[] = ["app_mention", "public_channel_message", "private_channel_message"];

const emailSchema = z.email();
const MAX_EMAIL_RECIPIENTS = 50;

const SLACK_ID_PATTERNS = {
  appId: /^A[A-Z0-9]+$/,
  teamId: /^T[A-Z0-9]+$/,
  botId: /^B[A-Z0-9]+$/,
  userId: /^[UW][A-Z0-9]+$/,
  channelId: /^[CG][A-Z0-9]+$/,
} as const;

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid configuration: ${issues.join("; ")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export interface Config {
  slackSigningSecret: string;
  slackAppId: string;
  slackTeamId: string;
  slackBotId: string;
  slackBotUserId: string;
  enabledTriggers: ReadonlySet<Trigger>;
  allowedChannelIds: Allowlist;
  allowedUserIds: Allowlist;
  allowedBotIds: Allowlist;
  emailFrom: string;
  emailTo: readonly string[];
  emailSubjectTemplate: string;
  emailBodyTemplate: string;
  queue: QueueProducer<Notification>;
  email: EmailBinding;
}

function readRequiredValues(env: Env, issues: string[]): Record<RequiredKey, string> {
  const values = {} as Record<RequiredKey, string>;

  for (const key of REQUIRED_KEYS) {
    const value = env[key];
    if (typeof value !== "string" || value.trim().length === 0) {
      issues.push(`${key} is required`);
      values[key] = "";
      continue;
    }
    if (value.trim() !== value && key !== "EMAIL_BODY_TEMPLATE") {
      issues.push(`${key} must not have leading or trailing whitespace`);
    }
    values[key] = value;
  }

  return values;
}

function splitCsv(raw: string, key: string, issues: string[]): string[] {
  const parts = raw.split(",");

  if (parts.some((part) => part.length === 0)) {
    issues.push(`${key} contains an empty item`);
  }
  if (parts.some((part) => part.trim() !== part)) {
    issues.push(`${key} contains whitespace around an item`);
  }

  const seen = new Set<string>();
  for (const part of parts) {
    if (seen.has(part)) {
      issues.push(`${key} contains duplicate item: ${part}`);
    }
    seen.add(part);
  }

  return parts;
}

function parseTriggers(raw: string, issues: string[]): ReadonlySet<Trigger> {
  const parts = splitCsv(raw, "ENABLED_TRIGGERS", issues);
  const triggers = new Set<Trigger>();

  for (const part of parts) {
    if (!(TRIGGERS as readonly string[]).includes(part)) {
      issues.push(`ENABLED_TRIGGERS contains unknown trigger: ${part}`);
      continue;
    }
    triggers.add(part as Trigger);
  }

  return triggers;
}

function parseAllowlist(raw: string, key: string, issues: string[]): Allowlist {
  if (raw === "*") {
    return { kind: "all" };
  }
  if (raw === "none") {
    return { kind: "none" };
  }

  const parts = splitCsv(raw, key, issues);
  if (parts.includes("*") || parts.includes("none")) {
    issues.push(`${key} must not mix '*' or 'none' with IDs`);
  }

  return { kind: "ids", ids: new Set(parts) };
}

function parseEmailList(raw: string, key: string, issues: string[]): string[] {
  const parts = splitCsv(raw, key, issues);
  const emails: string[] = [];

  for (const part of parts) {
    const result = emailSchema.safeParse(part);
    if (!result.success) {
      issues.push(`${key} contains invalid email address: ${part}`);
      continue;
    }
    emails.push(result.data);
  }

  return emails;
}

function validateSlackId(value: string, pattern: RegExp, key: string, issues: string[]): void {
  if (value.length === 0 || value.trim() !== value) {
    return;
  }
  if (!pattern.test(value)) {
    issues.push(`${key} must be a valid Slack ID`);
  }
}

function validateAllowlistIds(allowlist: Allowlist, pattern: RegExp, key: string, issues: string[]): void {
  if (allowlist.kind !== "ids") {
    return;
  }

  for (const id of allowlist.ids) {
    if (id === "*" || id === "none" || id.trim() !== id || id.length === 0) {
      continue;
    }
    if (!pattern.test(id)) {
      issues.push(`${key} contains an invalid Slack ID`);
    }
  }
}

function hasChannelTrigger(triggers: ReadonlySet<Trigger>): boolean {
  return CHANNEL_TRIGGERS.some((trigger) => triggers.has(trigger));
}

export function parseConfig(env: Env): Config {
  const issues: string[] = [];
  const raw = readRequiredValues(env, issues);
  const queue = env.NOTIFICATION_QUEUE;
  const email = env.EMAIL;

  if (queue === undefined) {
    issues.push("NOTIFICATION_QUEUE binding is required");
  }
  if (email === undefined) {
    issues.push("EMAIL binding is required");
  }

  const enabledTriggers = parseTriggers(raw.ENABLED_TRIGGERS, issues);
  const allowedChannelIds = parseAllowlist(raw.ALLOWED_CHANNEL_IDS, "ALLOWED_CHANNEL_IDS", issues);
  const allowedUserIds = parseAllowlist(raw.ALLOWED_USER_IDS, "ALLOWED_USER_IDS", issues);
  const allowedBotIds = parseAllowlist(raw.ALLOWED_BOT_IDS, "ALLOWED_BOT_IDS", issues);
  const emailFromResult = emailSchema.safeParse(raw.EMAIL_FROM);
  const emailTo = parseEmailList(raw.EMAIL_TO, "EMAIL_TO", issues);
  const emailSubjectTemplate = normalizeTemplateEscapes(raw.EMAIL_SUBJECT_TEMPLATE);
  const emailBodyTemplate = normalizeTemplateEscapes(raw.EMAIL_BODY_TEMPLATE);
  let emailFrom = "";

  if (/\r|\n/.test(emailSubjectTemplate)) {
    issues.push("EMAIL_SUBJECT_TEMPLATE must not contain newlines");
  }
  if (raw.EMAIL_BODY_TEMPLATE.trim().length > 0 && emailBodyTemplate.trim().length === 0) {
    issues.push("EMAIL_BODY_TEMPLATE is required");
  }
  issues.push(...validateTemplate(emailSubjectTemplate, "EMAIL_SUBJECT_TEMPLATE"));
  issues.push(...validateTemplate(emailBodyTemplate, "EMAIL_BODY_TEMPLATE"));

  validateSlackId(raw.SLACK_APP_ID, SLACK_ID_PATTERNS.appId, "SLACK_APP_ID", issues);
  validateSlackId(raw.SLACK_TEAM_ID, SLACK_ID_PATTERNS.teamId, "SLACK_TEAM_ID", issues);
  validateSlackId(raw.SLACK_BOT_ID, SLACK_ID_PATTERNS.botId, "SLACK_BOT_ID", issues);
  validateSlackId(raw.SLACK_BOT_USER_ID, SLACK_ID_PATTERNS.userId, "SLACK_BOT_USER_ID", issues);
  validateAllowlistIds(allowedChannelIds, SLACK_ID_PATTERNS.channelId, "ALLOWED_CHANNEL_IDS", issues);
  validateAllowlistIds(allowedUserIds, SLACK_ID_PATTERNS.userId, "ALLOWED_USER_IDS", issues);
  validateAllowlistIds(allowedBotIds, SLACK_ID_PATTERNS.botId, "ALLOWED_BOT_IDS", issues);

  if (emailTo.length > MAX_EMAIL_RECIPIENTS) {
    issues.push(`EMAIL_TO must contain at most ${MAX_EMAIL_RECIPIENTS} addresses`);
  }

  if (emailFromResult.success) {
    emailFrom = emailFromResult.data;
  } else {
    issues.push("EMAIL_FROM must be a valid email address");
  }

  if (hasChannelTrigger(enabledTriggers) && allowedChannelIds.kind === "none") {
    issues.push("ALLOWED_CHANNEL_IDS must allow channels when a channel trigger is enabled");
  }
  if (!hasChannelTrigger(enabledTriggers) && allowedChannelIds.kind !== "none") {
    issues.push("ALLOWED_CHANNEL_IDS must be 'none' when no channel trigger is enabled");
  }
  if (allowedUserIds.kind === "none" && allowedBotIds.kind === "none") {
    issues.push("ALLOWED_USER_IDS and ALLOWED_BOT_IDS must not both be 'none'");
  }
  if (allowedBotIds.kind === "ids" && allowedBotIds.ids.has(raw.SLACK_BOT_ID)) {
    issues.push("ALLOWED_BOT_IDS must not contain the bot itself");
  }
  if (allowedUserIds.kind === "ids" && allowedUserIds.ids.has(raw.SLACK_BOT_USER_ID)) {
    issues.push("ALLOWED_USER_IDS must not contain the bot itself");
  }

  if (issues.length > 0 || queue === undefined || email === undefined) {
    throw new ConfigError(issues);
  }

  return {
    slackSigningSecret: raw.SLACK_SIGNING_SECRET,
    slackAppId: raw.SLACK_APP_ID,
    slackTeamId: raw.SLACK_TEAM_ID,
    slackBotId: raw.SLACK_BOT_ID,
    slackBotUserId: raw.SLACK_BOT_USER_ID,
    enabledTriggers,
    allowedChannelIds,
    allowedUserIds,
    allowedBotIds,
    emailFrom,
    emailTo,
    emailSubjectTemplate,
    emailBodyTemplate,
    queue,
    email,
  };
}

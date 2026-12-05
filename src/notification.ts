import type { Config } from "./config";
import type { Allowlist, Notification, SlackEvent, Trigger } from "./domain";

export const MAX_TEXT_CHARS = 16_000;

export type IgnoreReason =
  | "self_message"
  | "unsupported_event"
  | "trigger_disabled"
  | "system_message"
  | "sender_not_allowed"
  | "channel_not_allowed"
  | "handled_by_app_mention";

export type Evaluation =
  | { kind: "notify"; notification: Notification }
  | { kind: "ignore"; reason: IgnoreReason }
  | { kind: "invalid"; reason: "missing_channel" | "missing_ts" };

export interface EventEnvelope {
  eventId: string;
  teamId: string;
  eventTime: number;
}

type SenderType = "user" | "bot";

export function classifyTrigger(event: SlackEvent): Trigger | null {
  if (event.type === "app_mention") {
    return "app_mention";
  }
  if (event.type !== "message") {
    return null;
  }

  if (event.channel_type === "im") {
    return "dm";
  }
  if (event.channel_type === "channel") {
    return "public_channel_message";
  }
  if (event.channel_type === "group") {
    return "private_channel_message";
  }
  return null;
}

function isSelfMessage(event: SlackEvent, config: Config): boolean {
  return event.bot_id === config.slackBotId || event.user === config.slackBotUserId;
}

function getSenderType(event: SlackEvent): SenderType | null {
  if (event.bot_id !== undefined || event.bot_profile !== undefined) {
    return "bot";
  }
  if (event.user !== undefined) {
    return "user";
  }
  return null;
}

function isAllowedSubtype(event: SlackEvent, senderType: SenderType): boolean {
  const subtype = event.subtype;
  if (subtype === undefined) {
    return true;
  }
  if (senderType === "bot" && subtype === "bot_message") {
    return true;
  }
  return subtype === "file_share" || subtype === "me_message" || subtype === "thread_broadcast";
}

function allowsId(allowlist: Allowlist, id: string): boolean {
  if (allowlist.kind === "all") {
    return true;
  }
  if (allowlist.kind === "none") {
    return false;
  }
  return allowlist.ids.has(id);
}

function allowsBot(allowlist: Allowlist, botId: string | null): boolean {
  if (botId === null) {
    return false;
  }
  if (allowlist.kind === "all") {
    return true;
  }
  if (allowlist.kind === "none") {
    return false;
  }
  return allowlist.ids.has(botId);
}

function truncateText(text: string): { text: string; truncated: boolean } {
  const characters = Array.from(text);
  if (characters.length <= MAX_TEXT_CHARS) {
    return { text, truncated: false };
  }
  return {
    text: characters.slice(0, MAX_TEXT_CHARS).join(""),
    truncated: true,
  };
}

export function evaluateEvent(event: SlackEvent, envelope: EventEnvelope, config: Config): Evaluation {
  if (isSelfMessage(event, config)) {
    return { kind: "ignore", reason: "self_message" };
  }

  const trigger = classifyTrigger(event);
  if (trigger === null) {
    return { kind: "ignore", reason: "unsupported_event" };
  }
  if (!config.enabledTriggers.has(trigger)) {
    return { kind: "ignore", reason: "trigger_disabled" };
  }

  const senderType = getSenderType(event);
  if (senderType === null || !isAllowedSubtype(event, senderType)) {
    return { kind: "ignore", reason: "system_message" };
  }

  if (senderType === "user") {
    if (event.user === undefined || !allowsId(config.allowedUserIds, event.user)) {
      return { kind: "ignore", reason: "sender_not_allowed" };
    }
  } else if (!allowsBot(config.allowedBotIds, event.bot_id ?? null)) {
    return { kind: "ignore", reason: "sender_not_allowed" };
  }

  if (event.channel === undefined) {
    return { kind: "invalid", reason: "missing_channel" };
  }
  if (trigger !== "dm" && !allowsId(config.allowedChannelIds, event.channel)) {
    return { kind: "ignore", reason: "channel_not_allowed" };
  }
  if (event.ts === undefined) {
    return { kind: "invalid", reason: "missing_ts" };
  }

  const text = event.text ?? "";
  if (
    (trigger === "public_channel_message" || trigger === "private_channel_message") &&
    config.enabledTriggers.has("app_mention") &&
    text.includes(`<@${config.slackBotUserId}>`)
  ) {
    return { kind: "ignore", reason: "handled_by_app_mention" };
  }

  const truncatedText = truncateText(text);

  return {
    kind: "notify",
    notification: {
      version: 1,
      eventId: envelope.eventId,
      messageKey: `${envelope.teamId}:${event.channel}:${event.ts}`,
      trigger,
      senderType,
      teamId: envelope.teamId,
      channelId: event.channel,
      userId: event.user ?? null,
      botId: event.bot_id ?? null,
      text: truncatedText.text,
      truncated: truncatedText.truncated,
      ts: event.ts,
      threadTs: event.thread_ts ?? null,
      eventTime: envelope.eventTime,
    },
  };
}

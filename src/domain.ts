import { z } from "zod";

export const TRIGGERS = ["app_mention", "dm", "public_channel_message", "private_channel_message"] as const;

export const triggerSchema = z.enum(TRIGGERS);

export type Trigger = z.infer<typeof triggerSchema>;

export type Allowlist = { kind: "all" } | { kind: "none" } | { kind: "ids"; ids: ReadonlySet<string> };

export const notificationSchema = z
  .object({
    version: z.literal(1),
    eventId: z.string().min(1),
    messageKey: z.string().min(1),
    trigger: triggerSchema,
    senderType: z.enum(["user", "bot"]),
    teamId: z.string().min(1),
    channelId: z.string().min(1),
    userId: z.string().min(1).nullable(),
    botId: z.string().min(1).nullable(),
    text: z.string(),
    truncated: z.boolean(),
    ts: z.string().min(1),
    threadTs: z.string().min(1).nullable(),
    eventTime: z.number().int().nonnegative(),
  })
  .strict();

export type Notification = z.infer<typeof notificationSchema>;

export const slackEventSchema = z
  .object({
    type: z.string(),
    subtype: z.string().optional(),
    user: z.string().optional(),
    bot_id: z.string().optional(),
    bot_profile: z.unknown().optional(),
    text: z.string().optional(),
    channel: z.string().optional(),
    channel_type: z.string().optional(),
    ts: z.string().optional(),
    thread_ts: z.string().optional(),
  })
  .passthrough();

export type SlackEvent = z.infer<typeof slackEventSchema>;

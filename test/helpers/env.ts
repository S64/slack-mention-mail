import type { Env } from "../../src/env";

export function createEnv(overrides: Partial<Env> = {}): Env {
  return {
    SLACK_SIGNING_SECRET: "test-signing-secret",
    SLACK_APP_ID: "A00000001",
    SLACK_TEAM_ID: "T00000001",
    SLACK_BOT_ID: "B00000001",
    SLACK_BOT_USER_ID: "U00000001",
    ENABLED_TRIGGERS: "app_mention,dm,public_channel_message,private_channel_message",
    ALLOWED_CHANNEL_IDS: "*",
    ALLOWED_USER_IDS: "*",
    ALLOWED_BOT_IDS: "*",
    EMAIL_FROM: "slack@example.test",
    EMAIL_TO: "recipient@example.test",
    EMAIL_SUBJECT_TEMPLATE: "[Slack] {{trigger}} {{channelId}}",
    EMAIL_BODY_TEMPLATE:
      "Trigger: {{trigger}}\nSender type: {{senderType}}\nTeam: {{teamId}}\nChannel: {{channelId}}\nTimestamp: {{ts}}\n{{#userId}}User: {{userId}}\n{{/userId}}{{#botId}}Bot: {{botId}}\n{{/botId}}{{#threadTs}}Thread: {{threadTs}}\n{{/threadTs}}Event ID: {{eventId}}\nMessage key: {{messageKey}}\n\n{{text}}{{#truncated}}\n\n[truncated to 16000 characters]{{/truncated}}",
    NOTIFICATION_QUEUE: {
      send: async () => ({}),
    },
    EMAIL: {
      send: async () => ({ messageId: "test-message-id" }),
    },
    ...overrides,
  };
}

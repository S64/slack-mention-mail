import type { Notification } from "./domain";

type RuntimeConfig = {
  SLACK_SIGNING_SECRET?: string;
  SLACK_APP_ID?: string;
  SLACK_TEAM_ID?: string;
  SLACK_BOT_ID?: string;
  SLACK_BOT_USER_ID?: string;
  ENABLED_TRIGGERS?: string;
  ALLOWED_CHANNEL_IDS?: string;
  ALLOWED_USER_IDS?: string;
  ALLOWED_BOT_IDS?: string;
  EMAIL_FROM?: string;
  EMAIL_TO?: string;
  EMAIL_SUBJECT_TEMPLATE?: string;
  EMAIL_BODY_TEMPLATE?: string;
  NOTIFICATION_QUEUE?: QueueProducer<Notification>;
  EMAIL?: EmailBinding;
  // Provisioning-only binding; the Worker does not send to the DLQ directly.
  DEAD_LETTER_QUEUE?: QueueProducer<unknown>;
};

export type Env = Omit<Cloudflare.Env, keyof RuntimeConfig> & RuntimeConfig;

export type EmailMessage = EmailMessageBuilder & {
  to: string[];
};

export type EmailSendResult = {
  messageId: string;
};

export interface EmailBinding {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export type QueueProducer<T> = {
  send(message: T, options?: QueueSendOptions): Promise<unknown>;
};

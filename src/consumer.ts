import type { Config } from "./config";
import { notificationSchema } from "./domain";
import { errorCode, errorMessage } from "./errors";
import { log } from "./log";
import { sendEmail } from "./mail";

const MAX_RETRY_DELAY_SECONDS = 300;

export function retryDelaySeconds(attempts: number): number {
  return Math.min(30 * Math.max(attempts, 1), MAX_RETRY_DELAY_SECONDS);
}

export async function consumeBatch(batch: MessageBatch<unknown>, config: Config): Promise<void> {
  for (const message of batch.messages) {
    const parsed = notificationSchema.safeParse(message.body);

    if (!parsed.success) {
      log("error", "queue_message_invalid", {
        messageId: message.id,
        issues: parsed.error.issues.map((issue) => issue.path.join(".") || "(root)"),
      });
      message.retry({ delaySeconds: retryDelaySeconds(message.attempts) });
      continue;
    }

    let result: Awaited<ReturnType<typeof sendEmail>>;
    try {
      result = await sendEmail(config, parsed.data);
    } catch (error) {
      log("error", "email_send_failed", {
        eventId: parsed.data.eventId,
        attempt: message.attempts,
        code: errorCode(error),
        error: errorMessage(error),
      });
      message.retry({ delaySeconds: retryDelaySeconds(message.attempts) });
      continue;
    }

    log("info", "email_sent", {
      eventId: parsed.data.eventId,
      messageId: result.messageId,
    });
    message.ack();
  }
}

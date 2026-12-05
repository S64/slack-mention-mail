import { describe, expect, it, vi } from "vitest";
import { ConfigError } from "../../src/config";
import type { Notification } from "../../src/domain";
import type { EmailMessage } from "../../src/env";
import worker from "../../src/index";
import { createEnv } from "../helpers/env";
import { appMentionEvent, notification, slackEventEnvelope } from "../fixtures/slack";
import { signSlackRequest } from "../helpers/slack-signature";

function queueBatch(body: Notification) {
  const message = {
    id: "queue-message-id",
    timestamp: new Date(0),
    body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  };
  const batch = {
    queue: "test-queue",
    messages: [message],
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } as unknown as MessageBatch<Notification>;

  return { batch, message };
}

describe("Worker entrypoint", () => {
  it("必須設定が欠けていれば 500 を返す", async () => {
    const env = createEnv({ SLACK_APP_ID: "" });
    const request = new Request("https://worker.test/slack/events", { method: "POST", body: "{}" });

    const response = await worker.fetch(request as Parameters<typeof worker.fetch>[0], env);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "configuration_error" });
  });

  it("fetch export で有効な署名のリクエストを処理できる", async () => {
    const sent: Notification[] = [];
    const env = createEnv({
      NOTIFICATION_QUEUE: {
        send: async (body) => {
          sent.push(body);
        },
      },
    });
    const rawBody = JSON.stringify(slackEventEnvelope(appMentionEvent()));
    const headers = await signSlackRequest(rawBody, "test-signing-secret");
    const request = new Request("https://worker.test/slack/events", { method: "POST", headers, body: rawBody });

    const response = await worker.fetch(request as Parameters<typeof worker.fetch>[0], env);

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("queue export でメールを送信して ack する", async () => {
    const emails: EmailMessage[] = [];
    const env = createEnv({
      EMAIL: {
        send: async (message) => {
          emails.push(message);
          return { messageId: "email-id" };
        },
      },
    });
    const { batch, message } = queueBatch(notification());

    await worker.queue(batch, env);

    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      from: "slack@example.test",
      to: ["recipient@example.test"],
      subject: "[Slack] app_mention C00000001",
    });
    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
  });

  it("設定が不正なら Queue batch を ack/retry せず ConfigError を投げる", async () => {
    const env = createEnv({ SLACK_APP_ID: "" });
    const { batch, message } = queueBatch(notification());

    await expect(worker.queue(batch, env)).rejects.toThrow(ConfigError);
    expect(message.ack).not.toHaveBeenCalled();
    expect(message.retry).not.toHaveBeenCalled();
  });
});

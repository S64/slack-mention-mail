import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "../../src/config";
import { consumeBatch, retryDelaySeconds } from "../../src/consumer";
import { createEnv } from "../helpers/env";
import { notification } from "../fixtures/slack";

function createBatch(body: unknown, attempts = 1) {
  const message = {
    id: "message-id",
    timestamp: new Date(0),
    body,
    attempts,
    ack: vi.fn(),
    retry: vi.fn(),
  };
  const batch = {
    queue: "test-queue",
    messages: [message],
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } as unknown as MessageBatch<unknown>;

  return { batch, message };
}

describe("retryDelaySeconds", () => {
  it("retry の遅延を試行回数に応じて増やし、上限で止める", () => {
    expect(retryDelaySeconds(0)).toBe(30);
    expect(retryDelaySeconds(1)).toBe(30);
    expect(retryDelaySeconds(2)).toBe(60);
    expect(retryDelaySeconds(100)).toBe(300);
  });
});

describe("consumeBatch", () => {
  it("有効な Queue メッセージをメール送信して ack する", async () => {
    const send = vi.fn(async () => ({ messageId: "email-id" }));
    const config = parseConfig(createEnv({ EMAIL: { send } }));
    const { batch, message } = createBatch(notification());

    await consumeBatch(batch, config);

    expect(send).toHaveBeenCalledWith({
      from: "slack@example.test",
      to: ["recipient@example.test"],
      subject: "[Slack] app_mention C00000001",
      text: expect.stringContaining("hello"),
    });
    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
  });

  it("メール送信に失敗したら ack せず retry する", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("rate limited"), { code: "E_RATE_LIMIT_EXCEEDED" });
    });
    const config = parseConfig(createEnv({ EMAIL: { send } }));
    const { batch, message } = createBatch(notification(), 2);

    await consumeBatch(batch, config);

    expect(message.ack).not.toHaveBeenCalled();
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 60 });
  });

  it("不正な Queue メッセージを ack せず retry する", async () => {
    const send = vi.fn(async () => ({ messageId: "email-id" }));
    const config = parseConfig(createEnv({ EMAIL: { send } }));
    const { batch, message } = createBatch({ ...notification(), unexpected: true });

    await consumeBatch(batch, config);

    expect(send).not.toHaveBeenCalled();
    expect(message.ack).not.toHaveBeenCalled();
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
  });
});

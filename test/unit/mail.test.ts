import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "../../src/config";
import { renderEmail, sendEmail } from "../../src/mail";
import { MAX_TEXT_CHARS } from "../../src/notification";
import { createEnv } from "../helpers/env";
import { notification } from "../fixtures/slack";

describe("renderEmail", () => {
  it("人間の通知を text/plain のメール本文に整形する", () => {
    const config = parseConfig(createEnv());
    const rendered = renderEmail(notification(), config);

    expect(rendered.subject).toBe("[Slack] app_mention C00000001");
    expect(rendered.text).toContain("Trigger: app_mention");
    expect(rendered.text).toContain("Sender type: user");
    expect(rendered.text).toContain("User: U00000002");
    expect(rendered.text).toContain("Event ID: Ev_TEST");
    expect(rendered.text).toContain("Message key: T00000001:C00000001:1700000000.000001");
    expect(rendered.text).toContain("hello");
  });

  it("Bot・thread・切り詰め情報を null 表記なしで整形する", () => {
    const config = parseConfig(createEnv());
    const rendered = renderEmail(
      notification({
        senderType: "bot",
        userId: null,
        botId: "B00000002",
        threadTs: "1700000000.000000",
        text: "truncated text",
        truncated: true,
      }),
      config,
    );

    expect(rendered.text).toContain("Sender type: bot");
    expect(rendered.text).toContain("Bot: B00000002");
    expect(rendered.text).toContain("Thread: 1700000000.000000");
    expect(rendered.text).toContain(`[truncated to ${MAX_TEXT_CHARS} characters]`);
    expect(rendered.text).not.toContain("User: null");
  });

  it("カスタムテンプレートで件名と本文を生成する", () => {
    const config = parseConfig(
      createEnv({
        EMAIL_SUBJECT_TEMPLATE: "[{{trigger}}] {{channelId}}",
        EMAIL_BODY_TEMPLATE: "{{#userId}}{{userId}}: {{/userId}}{{text}}",
      }),
    );

    const rendered = renderEmail(notification({ userId: "U00000002", text: "hello" }), config);

    expect(rendered.subject).toBe("[app_mention] C00000001");
    expect(rendered.text).toBe("U00000002: hello");
  });

  it("件名に含まれる改行を空白へ置換する", () => {
    const config = parseConfig(createEnv({ EMAIL_SUBJECT_TEMPLATE: "{{text}}" }));

    const rendered = renderEmail(notification({ text: "hello\r\nworld\rnext\nline" }), config);

    expect(rendered.subject).toBe("hello world next line");
  });
});

describe("sendEmail", () => {
  it("設定した送信元・送信先で text メールを送信する", async () => {
    const send = vi.fn(async () => ({ messageId: "message-id" }));
    const config = parseConfig(
      createEnv({
        EMAIL_FROM: "slack@example.test",
        EMAIL_TO: "one@example.test,two@example.test",
        EMAIL: { send },
      }),
    );

    const result = await sendEmail(config, notification({ text: "hello" }));

    expect(result).toEqual({ messageId: "message-id" });
    expect(send).toHaveBeenCalledWith({
      from: "slack@example.test",
      to: ["one@example.test", "two@example.test"],
      subject: "[Slack] app_mention C00000001",
      text: expect.stringContaining("hello"),
    });
  });
});

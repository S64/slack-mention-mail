import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../../src/config";
import { createEnv } from "../helpers/env";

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

describe("parseConfig", () => {
  it("必須設定と binding がすべて有効なら Config を生成できる", () => {
    const config = parseConfig(createEnv());

    expect(config.slackAppId).toBe("A00000001");
    expect(config.slackTeamId).toBe("T00000001");
    expect(config.slackBotId).toBe("B00000001");
    expect(config.slackBotUserId).toBe("U00000001");
    expect([...config.enabledTriggers].sort()).toEqual(
      ["app_mention", "dm", "private_channel_message", "public_channel_message"].sort(),
    );
    expect(config.allowedChannelIds).toEqual({ kind: "all" });
    expect(config.allowedUserIds).toEqual({ kind: "all" });
    expect(config.allowedBotIds).toEqual({ kind: "all" });
    expect(config.emailFrom).toBe("slack@example.test");
    expect(config.emailTo).toEqual(["recipient@example.test"]);
    expect(config.emailSubjectTemplate).toBe("[Slack] {{trigger}} {{channelId}}");
    expect(config.emailBodyTemplate).toContain("{{text}}");
  });

  it.each(REQUIRED_KEYS)("必須設定 %s が未定義なら ConfigError を投げる", (key) => {
    const env = createEnv();
    delete env[key];

    expect(() => parseConfig(env)).toThrow(ConfigError);
  });

  it.each(REQUIRED_KEYS)("必須設定 %s が空文字なら ConfigError を投げる", (key) => {
    const env = createEnv({ [key]: "" });

    expect(() => parseConfig(env)).toThrow(ConfigError);
  });

  it("必須設定の前後にある空白を拒否する", () => {
    expect(() => parseConfig(createEnv({ SLACK_APP_ID: " A00000001" }))).toThrow(/whitespace/);
    expect(() => parseConfig(createEnv({ SLACK_BOT_ID: "B00000001 " }))).toThrow(/whitespace/);
  });

  it("Queue または Email の binding が欠けていれば ConfigError を投げる", () => {
    const env = createEnv();
    delete env.NOTIFICATION_QUEUE;
    delete env.EMAIL;

    expect(() => parseConfig(env)).toThrow(/NOTIFICATION_QUEUE binding is required/);
    expect(() => parseConfig(env)).toThrow(/EMAIL binding is required/);
  });

  it("未知の trigger と重複した trigger を拒否する", () => {
    expect(() => parseConfig(createEnv({ ENABLED_TRIGGERS: "app_mention,unknown" }))).toThrow(
      /unknown trigger: unknown/,
    );
    expect(() => parseConfig(createEnv({ ENABLED_TRIGGERS: "dm,dm" }))).toThrow(/duplicate item: dm/);
  });

  it("trigger リストの空要素を拒否する", () => {
    expect(() => parseConfig(createEnv({ ENABLED_TRIGGERS: "app_mention," }))).toThrow(/empty item/);
  });

  it("allowlist ID の前後にある空白を拒否する", () => {
    expect(() => parseConfig(createEnv({ ALLOWED_USER_IDS: "U00000011, U00000012" }))).toThrow(/whitespace/);
  });

  it("明示的な allowlist を解析できる", () => {
    const config = parseConfig(
      createEnv({
        ENABLED_TRIGGERS: "dm",
        ALLOWED_CHANNEL_IDS: "none",
        ALLOWED_USER_IDS: "U00000011,U00000012",
        ALLOWED_BOT_IDS: "none",
      }),
    );

    expect(config.allowedChannelIds).toEqual({ kind: "none" });
    expect(config.allowedUserIds).toEqual({ kind: "ids", ids: new Set(["U00000011", "U00000012"]) });
    expect(config.allowedBotIds).toEqual({ kind: "none" });
  });

  it("allowlist で wildcard や none と ID の混在を拒否する", () => {
    expect(() => parseConfig(createEnv({ ALLOWED_USER_IDS: "*,U00000011" }))).toThrow(/must not mix/);
    expect(() => parseConfig(createEnv({ ALLOWED_BOT_IDS: "none,B_ONE" }))).toThrow(/must not mix/);
  });

  it("allowlist の重複 ID を拒否する", () => {
    expect(() => parseConfig(createEnv({ ALLOWED_USER_IDS: "U00000011,U00000011" }))).toThrow(/duplicate item/);
  });

  it("channel 系 trigger 有効時の ALLOWED_CHANNEL_IDS=none を拒否する", () => {
    expect(() => parseConfig(createEnv({ ENABLED_TRIGGERS: "app_mention", ALLOWED_CHANNEL_IDS: "none" }))).toThrow(
      /must allow channels/,
    );
  });

  it("DM のみを有効にする場合は ALLOWED_CHANNEL_IDS=none を必須にする", () => {
    expect(() => parseConfig(createEnv({ ENABLED_TRIGGERS: "dm", ALLOWED_CHANNEL_IDS: "*" }))).toThrow(
      /must be 'none'/,
    );
  });

  it("Slack ID として不正な必須設定を拒否する", () => {
    expect(() => parseConfig(createEnv({ SLACK_APP_ID: "not-an-id" }))).toThrow(/SLACK_APP_ID/);
    expect(() => parseConfig(createEnv({ SLACK_TEAM_ID: "not-an-id" }))).toThrow(/SLACK_TEAM_ID/);
    expect(() => parseConfig(createEnv({ SLACK_BOT_ID: "not-an-id" }))).toThrow(/SLACK_BOT_ID/);
    expect(() => parseConfig(createEnv({ SLACK_BOT_USER_ID: "not-an-id" }))).toThrow(/SLACK_BOT_USER_ID/);
  });

  it("W で始まる bot user ID を受理する", () => {
    const config = parseConfig(createEnv({ SLACK_BOT_USER_ID: "W00000001" }));

    expect(config.slackBotUserId).toBe("W00000001");
  });

  it("allowlist 内の不正な Slack ID を拒否する", () => {
    expect(() => parseConfig(createEnv({ ALLOWED_CHANNEL_IDS: "D00000001" }))).toThrow(/ALLOWED_CHANNEL_IDS/);
    expect(() => parseConfig(createEnv({ ALLOWED_USER_IDS: "B00000001" }))).toThrow(/ALLOWED_USER_IDS/);
    expect(() => parseConfig(createEnv({ ALLOWED_BOT_IDS: "U00000001" }))).toThrow(/ALLOWED_BOT_IDS/);
  });

  it("人間の送信者と Bot の送信者を両方 none にする設定を拒否する", () => {
    expect(() => parseConfig(createEnv({ ALLOWED_USER_IDS: "none", ALLOWED_BOT_IDS: "none" }))).toThrow(
      /must not both be 'none'/,
    );
  });

  it("個別の allowlist に自分自身の ID を含める設定を拒否する", () => {
    expect(() => parseConfig(createEnv({ ALLOWED_BOT_IDS: "B00000001" }))).toThrow(/must not contain the bot itself/);
    expect(() => parseConfig(createEnv({ ALLOWED_USER_IDS: "U00000001" }))).toThrow(/must not contain the bot itself/);
  });

  it("不正な送信元・送信先メールアドレスを拒否する", () => {
    expect(() => parseConfig(createEnv({ EMAIL_FROM: "not-an-email" }))).toThrow(/EMAIL_FROM/);
    expect(() => parseConfig(createEnv({ EMAIL_TO: "recipient@example.test,not-an-email" }))).toThrow(/EMAIL_TO/);
  });

  it("送信先が50件なら受理する", () => {
    const recipients = Array.from({ length: 50 }, (_, index) => `user${index}@example.test`).join(",");

    const config = parseConfig(createEnv({ EMAIL_TO: recipients }));

    expect(config.emailTo).toHaveLength(50);
  });

  it("送信先が51件以上なら ConfigError を投げる", () => {
    const recipients = Array.from({ length: 51 }, (_, index) => `user${index}@example.test`).join(",");

    expect(() => parseConfig(createEnv({ EMAIL_TO: recipients }))).toThrow(/at most 50/);
  });

  it("不正な Mustache テンプレートを拒否する", () => {
    expect(() => parseConfig(createEnv({ EMAIL_BODY_TEMPLATE: "{{#userId}}" }))).toThrow(/Mustache/);
  });

  it("未知のプレースホルダーを拒否する", () => {
    expect(() => parseConfig(createEnv({ EMAIL_BODY_TEMPLATE: "{{unknown}}" }))).toThrow(/unknown placeholder/);
  });

  it("件名テンプレートの改行を拒否する", () => {
    expect(() => parseConfig(createEnv({ EMAIL_SUBJECT_TEMPLATE: "line1\nline2" }))).toThrow(
      /must not contain newlines/,
    );
    expect(() => parseConfig(createEnv({ EMAIL_SUBJECT_TEMPLATE: "line1\\nline2" }))).toThrow(
      /must not contain newlines/,
    );
  });

  it("件名テンプレートの前後空白を拒否する", () => {
    expect(() => parseConfig(createEnv({ EMAIL_SUBJECT_TEMPLATE: " [Slack]" }))).toThrow(/whitespace/);
  });

  it("本文テンプレートの前後改行を許可する", () => {
    const config = parseConfig(createEnv({ EMAIL_BODY_TEMPLATE: "\n{{text}}\n" }));

    expect(config.emailBodyTemplate).toBe("\n{{text}}\n");
  });

  it("改行エスケープだけの本文テンプレートを拒否する", () => {
    expect(() => parseConfig(createEnv({ EMAIL_BODY_TEMPLATE: "\\n\\r\\n" }))).toThrow(
      /EMAIL_BODY_TEMPLATE is required/,
    );
  });

  it("本文テンプレートのリテラル \\n を改行に正規化する", () => {
    const config = parseConfig(createEnv({ EMAIL_BODY_TEMPLATE: "line1\\nline2" }));

    expect(config.emailBodyTemplate).toBe("line1\nline2");
  });
});

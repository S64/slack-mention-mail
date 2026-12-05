import { describe, expect, it } from "vitest";
import type { Config } from "../../src/config";
import { parseConfig } from "../../src/config";
import type { SlackEvent } from "../../src/domain";
import { classifyTrigger, evaluateEvent, MAX_TEXT_CHARS } from "../../src/notification";
import { createEnv } from "../helpers/env";

const envelope = {
  eventId: "Ev_TEST",
  teamId: "T00000001",
  eventTime: 1_700_000_000,
};

function configWith(overrides: Parameters<typeof createEnv>[0] = {}): Config {
  return parseConfig(createEnv(overrides));
}

function messageEvent(overrides: Partial<SlackEvent> = {}): SlackEvent {
  return {
    type: "message",
    channel: "C00000001",
    channel_type: "channel",
    user: "U00000002",
    text: "hello",
    ts: "1700000000.000001",
    ...overrides,
  };
}

function appMentionEvent(overrides: Partial<SlackEvent> = {}): SlackEvent {
  return {
    type: "app_mention",
    channel: "C00000001",
    user: "U00000002",
    text: "<@U00000001> hello",
    ts: "1700000000.000002",
    ...overrides,
  };
}

describe("classifyTrigger", () => {
  it("app_mention・DM・public channel・private channel を分類できる", () => {
    expect(classifyTrigger(appMentionEvent())).toBe("app_mention");
    expect(classifyTrigger(messageEvent({ channel_type: "im" }))).toBe("dm");
    expect(classifyTrigger(messageEvent({ channel_type: "channel" }))).toBe("public_channel_message");
    expect(classifyTrigger(messageEvent({ channel_type: "group" }))).toBe("private_channel_message");
  });

  it("未対応のイベントと channel type を分類しない", () => {
    expect(classifyTrigger({ type: "reaction_added" })).toBeNull();
    expect(classifyTrigger(messageEvent({ channel_type: "mpim" }))).toBeNull();
  });
});

describe("evaluateEvent", () => {
  it("allowlist で許可された人間の app_mention を通知対象にする", () => {
    const result = evaluateEvent(appMentionEvent(), envelope, configWith());

    expect(result).toMatchObject({
      kind: "notify",
      notification: {
        eventId: "Ev_TEST",
        messageKey: "T00000001:C00000001:1700000000.000002",
        trigger: "app_mention",
        senderType: "user",
        teamId: "T00000001",
        channelId: "C00000001",
        userId: "U00000002",
        botId: null,
        text: "<@U00000001> hello",
        truncated: false,
        ts: "1700000000.000002",
        threadTs: null,
        eventTime: 1_700_000_000,
      },
    });
  });

  it("ALLOWED_BOT_IDS=* でも自分自身の bot_id を持つ投稿を除外する", () => {
    const config = configWith({ ALLOWED_BOT_IDS: "*", ALLOWED_USER_IDS: "*" });
    const event = messageEvent({ bot_id: "B00000001", user: "U00000003" });

    expect(evaluateEvent(event, envelope, config)).toEqual({
      kind: "ignore",
      reason: "self_message",
    });
  });

  it("ALLOWED_USER_IDS=* でも自分自身の bot user ID を持つ投稿を除外する", () => {
    const config = configWith({ ALLOWED_BOT_IDS: "*", ALLOWED_USER_IDS: "*" });

    expect(evaluateEvent(messageEvent({ user: "U00000001" }), envelope, config)).toEqual({
      kind: "ignore",
      reason: "self_message",
    });
    expect(evaluateEvent(messageEvent({ bot_id: "B00000001", user: "U00000001" }), envelope, config)).toEqual({
      kind: "ignore",
      reason: "self_message",
    });
  });

  it("ALLOWED_BOT_IDS=* でほかの Bot の投稿を通知対象にする", () => {
    const result = evaluateEvent(
      messageEvent({
        subtype: "bot_message",
        bot_id: "B00000002",
        user: undefined,
        text: "deploy finished",
      }),
      envelope,
      configWith({ ALLOWED_BOT_IDS: "*" }),
    );

    expect(result).toMatchObject({
      kind: "notify",
      notification: {
        senderType: "bot",
        userId: null,
        botId: "B00000002",
        text: "deploy finished",
      },
    });
  });

  it("ALLOWED_BOT_IDS=* でほかの Bot の app_mention を通知対象にする", () => {
    const event = appMentionEvent({ bot_id: "B00000002", text: "<@U00000001> deploy finished" });
    delete event.user;

    const result = evaluateEvent(
      event,
      envelope,
      configWith({ ENABLED_TRIGGERS: "app_mention", ALLOWED_BOT_IDS: "*" }),
    );

    expect(result).toMatchObject({
      kind: "notify",
      notification: {
        trigger: "app_mention",
        senderType: "bot",
        userId: null,
        botId: "B00000002",
      },
    });
  });

  it("private channel の投稿を通知対象にする", () => {
    const result = evaluateEvent(
      messageEvent({ channel: "G00000001", channel_type: "group" }),
      envelope,
      configWith({ ENABLED_TRIGGERS: "private_channel_message", ALLOWED_CHANNEL_IDS: "G00000001" }),
    );

    expect(result).toMatchObject({
      kind: "notify",
      notification: { trigger: "private_channel_message", channelId: "G00000001" },
    });
  });

  it("個別の allowlist に含まれる Bot の投稿を通知対象にする", () => {
    const result = evaluateEvent(
      messageEvent({ bot_id: "B00000002", user: undefined }),
      envelope,
      configWith({ ALLOWED_BOT_IDS: "B00000002" }),
    );

    expect(result.kind).toBe("notify");
  });

  it("ALLOWED_BOT_IDS=none ならほかの Bot の投稿を除外する", () => {
    const result = evaluateEvent(
      messageEvent({ bot_id: "B00000002", user: undefined }),
      envelope,
      configWith({ ALLOWED_BOT_IDS: "none" }),
    );

    expect(result).toEqual({ kind: "ignore", reason: "sender_not_allowed" });
  });

  it("個別の allowlist に含まれない Bot の投稿を除外する", () => {
    const result = evaluateEvent(
      messageEvent({ bot_id: "B00000002", user: undefined }),
      envelope,
      configWith({ ALLOWED_BOT_IDS: "B00000003" }),
    );

    expect(result).toEqual({ kind: "ignore", reason: "sender_not_allowed" });
  });

  it("bot_id がない Bot の投稿は個別の allowlist で除外する", () => {
    const result = evaluateEvent(
      messageEvent({ bot_profile: { id: "B00000002" }, user: undefined }),
      envelope,
      configWith({ ALLOWED_BOT_IDS: "B00000002" }),
    );

    expect(result).toEqual({ kind: "ignore", reason: "sender_not_allowed" });
  });

  it("bot_id がない Bot の投稿は wildcard の allowlist でも除外する", () => {
    const result = evaluateEvent(
      messageEvent({ bot_profile: { id: "B00000002" }, user: undefined }),
      envelope,
      configWith({ ALLOWED_BOT_IDS: "*" }),
    );

    expect(result).toEqual({ kind: "ignore", reason: "sender_not_allowed" });
  });

  it("人間の投稿に user allowlist を適用する", () => {
    expect(evaluateEvent(messageEvent(), envelope, configWith({ ALLOWED_USER_IDS: "U00000003" }))).toEqual({
      kind: "ignore",
      reason: "sender_not_allowed",
    });
    expect(evaluateEvent(messageEvent(), envelope, configWith({ ALLOWED_USER_IDS: "none" }))).toEqual({
      kind: "ignore",
      reason: "sender_not_allowed",
    });
  });

  it("未対応のイベントを通知対象から除外する", () => {
    const result = evaluateEvent({ type: "reaction_added" }, envelope, configWith());

    expect(result).toEqual({ kind: "ignore", reason: "unsupported_event" });
  });

  it("無効化された trigger を通知対象から除外する", () => {
    const result = evaluateEvent(
      messageEvent({ channel_type: "im" }),
      envelope,
      configWith({ ENABLED_TRIGGERS: "app_mention", ALLOWED_CHANNEL_IDS: "*" }),
    );

    expect(result).toEqual({ kind: "ignore", reason: "trigger_disabled" });
  });

  it("system message と編集・削除イベントを通知対象から除外する", () => {
    for (const subtype of ["message_changed", "message_deleted", "channel_join"]) {
      expect(evaluateEvent(messageEvent({ subtype }), envelope, configWith())).toEqual({
        kind: "ignore",
        reason: "system_message",
      });
    }
  });

  it("人間の bot_message subtype を Bot 投稿として扱わない", () => {
    const result = evaluateEvent(messageEvent({ subtype: "bot_message" }), envelope, configWith());

    expect(result).toEqual({ kind: "ignore", reason: "system_message" });
  });

  it("file_share・me_message・thread_broadcast を通知対象にする", () => {
    for (const subtype of ["file_share", "me_message", "thread_broadcast"]) {
      expect(evaluateEvent(messageEvent({ subtype }), envelope, configWith()).kind).toBe("notify");
    }
  });

  it("channel 系 trigger に channel allowlist を適用する", () => {
    const config = configWith({ ALLOWED_CHANNEL_IDS: "C00000002" });

    expect(evaluateEvent(messageEvent({ channel: "C00000003" }), envelope, config)).toEqual({
      kind: "ignore",
      reason: "channel_not_allowed",
    });
    expect(evaluateEvent(appMentionEvent({ channel: "C00000003" }), envelope, config)).toEqual({
      kind: "ignore",
      reason: "channel_not_allowed",
    });
  });

  it("DM には channel allowlist を適用しない", () => {
    const config = configWith({
      ENABLED_TRIGGERS: "dm",
      ALLOWED_CHANNEL_IDS: "none",
      ALLOWED_USER_IDS: "*",
    });

    const result = evaluateEvent(messageEvent({ channel: "D00000001", channel_type: "im" }), envelope, config);

    expect(result).toMatchObject({ kind: "notify", notification: { trigger: "dm", channelId: "D00000001" } });
  });

  it("app_mention と channel message の重複通知を抑止する", () => {
    const result = evaluateEvent(
      messageEvent({ text: "<@U00000001> hello" }),
      envelope,
      configWith({ ENABLED_TRIGGERS: "app_mention,public_channel_message" }),
    );

    expect(result).toEqual({ kind: "ignore", reason: "handled_by_app_mention" });
  });

  it("app_mention が無効なら channel message 側の mention を抑止しない", () => {
    const result = evaluateEvent(
      messageEvent({ text: "<@U00000001> hello" }),
      envelope,
      configWith({ ENABLED_TRIGGERS: "public_channel_message" }),
    );

    expect(result.kind).toBe("notify");
  });

  it("channel または ts が欠けたイベントを不正として扱う", () => {
    expect(evaluateEvent(messageEvent({ channel: undefined }), envelope, configWith())).toEqual({
      kind: "invalid",
      reason: "missing_channel",
    });
    expect(evaluateEvent(messageEvent({ ts: undefined }), envelope, configWith())).toEqual({
      kind: "invalid",
      reason: "missing_ts",
    });
  });

  it("上限を超える本文を切り詰め、truncated を立てる", () => {
    const result = evaluateEvent(messageEvent({ text: "😀".repeat(MAX_TEXT_CHARS + 10) }), envelope, configWith());

    expect(result.kind).toBe("notify");
    if (result.kind !== "notify") {
      throw new Error("expected notification");
    }
    expect(Array.from(result.notification.text)).toHaveLength(MAX_TEXT_CHARS);
    expect(result.notification.truncated).toBe(true);
  });

  it("上限以内の本文は切り詰めない", () => {
    const result = evaluateEvent(messageEvent({ text: "short" }), envelope, configWith());

    expect(result).toMatchObject({ kind: "notify", notification: { text: "short", truncated: false } });
  });
});

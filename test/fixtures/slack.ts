import type { Notification, SlackEvent } from "../../src/domain";

export function slackEventEnvelope(event: SlackEvent, overrides: Record<string, unknown> = {}) {
  return {
    token: "verification-token",
    api_app_id: "A00000001",
    team_id: "T00000001",
    event_id: "Ev_TEST",
    event_time: 1_700_000_000,
    type: "event_callback",
    event,
    ...overrides,
  };
}

export function appMentionEvent(overrides: Partial<SlackEvent> = {}): SlackEvent {
  return {
    type: "app_mention",
    channel: "C00000001",
    user: "U00000002",
    text: "<@U00000001> hello",
    ts: "1700000000.000002",
    ...overrides,
  };
}

export function messageEvent(overrides: Partial<SlackEvent> = {}): SlackEvent {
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

export function notification(overrides: Partial<Notification> = {}): Notification {
  return {
    version: 1,
    eventId: "Ev_TEST",
    messageKey: "T00000001:C00000001:1700000000.000001",
    trigger: "app_mention",
    senderType: "user",
    teamId: "T00000001",
    channelId: "C00000001",
    userId: "U00000002",
    botId: null,
    text: "hello",
    truncated: false,
    ts: "1700000000.000001",
    threadTs: null,
    eventTime: 1_700_000_000,
    ...overrides,
  };
}

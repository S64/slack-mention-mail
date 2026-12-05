import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config";
import type { Notification } from "../../src/domain";
import { handleSlackRequest, MAX_REQUEST_BYTES } from "../../src/slack";
import { createEnv } from "../helpers/env";
import { appMentionEvent, messageEvent, slackEventEnvelope } from "../fixtures/slack";
import { signSlackRequest } from "../helpers/slack-signature";

function request(rawBody: string, headers: Headers, method = "POST", path = "/slack/events"): Request {
  return new Request(`https://worker.test${path}`, {
    method,
    headers,
    body: method === "GET" ? null : rawBody,
  });
}

async function signedRequest(body: unknown, secret: string, timestamp?: number): Promise<Request> {
  const rawBody = JSON.stringify(body);
  const headers = await signSlackRequest(rawBody, secret, timestamp);
  return request(rawBody, headers);
}

async function sendEvent(
  event: Parameters<typeof slackEventEnvelope>[0],
  configOverrides: Parameters<typeof createEnv>[0] = {},
  envelopeOverrides: Record<string, unknown> = {},
) {
  const sent: Notification[] = [];
  const config = parseConfig(
    createEnv({
      ...configOverrides,
      NOTIFICATION_QUEUE: {
        send: async (body) => {
          sent.push(body);
        },
      },
    }),
  );
  const response = await handleSlackRequest(
    await signedRequest(slackEventEnvelope(event, envelopeOverrides), config.slackSigningSecret),
    config,
  );

  return { response, sent };
}

describe("Slack HTTP ingress", () => {
  it("url_verification の challenge を返す", async () => {
    const config = parseConfig(createEnv());
    const response = await handleSlackRequest(
      await signedRequest({ type: "url_verification", challenge: "challenge-value" }, config.slackSigningSecret),
      config,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: "challenge-value" });
  });

  it("不正な署名を 401 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const response = await handleSlackRequest(
      await signedRequest(slackEventEnvelope(appMentionEvent()), "wrong-secret"),
      config,
    );

    expect(response.status).toBe(401);
  });

  it("古すぎる timestamp の署名を 401 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const staleTimestamp = Math.floor(Date.now() / 1000) - 600;
    const response = await handleSlackRequest(
      await signedRequest(slackEventEnvelope(appMentionEvent()), config.slackSigningSecret, staleTimestamp),
      config,
    );

    expect(response.status).toBe(401);
  });

  it("未対応のパスと POST 以外のメソッドを拒否する", async () => {
    const config = parseConfig(createEnv());
    const headers = await signSlackRequest("", config.slackSigningSecret);

    expect((await handleSlackRequest(request("", headers, "POST", "/other"), config)).status).toBe(404);
    expect((await handleSlackRequest(request("", headers, "GET"), config)).status).toBe(405);
  });

  it("有効な署名でも JSON として不正な本文を 400 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const rawBody = "{not-json";
    const headers = await signSlackRequest(rawBody, config.slackSigningSecret);

    const response = await handleSlackRequest(request(rawBody, headers), config);

    expect(response.status).toBe(400);
  });

  it("上限を超える本文を 413 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const rawBody = "x".repeat(MAX_REQUEST_BYTES + 1);
    const headers = await signSlackRequest(rawBody, config.slackSigningSecret);

    const response = await handleSlackRequest(request(rawBody, headers), config);

    expect(response.status).toBe(413);
  });

  it("Content-Length が上限を超える場合は本文を読まず 413 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const headers = await signSlackRequest("", config.slackSigningSecret);
    headers.set("content-length", String(MAX_REQUEST_BYTES + 1));

    const response = await handleSlackRequest(request("", headers), config);

    expect(response.status).toBe(413);
  });

  it("別の app または workspace のイベントを 403 で拒否する", async () => {
    const { response, sent } = await sendEvent(appMentionEvent(), {}, { team_id: "T00000002" });

    expect(response.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it("不正な event envelope を 400 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const response = await handleSlackRequest(
      await signedRequest({ type: "event_callback" }, config.slackSigningSecret),
      config,
    );

    expect(response.status).toBe(400);
  });

  it("未対応の envelope type を 200 で無視する", async () => {
    const config = parseConfig(createEnv());
    const response = await handleSlackRequest(
      await signedRequest({ type: "app_rate_limited" }, config.slackSigningSecret),
      config,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ignored", reason: "unsupported_envelope" });
  });

  it("type がない envelope を 400 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const response = await handleSlackRequest(await signedRequest({}, config.slackSigningSecret), config);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_envelope" });
  });

  it("不正な url_verification payload を 400 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const response = await handleSlackRequest(
      await signedRequest({ type: "url_verification" }, config.slackSigningSecret),
      config,
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_verification" });
  });

  it("未対応のイベントを 200 で無視する", async () => {
    const { response, sent } = await sendEvent({ type: "reaction_added" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ignored", reason: "unsupported_event" });
    expect(sent).toHaveLength(0);
  });

  it("必須項目が欠けたイベントを 400 で拒否する", async () => {
    const { response, sent } = await sendEvent(appMentionEvent({ channel: undefined }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_event", reason: "missing_channel" });
    expect(sent).toHaveLength(0);
  });

  it("Content-Length がない上限超過ストリームを 413 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const headers = await signSlackRequest("", config.slackSigningSecret);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_REQUEST_BYTES));
        controller.enqueue(new Uint8Array([120]));
        controller.close();
      },
    });
    const request = new Request("https://worker.test/slack/events", {
      method: "POST",
      headers,
      body,
    });

    const response = await handleSlackRequest(request, config);

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "payload_too_large" });
  });

  it("読み込みに失敗した本文ストリームを 400 で拒否する", async () => {
    const config = parseConfig(createEnv());
    const headers = await signSlackRequest("", config.slackSigningSecret);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("stream failed"));
      },
    });
    const request = new Request("https://worker.test/slack/events", {
      method: "POST",
      headers,
      body,
    });

    const response = await handleSlackRequest(request, config);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  });

  it("有効な app_mention を Queue に投入する", async () => {
    const { response, sent } = await sendEvent(appMentionEvent());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "queued", eventId: "Ev_TEST" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      eventId: "Ev_TEST",
      trigger: "app_mention",
      senderType: "user",
      channelId: "C00000001",
      userId: "U00000002",
    });
  });

  it("ALLOWED_BOT_IDS=* ならほかの Bot の投稿を Queue に投入する", async () => {
    const event = messageEvent({ subtype: "bot_message", bot_id: "B00000002", text: "deploy finished" });
    delete event.user;

    const { response, sent } = await sendEvent(event, { ALLOWED_BOT_IDS: "*" });

    expect(response.status).toBe(200);
    expect(sent[0]).toMatchObject({
      senderType: "bot",
      userId: null,
      botId: "B00000002",
      text: "deploy finished",
    });
  });

  it("wildcard allowlist でも自分自身の投稿を Queue に投入しない", async () => {
    const { response, sent } = await sendEvent(messageEvent({ bot_id: "B00000001", user: "U00000001" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ignored", reason: "self_message" });
    expect(sent).toHaveLength(0);
  });

  it("無効化された trigger を Queue に投入しない", async () => {
    const { response, sent } = await sendEvent(messageEvent({ channel_type: "im" }), {
      ENABLED_TRIGGERS: "app_mention",
      ALLOWED_CHANNEL_IDS: "*",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ignored", reason: "trigger_disabled" });
    expect(sent).toHaveLength(0);
  });

  it("Queue への保存に失敗したら 503 を返す", async () => {
    const config = parseConfig(
      createEnv({
        NOTIFICATION_QUEUE: {
          send: async () => {
            throw new Error("queue unavailable");
          },
        },
      }),
    );
    const response = await handleSlackRequest(
      await signedRequest(slackEventEnvelope(appMentionEvent()), config.slackSigningSecret),
      config,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "queue_unavailable" });
  });
});

import { verifySlackRequest } from "slack-edge";
import { z } from "zod";
import type { Config } from "./config";
import { slackEventSchema } from "./domain";
import { errorMessage } from "./errors";
import { log } from "./log";
import { evaluateEvent } from "./notification";

export const MAX_REQUEST_BYTES = 256 * 1024;

const baseEnvelopeSchema = z
  .object({
    type: z.string(),
  })
  .passthrough();

const urlVerificationSchema = z
  .object({
    type: z.literal("url_verification"),
    challenge: z.string().min(1),
  })
  .passthrough();

const eventCallbackSchema = z
  .object({
    type: z.literal("event_callback"),
    api_app_id: z.string().min(1),
    team_id: z.string().min(1),
    event_id: z.string().min(1),
    event_time: z.number().int().nonnegative(),
    event: slackEventSchema,
  })
  .passthrough();

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

function hasOversizedContentLength(request: Request): boolean {
  const contentLength = request.headers.get("content-length");
  if (contentLength === null) {
    return false;
  }
  const parsedLength = Number(contentLength);
  return Number.isFinite(parsedLength) && parsedLength > MAX_REQUEST_BYTES;
}

class BodyTooLargeError extends Error {}

async function readBodyWithLimit(request: Request, maxBytes: number): Promise<string> {
  if (request.body === null) {
    return "";
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The size check still applies if cancellation fails.
        }
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function handleSlackRequest(request: Request, config: Config): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/slack/events") {
    return json({ error: "not_found" }, 404);
  }
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
  }
  if (hasOversizedContentLength(request)) {
    return json({ error: "payload_too_large" }, 413);
  }

  let rawBody: string;
  try {
    rawBody = await readBodyWithLimit(request, MAX_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return json({ error: "payload_too_large" }, 413);
    }
    return json({ error: "invalid_body" }, 400);
  }

  let signatureVerified: boolean;
  try {
    signatureVerified = await verifySlackRequest(config.slackSigningSecret, request.headers, rawBody);
  } catch {
    signatureVerified = false;
  }
  if (!signatureVerified) {
    log("warn", "slack_signature_rejected");
    return json({ error: "invalid_signature" }, 401);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const baseEnvelope = baseEnvelopeSchema.safeParse(body);
  if (!baseEnvelope.success) {
    return json({ error: "invalid_envelope" }, 400);
  }

  if (baseEnvelope.data.type === "url_verification") {
    const verification = urlVerificationSchema.safeParse(body);
    if (!verification.success) {
      return json({ error: "invalid_verification" }, 400);
    }
    return json({ challenge: verification.data.challenge }, 200);
  }

  if (baseEnvelope.data.type !== "event_callback") {
    return json({ status: "ignored", reason: "unsupported_envelope" }, 200);
  }

  const envelope = eventCallbackSchema.safeParse(body);
  if (!envelope.success) {
    return json({ error: "invalid_event_envelope" }, 400);
  }

  if (envelope.data.api_app_id !== config.slackAppId || envelope.data.team_id !== config.slackTeamId) {
    log("warn", "slack_event_rejected", {
      reason: "app_or_team_mismatch",
      appId: envelope.data.api_app_id,
      teamId: envelope.data.team_id,
    });
    return json({ error: "forbidden" }, 403);
  }

  const evaluation = evaluateEvent(
    envelope.data.event,
    {
      eventId: envelope.data.event_id,
      teamId: envelope.data.team_id,
      eventTime: envelope.data.event_time,
    },
    config,
  );

  if (evaluation.kind === "invalid") {
    log("warn", "slack_event_invalid", {
      reason: evaluation.reason,
      eventId: envelope.data.event_id,
    });
    return json({ error: "invalid_event", reason: evaluation.reason }, 400);
  }

  if (evaluation.kind === "ignore") {
    log("info", "slack_event_ignored", {
      reason: evaluation.reason,
      eventId: envelope.data.event_id,
    });
    return json({ status: "ignored", reason: evaluation.reason }, 200);
  }

  try {
    await config.queue.send(evaluation.notification);
  } catch (error) {
    log("error", "queue_send_failed", {
      eventId: envelope.data.event_id,
      error: errorMessage(error),
    });
    return json({ error: "queue_unavailable" }, 503);
  }

  log("info", "slack_event_queued", {
    eventId: envelope.data.event_id,
    trigger: evaluation.notification.trigger,
    senderType: evaluation.notification.senderType,
  });
  return json({ status: "queued", eventId: envelope.data.event_id }, 200);
}

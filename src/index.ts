import { ConfigError, parseConfig } from "./config";
import { consumeBatch } from "./consumer";
import type { Notification } from "./domain";
import type { Env } from "./env";
import { errorMessage } from "./errors";
import { log } from "./log";
import { handleSlackRequest } from "./slack";

function configurationErrorResponse(): Response {
  return new Response(JSON.stringify({ error: "configuration_error" }), {
    status: 500,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function logConfigError(error: unknown): void {
  if (error instanceof ConfigError) {
    log("error", "configuration_invalid", { issues: error.issues });
    return;
  }
  log("error", "configuration_invalid", { error: errorMessage(error) });
}

export default {
  async fetch(request, env): Promise<Response> {
    let config: ReturnType<typeof parseConfig>;
    try {
      config = parseConfig(env);
    } catch (error) {
      logConfigError(error);
      return configurationErrorResponse();
    }

    return handleSlackRequest(request, config);
  },

  async queue(batch, env): Promise<void> {
    let config: ReturnType<typeof parseConfig>;
    try {
      config = parseConfig(env);
    } catch (error) {
      logConfigError(error);
      throw error;
    }

    await consumeBatch(batch, config);
  },
} satisfies ExportedHandler<Env, Notification>;

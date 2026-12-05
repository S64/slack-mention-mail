import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ErrorCode, WebClient } from "@slack/web-api";
import { parse } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const token = process.env.SLACK_APP_CONFIGURATION_TOKEN;
  if (token === undefined || token.trim().length === 0) {
    throw new Error(
      "SLACK_APP_CONFIGURATION_TOKEN is required. Create an app configuration token at https://api.slack.com/authentication/config-tokens",
    );
  }

  const manifest = parse(await readFile(path.join(root, "slack-app-manifest.yml"), "utf8"));
  const web = new WebClient(token, {
    retryConfig: { retries: 0 },
    timeout: 15_000,
  });

  try {
    await web.apps.manifest.validate({ manifest });
    console.log("Slack app manifest validation passed.");
  } catch (error) {
    if (error?.code === ErrorCode.PlatformError) {
      const result = error.data;
      console.error(`Slack app manifest validation failed: ${result.error ?? "invalid_manifest"}`);
      for (const issue of result.errors ?? []) {
        console.error(`- ${issue.pointer ?? ""}: ${issue.message ?? ""}`);
      }
    } else {
      console.error(error instanceof Error ? error.message : error);
    }
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

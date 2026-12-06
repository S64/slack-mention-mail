import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const secretKey = "SLACK_SIGNING_SECRET";
const requiredKeys = [
  secretKey,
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
];
const variableKeys = requiredKeys.filter((key) => key !== secretKey);
const manifestRequestUrl = "https://replace-with-your-worker-url.test/slack/events";
const binaryExtensions = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2"]);
const errors = [];

function readText(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

function readJson(relativePath) {
  return JSON.parse(readText(relativePath));
}

function readJsonc(relativePath) {
  const source = readText(relativePath)
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(source);
}

function parseDotenv(relativePath) {
  const values = new Map();

  for (const [index, line] of readText(relativePath).split(/\r?\n/).entries()) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) {
      continue;
    }

    const separator = line.indexOf("=");
    const key = separator === -1 ? "" : line.slice(0, separator);
    if (separator <= 0 || !/^[A-Z0-9_]+$/.test(key)) {
      errors.push(`${relativePath}:${index + 1}: invalid dotenv entry`);
      continue;
    }
    if (values.has(key)) {
      errors.push(`${relativePath}:${index + 1}: duplicate key ${key}`);
      continue;
    }
    values.set(key, line.slice(separator + 1));
  }

  return values;
}

function expectExactKeys(actual, expected, label) {
  const actualKeys = [...actual].sort();
  const expectedKeys = [...expected].sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    errors.push(`${label}: expected ${expectedKeys.join(", ")}; got ${actualKeys.join(", ")}`);
  }
}

function trackedFiles() {
  try {
    const output = execFileSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });

    return output.split("\0").filter(Boolean);
  } catch {
    console.error("check-distribution: unable to list Git-tracked files; run inside a Git worktree");
    process.exit(1);
  }
}

function checkLocalFilesNotTracked(files) {
  const localOnlyFiles = new Set([".dev.vars", ".env"]);

  for (const file of files) {
    if (localOnlyFiles.has(path.basename(file))) {
      errors.push(`${file}: local secret files must not be tracked`);
    }
  }
}

function checkLineEndings(files) {
  for (const file of files) {
    if (binaryExtensions.has(path.extname(file).toLowerCase())) {
      continue;
    }

    const content = readFileSync(path.join(root, file));
    if (content.includes(0)) {
      continue;
    }
    if (/\r\n|\r/.test(content.toString("utf8"))) {
      errors.push(`${file}: line endings must be LF`);
    }
  }
}

function checkWrangler() {
  const config = readJsonc("wrangler.jsonc");

  expectExactKeys(Object.keys(config.vars ?? {}), variableKeys, "wrangler.jsonc vars");
  for (const key of variableKeys) {
    if (config.vars?.[key] !== "") {
      errors.push(`wrangler.jsonc vars.${key}: must be an empty unset marker`);
    }
  }

  if (JSON.stringify(config.secrets?.required) !== JSON.stringify([secretKey])) {
    errors.push("wrangler.jsonc secrets.required: must contain only the signing secret");
  }

  if (!Array.isArray(config.send_email) || !config.send_email.some((binding) => binding.name === "EMAIL")) {
    errors.push("wrangler.jsonc: EMAIL send_email binding is required");
  }

  const producer = config.queues?.producers?.find((binding) => binding.binding === "NOTIFICATION_QUEUE");
  const deadLetterProducer = config.queues?.producers?.find((binding) => binding.binding === "DEAD_LETTER_QUEUE");
  const consumer = config.queues?.consumers?.find((binding) => binding.queue === "slack-mention-mail-notifications");
  if (producer?.queue !== "slack-mention-mail-notifications") {
    errors.push("wrangler.jsonc: notification queue producer is required");
  }
  if (deadLetterProducer?.queue !== "slack-mention-mail-dlq") {
    errors.push("wrangler.jsonc: DEAD_LETTER_QUEUE producer is required");
  }
  if (consumer?.dead_letter_queue !== "slack-mention-mail-dlq") {
    errors.push("wrangler.jsonc: notification queue DLQ is required");
  }
}

function checkExamplesAndBindings() {
  const deploySecrets = parseDotenv(".dev.vars.example");
  expectExactKeys(deploySecrets.keys(), [secretKey], ".dev.vars.example");
  if (deploySecrets.get(secretKey) !== "") {
    errors.push(".dev.vars.example: the signing secret must be an empty placeholder");
  }

  const local = parseDotenv("local.dev.vars.example");
  expectExactKeys(local.keys(), requiredKeys, "local.dev.vars.example");
  for (const key of requiredKeys) {
    if ((local.get(key) ?? "").trim() === "") {
      errors.push(`local.dev.vars.example: ${key} must have an example value`);
    }
  }

  const packageJson = readJson("package.json");
  const bindings = packageJson.cloudflare?.bindings;
  if (bindings === null || typeof bindings !== "object") {
    errors.push("package.json: cloudflare.bindings is required");
    return;
  }
  for (const key of requiredKeys) {
    const description = bindings[key]?.description;
    if (typeof description !== "string" || description.trim() === "") {
      errors.push(`package.json: cloudflare.bindings.${key}.description is required`);
    }
  }
}

function checkDocumentationAndManifest(files) {
  if (files.includes("README.md")) {
    const readme = readText("README.md");
    if (!readme.includes("https://deploy.workers.cloudflare.com/button")) {
      errors.push("README.md: Deploy button image is required");
    }
    if (!readme.includes("https://deploy.workers.cloudflare.com/?url=https://github.com/")) {
      errors.push("README.md: Deploy button URL is required");
    }
    if (!readme.includes("local.dev.vars.example")) {
      errors.push("README.md: local configuration instructions are required");
    }
  }

  try {
    const manifest = parse(readText("slack-app-manifest.yml"));
    if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
      errors.push("slack-app-manifest.yml: manifest must be a YAML object");
    } else {
      const events = manifest.settings?.event_subscriptions;
      if (events?.request_url !== manifestRequestUrl) {
        errors.push(`slack-app-manifest.yml: request_url must be ${manifestRequestUrl}`);
      }
      if (!Array.isArray(events?.bot_events) || !events.bot_events.includes("app_mention")) {
        errors.push("slack-app-manifest.yml: app_mention must remain subscribed");
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`slack-app-manifest.yml: invalid YAML: ${message}`);
  }

  if (/\bSLACK_BOT_TOKEN\b/.test(readText("src/env.ts"))) {
    errors.push("src/env.ts: the Worker must not require a Slack bot token");
  }
}

function checkToolchainAndGeneratedTypes(files) {
  const packageJson = readJson("package.json");
  if (
    packageJson.dependencies?.["@cloudflare/workers-types"] !== undefined ||
    packageJson.devDependencies?.["@cloudflare/workers-types"] !== undefined
  ) {
    errors.push("package.json: use wrangler types instead of a direct workers-types dependency");
  }
  if (packageJson.scripts?.["generate-types"] !== "wrangler types --strict-vars=false") {
    errors.push("package.json: generate-types must disable strict vars for empty placeholders");
  }
  if (packageJson.scripts?.["typecheck"] !== "wrangler types --strict-vars=false && tsc --noEmit") {
    errors.push("package.json: typecheck must generate Worker types before running tsc");
  }
  if (packageJson.dependencies?.["slack-edge"] === undefined) {
    errors.push("package.json: slack-edge must be a direct dependency");
  }
  if (packageJson.dependencies?.["slack-cloudflare-workers"] !== undefined) {
    errors.push("package.json: use slack-edge directly instead of the wrapper package");
  }

  const tsconfig = readJson("tsconfig.json");
  const types = tsconfig.compilerOptions?.types;
  if (!Array.isArray(types) || !types.includes("./worker-configuration.d.ts")) {
    errors.push("tsconfig.json: generated Worker runtime types are required");
  }
  if (Array.isArray(types) && types.includes("@cloudflare/workers-types")) {
    errors.push("tsconfig.json: remove the legacy workers-types entry");
  }

  const gitignore = readText(".gitignore");
  if (!/^\/worker-configuration\.d\.ts$/m.test(gitignore)) {
    errors.push(".gitignore: worker-configuration.d.ts must be ignored");
  }
  if (files.includes("worker-configuration.d.ts")) {
    errors.push("worker-configuration.d.ts: generated types must not be tracked");
  }

  const workflow = readText(".github/workflows/ci.yml");
  for (const action of [
    "actions/checkout@v7",
    "actions/setup-node@v7",
    "actions/upload-artifact@v7",
    "pnpm/action-setup@v6",
  ]) {
    if (!workflow.includes(action)) {
      errors.push(`.github/workflows/ci.yml: ${action} is required`);
    }
  }
  if (!workflow.includes("pnpm typecheck")) {
    errors.push(".github/workflows/ci.yml: typecheck must generate Worker types in CI");
  }
  if (workflow.includes("git diff --exit-code -- worker-configuration.d.ts")) {
    errors.push(".github/workflows/ci.yml: generated Worker types must not be tracked");
  }
}

const files = trackedFiles();

checkWrangler();
checkExamplesAndBindings();
checkDocumentationAndManifest(files);
checkToolchainAndGeneratedTypes(files);
checkLineEndings(files);
checkLocalFilesNotTracked(files);

if (errors.length > 0) {
  for (const error of errors) {
    console.error(error);
  }
  process.exit(1);
}

console.log("Distribution configuration checks passed.");

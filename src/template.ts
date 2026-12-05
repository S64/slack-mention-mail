import Mustache from "mustache";
import type { TemplateSpans } from "mustache";
import type { Notification } from "./domain";
import { errorMessage } from "./errors";

export const TEMPLATE_FIELDS = [
  "trigger",
  "senderType",
  "teamId",
  "channelId",
  "userId",
  "botId",
  "ts",
  "threadTs",
  "eventId",
  "messageKey",
  "eventTime",
  "text",
  "truncated",
] as const;

type TemplateField = (typeof TEMPLATE_FIELDS)[number];

export type TemplateView = Pick<Notification, TemplateField>;

const TEMPLATE_FIELD_SET: ReadonlySet<string> = new Set(TEMPLATE_FIELDS);
const VARIABLE_TOKEN_TYPES: ReadonlySet<string> = new Set(["name", "&", "{"]);
const SECTION_TOKEN_TYPES: ReadonlySet<string> = new Set(["#", "^"]);
const ESCAPE_PATTERN = /\r\n|\r|\n|\\(?:r\\n|n|r|\\)/g;

export function normalizeTemplateEscapes(value: string): string {
  return value.replace(ESCAPE_PATTERN, (match) => (match === "\\\\" ? "\\" : "\n"));
}

function validateTokens(tokens: TemplateSpans, label: string, issues: string[]): void {
  for (const token of tokens) {
    const [type, value, , , children] = token;

    if (type === "text" || type === "!") {
      continue;
    }
    if (type === ">" || type === "=") {
      issues.push(`${label} must not use partials or change delimiters`);
      continue;
    }
    if (!TEMPLATE_FIELD_SET.has(value)) {
      issues.push(`${label} contains unknown placeholder: ${value}`);
      continue;
    }
    if (VARIABLE_TOKEN_TYPES.has(type)) {
      continue;
    }
    if (SECTION_TOKEN_TYPES.has(type)) {
      if (Array.isArray(children)) {
        validateTokens(children, label, issues);
      }
      continue;
    }
    issues.push(`${label} contains unsupported Mustache tag: ${type}`);
  }
}

export function validateTemplate(template: string, label: string): string[] {
  const issues: string[] = [];
  let tokens: TemplateSpans;

  try {
    tokens = Mustache.parse(template);
  } catch (error) {
    return [`${label} is not a valid Mustache template: ${errorMessage(error)}`];
  }

  validateTokens(tokens, label, issues);
  return issues;
}

export function renderTemplate(template: string, view: TemplateView): string {
  return Mustache.render(template, view, undefined, {
    escape: (value: unknown) => String(value),
  });
}

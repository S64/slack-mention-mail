import { describe, expect, it } from "vitest";
import { normalizeTemplateEscapes, renderTemplate, validateTemplate } from "../../src/template";
import { notification } from "../fixtures/slack";

describe("normalizeTemplateEscapes", () => {
  it("リテラルの \\n を改行に変換する", () => {
    expect(normalizeTemplateEscapes("a\\nb")).toBe("a\nb");
  });

  it("実際の CRLF と CR を LF に正規化する", () => {
    expect(normalizeTemplateEscapes("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("リテラルの \\r\\n を1つの改行に変換する", () => {
    expect(normalizeTemplateEscapes("a\\r\\nb")).toBe("a\nb");
  });

  it("エスケープしたバックスラッシュを保持する", () => {
    expect(normalizeTemplateEscapes("a\\\\nb")).toBe("a\\nb");
  });
});

describe("validateTemplate", () => {
  it("既知のプレースホルダーと section を受理する", () => {
    const template = "{{#userId}}{{userId}}{{/userId}}{{^truncated}}full{{/truncated}}{{! comment}}";

    expect(validateTemplate(template, "EMAIL_BODY_TEMPLATE")).toEqual([]);
  });

  it("非エスケープの変数タグも既知のプレースホルダーとして受理する", () => {
    expect(validateTemplate("{{{text}}}", "EMAIL_BODY_TEMPLATE")).toEqual([]);
    expect(validateTemplate("{{& text}}", "EMAIL_BODY_TEMPLATE")).toEqual([]);
  });

  it("未知のプレースホルダーを拒否する", () => {
    expect(validateTemplate("{{unknown}}", "EMAIL_BODY_TEMPLATE")).toEqual([
      "EMAIL_BODY_TEMPLATE contains unknown placeholder: unknown",
    ]);
  });

  it("partial と区切り文字変更を拒否する", () => {
    expect(validateTemplate("{{> partial}}", "EMAIL_BODY_TEMPLATE")).toEqual([
      "EMAIL_BODY_TEMPLATE must not use partials or change delimiters",
    ]);
    expect(validateTemplate("{{=<% %>=}}<% text %>", "EMAIL_BODY_TEMPLATE")).toEqual([
      "EMAIL_BODY_TEMPLATE must not use partials or change delimiters",
    ]);
  });

  it("閉じていない section を拒否する", () => {
    expect(validateTemplate("{{#userId}}", "EMAIL_BODY_TEMPLATE")[0]).toContain("not a valid Mustache template");
  });
});

describe("renderTemplate", () => {
  it("text/plain 用に HTML エスケープせず値を展開する", () => {
    const view = notification({ text: "<hello>&\"'=/`" });

    expect(renderTemplate("{{text}}", view)).toBe("<hello>&\"'=/`");
  });

  it("値がある optional section だけを出力する", () => {
    const view = notification({ userId: null, botId: "B00000002", threadTs: null });
    const template =
      "{{#userId}}User: {{userId}}\n{{/userId}}{{#botId}}Bot: {{botId}}\n{{/botId}}{{#threadTs}}Thread: {{threadTs}}\n{{/threadTs}}";

    expect(renderTemplate(template, view)).toBe("Bot: B00000002\n");
  });

  it("真偽値の section と数値を展開する", () => {
    const template = "{{eventTime}} {{#truncated}}truncated{{/truncated}}{{^truncated}}full{{/truncated}}";

    expect(renderTemplate(template, notification({ truncated: true }))).toBe("1700000000 truncated");
    expect(renderTemplate(template, notification({ truncated: false }))).toBe("1700000000 full");
  });
});

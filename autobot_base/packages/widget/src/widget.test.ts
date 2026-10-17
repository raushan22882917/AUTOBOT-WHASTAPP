import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown.js";
import { validateUi } from "@agentbase/core/ui-spec";

describe("markdown sanitization (XSS corpus)", () => {
  const evil = [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '[x](data:text/html,<script>alert(1)</script>)', '[x](vbscript:msgbox)',
    '**<b onmouseover=alert(1)>hi</b>**', '`<script>`', '[a](https://ok.test" onclick="alert(1))', '<iframe src="https://evil"></iframe>', '<svg onload=alert(1)>', '"><script>x</script>',
  ];
  const ALLOWED = new Set(["p", "strong", "em", "code", "pre", "ul", "ol", "li", "a", "sup", "br"]);
  it.each(evil)("only emits our own allow-listed tags/attributes for %s", (payload) => {
    const html = renderMarkdown(payload);
    for (const m of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/gi)) {
      expect(ALLOWED.has(m[2]!.toLowerCase()), `tag ${m[2]} in ${html}`).toBe(true);
      const attrs = [...m[3]!.matchAll(/\s([a-z-]+)=/gi)].map((a) => a[1]!.toLowerCase());
      for (const a of attrs) expect(["href", "target", "rel", "class"]).toContain(a);
      const href = /href="([^"]*)"/.exec(m[3]!)?.[1];
      if (href) expect(href).toMatch(/^(https?:\/\/|mailto:)/i);
    }
  });
  it("renders formatting, lists, code, safe links, citations", () => {
    const html = renderMarkdown("**Bold** and *em* with `code`\n\n- one\n- two\n\n1. a\n2. b\n\n```\n<x>\n```\n\n[ok](https://example.com/a?b=1&c=2) see [1]");
    expect(html).toContain("<strong>Bold</strong>"); expect(html).toContain("<em>em</em>"); expect(html).toContain("<code>code</code>");
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>"); expect(html).toContain("<ol><li>a</li><li>b</li></ol>");
    expect(html).toContain("&lt;x&gt;");
    expect(html).toContain('href="https://example.com/a?b=1&amp;c=2"'); expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain('<sup class="cite">[1]</sup>');
  });
});

describe("declarative UI validation", () => {
  it("accepts well-formed specs and drops bad actions/urls", () => {
    expect(validateUi({ type: "buttons", buttons: [{ label: "Pricing", action: { type: "message", value: "pricing?" } }, { label: "Bad", action: { type: "url", value: "javascript:alert(1)" } }] })).toEqual({ type: "buttons", buttons: [{ label: "Pricing", action: { type: "message", value: "pricing?" } }] });
    expect(validateUi({ type: "card", title: "T", image: "javascript:x", buttons: [] })).toMatchObject({ type: "card", image: undefined });
  });
  it("rejects unknown types, empty specs and bad field names", () => {
    expect(validateUi({ type: "html", html: "<script>" })).toBeNull();
    expect(validateUi({ type: "buttons", buttons: [] })).toBeNull();
    expect(validateUi({ type: "form", fields: [{ name: "a b", label: "x", type: "text" }] })).toBeNull();
    expect(validateUi({ type: "form", fields: [{ name: "email", label: "Email", type: "email", required: true }] })).toMatchObject({ type: "form" });
    expect(validateUi("string")).toBeNull();
  });
});

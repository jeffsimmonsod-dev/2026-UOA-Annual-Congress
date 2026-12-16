import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSlidesUrl, SLIDES_URL_MAX } from "../lib/slidesUrl";

test("http and https links are accepted (trimmed)", () => {
  assert.deepEqual(parseSlidesUrl("https://example.com/deck.pdf"), { ok: true, url: "https://example.com/deck.pdf" });
  assert.deepEqual(parseSlidesUrl("  http://example.com/a?b=c#d  "), { ok: true, url: "http://example.com/a?b=c#d" });
  assert.deepEqual(parseSlidesUrl("HTTPS://Example.com/x"), { ok: true, url: "HTTPS://Example.com/x" });
});

test("empty values clear the link", () => {
  for (const v of [null, undefined, "", "   "]) assert.deepEqual(parseSlidesUrl(v), { ok: true, url: null });
});

test("other schemes and junk are rejected", () => {
  for (const v of [
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "data:text/html,<b>x</b>",
    "file:///etc/passwd",
    "ftp://example.com/x",
    "mailto:a@b.c",
    "tel:123",
    "//example.com/x",
    "example.com/deck",
    "https://",
    "https://exa mple.com",
    "https://example.com/\nx",
    "http:\\\\example.com",
    "https://" + "a".repeat(SLIDES_URL_MAX),
  ]) {
    assert.equal(parseSlidesUrl(v).ok, false, v);
  }
  assert.equal(parseSlidesUrl(42).ok, false);
  assert.equal(parseSlidesUrl(["https://x.com"]).ok, false);
});

import { assertEquals, assertMatch } from "@std/assert";
import { builtinUnaryFields, parse, tokenize } from "../mod.ts";
import {
  encodeBase64Url,
  MAX_HANDOFF_CODE_CHARS,
  SAFEAPP_HANDOFF_URL,
  SAFEAPP_URL,
} from "../site/src/lib/analytics.ts";
import { RATTLE_BLOOD_CRM_SNIPPET } from "../site/src/lib/featured-snippets.ts";

const decodeBase64Url = (encoded: string): string => {
  const padded = encoded
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(encoded.length + ((4 - (encoded.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

Deno.test("encodeBase64Url round-trips UTF-8 without padding or URL-unsafe chars", () => {
  const sample = 'render = () => <Card title="Leads → CRM ✓" />';
  const encoded = encodeBase64Url(sample);
  assertMatch(encoded, /^[A-Za-z0-9_-]+$/);
  assertEquals(decodeBase64Url(encoded), sample);
});

Deno.test("SAFEAPP_HANDOFF_URL builds blog CRM handoff URL with valid SafeScript payload", () => {
  const slug = "rattle-blood-and-file-less-programming";
  const url = SAFEAPP_HANDOFF_URL(
    "blog",
    slug,
    RATTLE_BLOOD_CRM_SNIPPET.code,
    RATTLE_BLOOD_CRM_SNIPPET.preset,
  );
  const parsed = new URL(url);
  assertEquals(parsed.origin, "https://app.safescript.cc");
  assertEquals(parsed.searchParams.get("utm_source"), "safescript_site");
  assertEquals(parsed.searchParams.get("utm_medium"), "blog");
  assertEquals(parsed.searchParams.get("utm_campaign"), slug);

  const hashParams = new URLSearchParams(parsed.hash.slice(1));
  assertEquals(hashParams.get("preset"), "crm");
  const encodedCode = hashParams.get("code") ?? "";
  assertMatch(encodedCode, /^[A-Za-z0-9_-]+$/);

  const decoded = decodeBase64Url(encodedCode);
  assertEquals(decoded, RATTLE_BLOOD_CRM_SNIPPET.code);

  const safeAppUnaryFields = new Map([
    ...builtinUnaryFields,
    ["dbQuery", "namespace"],
  ]);
  const program = parse(tokenize(decoded), safeAppUnaryFields);
  assertEquals(
    program.functions.map((fn) => fn.name),
    ["add", "render"],
  );
});

Deno.test("SAFEAPP_HANDOFF_URL omits #code hash when payload exceeds max chars", () => {
  const oversized = "a".repeat(MAX_HANDOFF_CODE_CHARS);
  const url = SAFEAPP_HANDOFF_URL("blog", "oversized-post", oversized, "crm");
  assertEquals(url, SAFEAPP_URL("blog", "oversized-post"));
});

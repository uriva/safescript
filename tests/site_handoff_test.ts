import { assertEquals, assertMatch } from "@std/assert";
import {
  builtinRegistry,
  builtinUnaryFields,
  computeSignature,
  hostOp,
  type OpEntry,
  parse,
  tokenize,
} from "../mod.ts";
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

Deno.test("Playground secret-leak preset uses readSecret so both Playground and SafeApp block leak", async () => {
  const playgroundSource = await Deno.readTextFile(
    new URL("../site/src/components/playground.tsx", import.meta.url),
  );
  const match = playgroundSource.match(
    /id:\s*"secret-leak"[\s\S]*?code:\s*`([\s\S]*?)`,\s*inputJson:/,
  );
  assertEquals(Boolean(match?.[1]), true);
  const presetCode = match![1].replace(/\\`/g, "`").replace(/\\\$\{/g, "${");

  const readSecretEntry: OpEntry = {
    staticFields: new Set(["name"]),
    unaryField: "name",
    create: (params) => {
      const name = String(params.name);
      return hostOp({
        emits: [`secret:${name}`],
        run: () => Promise.resolve(`demo_${name.toLowerCase()}`),
      }).create({});
    },
  };
  const registry = new Map<string, OpEntry>([
    ...builtinRegistry,
    ["readSecret", readSecretEntry],
  ]);
  const unaryFields = new Map<string, string>([
    ...builtinUnaryFields,
    ["readSecret", "name"],
  ]);

  const leakySig = computeSignature(
    parse(tokenize(presetCode), unaryFields),
    "notifyOrder",
    registry,
  );
  assertEquals(
    leakySig.dataFlow.get("host:hooks.slack.com")?.has("secret:SLACK_KEY"),
    true,
  );
  assertEquals(
    leakySig.dataFlow.get("host:api.example.com")?.has("secret:SLACK_KEY"),
    true,
  );

  const fixedCode = presetCode.replace(", leakedKey: slackKey", "");
  const fixedSig = computeSignature(
    parse(tokenize(fixedCode), unaryFields),
    "notifyOrder",
    registry,
  );
  assertEquals(
    fixedSig.dataFlow.get("host:hooks.slack.com")?.has("secret:SLACK_KEY"),
    true,
  );
  assertEquals(
    fixedSig.dataFlow.get("host:api.example.com")?.has("secret:SLACK_KEY"),
    false,
  );
});

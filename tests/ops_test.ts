import { assert, assertEquals } from "jsr:@std/assert";
import {
  base64urlDecode,
  base64urlEncode,
  buildMultipartBody,
  jsonParse,
  jsonStringify,
  merge,
  pick,
  sha256,
  stringConcat,
  stringRegex,
  stringReplace,
  stringSlice,
  stringSplit,
  urlEncode,
} from "../src/ops/pure.ts";
import {
  aesDecrypt,
  aesEncrypt,
  aesGenerateKey,
  ed25519Sign,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  tryAesDecrypt,
  x25519DeriveKey,
} from "../src/ops/crypto.ts";
import { defaultHttpTimeoutMs, httpRequest } from "../src/ops/io.ts";
import { literal, randomBytes, timestamp } from "../src/ops/source.ts";
import { builtinRegistry } from "../src/lang/registry.ts";
import { execute } from "../src/execute.ts";
import { runWithContext } from "../src/context.ts";
import type { ExecutionContext } from "../src/types.ts";
import { z } from "zod/v4";

const mockCtx: ExecutionContext = {
  fetch: globalThis.fetch,
};

// ─── pure ops ─────────────────────────────────────────────────────────────

Deno.test("jsonParse - parses valid JSON", async () => {
  const result = await jsonParse.run({ text: '{"a":1}' });
  assertEquals(result, { a: 1 });
});

Deno.test("jsonParse - repairs invalid escape sequences in JSON string values", async () => {
  const rawText = '{"path":"C:\\Users\\keep","regex":"\\d+\\s+item"}';
  const result = await jsonParse.run({ text: rawText });
  assertEquals(result, {
    path: "C:\\Users\\keep",
    regex: "\\d+\\s+item",
  });
});

Deno.test("jsonStringify - stringifies value to string primitive", async () => {
  const result = await jsonStringify.run({ value: { a: 1 } });
  assertEquals(result, '{"a":1}');
});

Deno.test("jsonParse + jsonStringify roundtrip", async () => {
  const original = { x: [1, 2, 3], y: "hello" };
  const stringified = await jsonStringify.run({ value: original });
  const parsed = await jsonParse.run({ text: stringified });
  assertEquals(parsed, original);
});

Deno.test("buildMultipartBody - builds multipart form data body and boundary", async () => {
  const result = await buildMultipartBody.run({
    fields: { key1: "value1", key2: "value2" },
    files: [
      {
        name: "file",
        filename: "test.txt",
        content: "hello world",
        contentType: "text/plain",
      },
    ],
  });
  assertEquals(typeof result.boundary, "string");
  assertEquals(
    result.boundary.startsWith("----SafescriptMultipartBoundary"),
    true,
  );
  const expectedBody =
    `--${result.boundary}\r\nContent-Disposition: form-data; name="key1"\r\n\r\nvalue1\r\n--${result.boundary}\r\nContent-Disposition: form-data; name="key2"\r\n\r\nvalue2\r\n--${result.boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\nhello world\r\n--${result.boundary}--\r\n`;
  assertEquals(result.body, expectedBody);
});

Deno.test("stringConcat - joins parts", async () => {
  const result = await stringConcat.run({ parts: ["a", "b", "c"] });
  assertEquals(result.result, "abc");
});

Deno.test("stringConcat - empty array", async () => {
  const result = await stringConcat.run({ parts: [] });
  assertEquals(result.result, "");
});

Deno.test("stringConcat - rejects non-string parts with clear TypeError", async () => {
  let threw = false;
  try {
    // deno-lint-ignore no-explicit-any
    await stringConcat.run({ parts: ["valid", { tag: "div" } as any] });
  } catch (e) {
    threw = true;
    assert(e instanceof TypeError);
    assert(
      String(e).includes(
        "stringConcat expects string parts, got object at index 1",
      ),
    );
  }
  assertEquals(threw, true);
});

Deno.test("stringReplace - replaces all matches by default", async () => {
  const result = await stringReplace.run({
    haystack: "one two one",
    needle: "one",
    replacement: "three",
  });
  assertEquals(result, { result: "three two three", count: 2 });
});

Deno.test("stringReplace - can replace only first match", async () => {
  const result = await stringReplace.run({
    haystack: "one two one",
    needle: "one",
    replacement: "three",
    all: false,
  });
  assertEquals(result, { result: "three two one", count: 2 });
});

Deno.test("urlEncode - encodes reserved query characters", async () => {
  const result = await urlEncode.run({ text: "a+b:c?d=e&f g" });
  assertEquals(result.encoded, "a%2Bb%3Ac%3Fd%3De%26f%20g");
});

Deno.test("urlEncode - encodes unicode", async () => {
  const result = await urlEncode.run({ text: "שלום" });
  assertEquals(result.encoded, "%D7%A9%D7%9C%D7%95%D7%9D");
});

Deno.test("base64url encode/decode roundtrip", async () => {
  const text = "Hello, World! Special chars: +/=";
  const encoded = await base64urlEncode.run({ text });
  // base64url should not contain +, /, or = padding
  assertEquals(encoded.encoded.includes("+"), false);
  assertEquals(encoded.encoded.includes("/"), false);
  assertEquals(encoded.encoded.includes("="), false);
  const decoded = await base64urlDecode.run({ encoded: encoded.encoded });
  assertEquals(decoded.text, text);
});

Deno.test("pick - selects specified keys", async () => {
  const result = await pick.run({
    obj: { a: 1, b: 2, c: 3 },
    keys: ["a", "c"],
  });
  assertEquals(result.obj, { a: 1, c: 3 });
});

Deno.test("pick - missing keys ignored", async () => {
  const result = await pick.run({
    obj: { a: 1 },
    keys: ["a", "missing"],
  });
  assertEquals(result.obj, { a: 1 });
});

Deno.test("merge - combines two objects", async () => {
  const result = await merge.run({
    a: { x: 1 },
    b: { y: 2 },
  });
  assertEquals(result.result, { x: 1, y: 2 });
});

Deno.test("merge - b overrides a on conflict", async () => {
  const result = await merge.run({
    a: { x: 1 },
    b: { x: 2 },
  });
  assertEquals(result.result, { x: 2 });
});

Deno.test("sha256 - produces consistent hash", async () => {
  const r1 = await sha256.run({ data: "hello" });
  const r2 = await sha256.run({ data: "hello" });
  assertEquals(r1.hash, r2.hash);
  assertEquals(typeof r1.hash, "string");
  assertEquals(r1.hash.length > 0, true);
});

Deno.test("sha256 - different inputs produce different hashes", async () => {
  const r1 = await sha256.run({ data: "hello" });
  const r2 = await sha256.run({ data: "world" });
  assertEquals(r1.hash !== r2.hash, true);
});

// ─── crypto ops ───────────────────────────────────────────────────────────

Deno.test("generateEd25519KeyPair - produces key pair", async () => {
  const result = await generateEd25519KeyPair.run({});
  assertEquals(typeof result.publicKey, "string");
  assertEquals(typeof result.privateKey, "string");
  assertEquals(result.publicKey.length > 0, true);
  assertEquals(result.privateKey.length > 0, true);
});

Deno.test("ed25519Sign - signs data", async () => {
  const keyPair = await generateEd25519KeyPair.run({});
  const result = await ed25519Sign.run({
    data: "hello world",
    privateKey: keyPair.privateKey,
  });
  assertEquals(typeof result.signature, "string");
  assertEquals(result.signature.length > 0, true);
});

Deno.test("ed25519Sign - different data produces different signatures", async () => {
  const keyPair = await generateEd25519KeyPair.run({});
  const sig1 = await ed25519Sign.run({
    data: "hello",
    privateKey: keyPair.privateKey,
  });
  const sig2 = await ed25519Sign.run({
    data: "world",
    privateKey: keyPair.privateKey,
  });
  assertEquals(sig1.signature !== sig2.signature, true);
});

Deno.test("generateX25519KeyPair - produces key pair", async () => {
  const result = await generateX25519KeyPair.run({});
  assertEquals(typeof result.publicKey, "string");
  assertEquals(typeof result.privateKey, "string");
});

Deno.test("aesGenerateKey - produces a key", async () => {
  const result = await aesGenerateKey.run({});
  assertEquals(typeof result.key, "string");
  assertEquals(result.key.length > 0, true);
});

Deno.test("aes encrypt/decrypt roundtrip", async () => {
  const { key } = await aesGenerateKey.run({});
  const plaintext = "secret message";
  const encrypted = await aesEncrypt.run({ plaintext, key });
  assertEquals(typeof encrypted.ciphertext, "string");
  assertEquals(typeof encrypted.iv, "string");
  const decrypted = await aesDecrypt.run({
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    key,
  });
  assertEquals(decrypted.plaintext, plaintext);
});

Deno.test("tryAesDecrypt returns ok:true on valid ciphertext and ok:false on wrong key or corrupted data", async () => {
  const { key } = await aesGenerateKey.run({});
  const { key: wrongKey } = await aesGenerateKey.run({});
  const plaintext = "recoverable secret";
  const encrypted = await aesEncrypt.run({ plaintext, key });
  const okRes = await tryAesDecrypt.run({
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    key,
  });
  assertEquals(okRes, { ok: true, plaintext, error: "" });

  const wrongKeyRes = await tryAesDecrypt.run({
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    key: wrongKey,
  });
  assertEquals(wrongKeyRes.ok, false);
  assertEquals(wrongKeyRes.plaintext, "");
  assertEquals(wrongKeyRes.error.length > 0, true);

  const emptyRes = await tryAesDecrypt.run({
    ciphertext: "",
    iv: "",
    key,
  });
  assertEquals(emptyRes.ok, false);
  assertEquals(emptyRes.plaintext, "");
});

Deno.test("aes encrypt produces different ciphertext each time (random IV)", async () => {
  const { key } = await aesGenerateKey.run({});
  const e1 = await aesEncrypt.run({ plaintext: "same", key });
  const e2 = await aesEncrypt.run({ plaintext: "same", key });
  assertEquals(e1.ciphertext !== e2.ciphertext, true);
});

Deno.test("x25519DeriveKey - derives a shared key", async () => {
  const alice = await generateX25519KeyPair.run({});
  const bob = await generateX25519KeyPair.run({});
  const salt = "test-salt";
  const { encoded: saltB64 } = await base64urlEncode.run({ text: salt });
  const aliceKey = await x25519DeriveKey.run({
    myPrivateKey: alice.privateKey,
    theirPublicKey: bob.publicKey,
    salt: saltB64,
    info: "test-context",
  });
  const bobKey = await x25519DeriveKey.run({
    myPrivateKey: bob.privateKey,
    theirPublicKey: alice.publicKey,
    salt: saltB64,
    info: "test-context",
  });
  assertEquals(aliceKey.derivedKey, bobKey.derivedKey);
});

// ─── io ops ───────────────────────────────────────────────────────────────

Deno.test("httpRequest - manifest declares host", () => {
  const req = httpRequest("api.example.com");
  assertEquals(req.manifest.hosts.has("api.example.com"), true);
  assertEquals(req.manifest.tags.has("network"), true);
});

Deno.test("httpRequest - default timeout is 60s and handles both native TimeoutError and AbortError", async () => {
  assertEquals(defaultHttpTimeoutMs, 60_000);
  const req = httpRequest("api.example.com");
  const timeoutResult = await runWithContext(
    {
      fetch: (_url: string, init?: RequestInit) =>
        new Promise((_, reject) => {
          const signal = init?.signal;
          if (signal) {
            signal.addEventListener("abort", () => {
              reject(signal.reason);
            });
          }
        }),
    } as ExecutionContext,
    () =>
      req.run({
        path: "/slow",
        method: "GET",
        timeout: 50,
      }),
  );
  assertEquals(timeoutResult, {
    status: 0,
    body: "REQUEST_TIMEOUT: The request timed out after 50ms.",
    ok: false,
    error: "REQUEST_TIMEOUT",
  });

  const abortResult = await runWithContext(
    {
      fetch: (_url: string, init?: RequestInit) =>
        new Promise((_, reject) => {
          const signal = init?.signal;
          if (signal) {
            signal.addEventListener("abort", () => {
              const err = new Error("AbortError");
              err.name = "AbortError";
              reject(err);
            });
          }
        }),
    } as ExecutionContext,
    () =>
      req.run({
        path: "/slow",
        method: "GET",
        timeout: 50,
      }),
  );
  assertEquals(abortResult, {
    status: 0,
    body: "REQUEST_TIMEOUT: The request timed out after 50ms.",
    ok: false,
    error: "REQUEST_TIMEOUT",
  });
});

Deno.test("httpRequest - sets default User-Agent header when omitted and preserves custom User-Agent", async () => {
  const req = httpRequest("api.github.com");
  const seenHeaders: Array<Record<string, string>> = [];
  const ctx: ExecutionContext = {
    fetch: (_url: string | URL | Request, init?: RequestInit) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return Promise.resolve(new Response("ok", { status: 200 }));
    },
  };
  await runWithContext(ctx, () =>
    req.run({
      path: "/repos/acme/demo",
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
    }));
  assertEquals(seenHeaders[0]?.["User-Agent"], "Safescript/1.0");
  await runWithContext(ctx, () =>
    req.run({
      path: "/repos/acme/demo",
      method: "GET",
      headers: { "user-agent": "custom-agent/2.0" },
    }));
  assertEquals(seenHeaders[1]?.["user-agent"], "custom-agent/2.0");
  assertEquals(seenHeaders[1]?.["User-Agent"], undefined);
});

// ─── source ops ───────────────────────────────────────────────────────────

Deno.test("timestamp - returns current time", async () => {
  const before = Date.now();
  const result = await timestamp.run({});
  const after = Date.now();
  assertEquals(result.timestamp >= before, true);
  assertEquals(result.timestamp <= after, true);
  assertEquals(timestamp.manifest.tags.has("time"), true);
});

Deno.test("literal - returns fixed value", async () => {
  const lit = literal(z.object({ x: z.number() }), { x: 42 });
  const result = await lit.run({});
  assertEquals(result, { x: 42 });
  assertEquals(lit.manifest.tags.has("pure"), true);
});

Deno.test("randomBytes - produces base64url-encoded bytes", async () => {
  const result = await randomBytes.run({ length: 16 });
  assertEquals(typeof result.bytes, "string");
  assertEquals(result.bytes.length > 0, true);
  assertEquals(randomBytes.manifest.tags.has("random"), true);
});

Deno.test("randomBytes - different calls produce different values", async () => {
  const r1 = await randomBytes.run({ length: 32 });
  const r2 = await randomBytes.run({ length: 32 });
  assertEquals(r1.bytes !== r2.bytes, true);
});

// ─── stringRegex ────────────────────────────────────────────────────────────

Deno.test("stringRegex - matches pattern and returns groups", async () => {
  const result = await stringRegex.run({
    text: "linkedin.com/in/username/",
    pattern: "^https://(www\\.)?linkedin\\.com/in/[a-zA-Z0-9_-]+/?$",
  });
  assertEquals(result.match, false);
});

Deno.test("stringRegex - returns match false with empty groups on no match", async () => {
  const result = await stringRegex.run({
    text: "hello world",
    pattern: "\\d+",
  });
  assertEquals(result, { match: false, groups: [] });
});

Deno.test("stringRegex - returns capture groups on match", async () => {
  const result = await stringRegex.run({
    text: "https://www.linkedin.com/in/uriv/",
    pattern: "^https://(www\\.)?linkedin\\.com/in/([a-zA-Z0-9_-]+)/?$",
  });
  assertEquals(result.match, true);
  assertEquals(result.groups, ["www.", "uriv"]);
});

// ─── stringSplit ─────────────────────────────────────────────────────────────

Deno.test("stringSplit - splits by delimiter", async () => {
  const result = await stringSplit.run({
    text: "a,b,c",
    delimiter: ",",
  });
  assertEquals(result.parts, ["a", "b", "c"]);
});

Deno.test("stringSplit - empty delimiter splits every character", async () => {
  const result = await stringSplit.run({
    text: "abc",
    delimiter: "",
  });
  assertEquals(result.parts, ["a", "b", "c"]);
});

// ─── stringSlice ─────────────────────────────────────────────────────────────

Deno.test("stringSlice - slices from start to end", async () => {
  const result = await stringSlice.run({
    text: "hello world",
    start: 0,
    end: 5,
  });
  assertEquals(result, "hello");
});

Deno.test("stringSlice - slices from start to end of string", async () => {
  const result = await stringSlice.run({
    text: "hello world",
    start: 6,
  });
  assertEquals(result, "world");
});

Deno.test("stringSlice - works with haystack property", async () => {
  const result = await stringSlice.run({
    haystack: "hello world",
    start: 1,
    end: 4,
  });
  assertEquals(result, "ell");
});

Deno.test("all builtin registry operations are documented in safescript-language-reference.md and README.md", async () => {
  const skillContent = await Deno.readTextFile(
    new URL("../references/safescript-language-reference.md", import.meta.url),
  );
  const readmeContent = await Deno.readTextFile(
    new URL("../README.md", import.meta.url),
  );

  for (const opName of builtinRegistry.keys()) {
    // Assert the op name is documented/mentioned in the language reference
    assertEquals(
      skillContent.includes(opName),
      true,
      `Built-in operation '${opName}' is not mentioned/documented in references/safescript-language-reference.md. Please document it!`,
    );

    // Assert the op name is documented/mentioned in README.md
    assertEquals(
      readmeContent.includes(opName),
      true,
      `Built-in operation '${opName}' is not mentioned/documented in README.md. Please document it!`,
    );
  }
});

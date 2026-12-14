import { assertEquals, assertThrows } from "@std/assert";
import { z } from "zod/v4";
import {
  base64Decode,
  base64DecodedSize,
  base64Encode,
  builtinRegistry,
  builtinUnaryFields,
  bundleProgram,
  computeSignature,
  createGuardOps,
  createHttpHandler,
  createRuntime,
  dateIso,
  hmacSha256,
  hostOp,
  httpRequest,
  interpret,
  op,
  parse,
  parseNumber,
  parseUrl,
  randomBytes,
  secretOp,
  sha256,
  stringRegex,
  stringRegexReplace,
  timingSafeEqual,
  tokenize,
  toPython,
  toTypescript,
  tryJsonParse,
} from "../mod.ts";
import type { ExecutionContext, OpEntry } from "../mod.ts";
import { runWithContext } from "../src/context.ts";

const parseSource = (source: string) =>
  parse(tokenize(source), builtinUnaryFields);

const dummyCtx: ExecutionContext = { fetch: fetch };

Deno.test("sha256 supports hex encoding and preserves default base64url", async () => {
  const hex = await sha256.run({ data: "hello", encoding: "hex" });
  assertEquals(
    hex.hash,
    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  );
  const b64u = await sha256.run({ data: "hello" });
  assertEquals(b64u.hash, "LPJNul-wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ");
});

Deno.test("hmacSha256 supports hex, base64url, and Svix-style base64 keys/sigs", async () => {
  const hex = await hmacSha256.run({ key: "secret", data: "payload" });
  assertEquals(
    hex.signature,
    "b82fcb791acec57859b989b430a826488ce2e479fdf92326bd0a2e8375a42ba4",
  );
  const b64 = await hmacSha256.run({
    key: "secret",
    data: "payload",
    encoding: "base64url",
  });
  assertEquals(b64.signature, "uC_LeRrOxXhZuYm0MKgmSIzi5Hn9-SMmvQoug3WkK6Q");
  const svix = await hmacSha256.run({
    key: btoa("secret"),
    data: "payload",
    encoding: "base64",
    keyEncoding: "base64",
  });
  assertEquals(svix.signature, "uC/LeRrOxXhZuYm0MKgmSIzi5Hn9+SMmvQoug3WkK6Q=");
});

Deno.test("timingSafeEqual compares equal and unequal strings", async () => {
  assertEquals(await timingSafeEqual.run({ a: "abc", b: "abc" }), {
    equal: true,
  });
  assertEquals(await timingSafeEqual.run({ a: "abc", b: "abd" }), {
    equal: false,
  });
  assertEquals(await timingSafeEqual.run({ a: "abc", b: "abcdef" }), {
    equal: false,
  });
});

Deno.test("base64Encode/base64Decode/base64DecodedSize handle unicode and invalid input", async () => {
  const { encoded } = await base64Encode.run({ text: "hello ✓" });
  assertEquals(encoded, "aGVsbG8g4pyT");
  assertEquals(await base64Decode.run({ encoded }), {
    ok: true,
    text: "hello ✓",
    error: "",
  });
  assertEquals(await base64DecodedSize.run({ encoded }), {
    ok: true,
    bytes: 9,
    error: "",
  });
  const bad = await base64Decode.run({ encoded: "!!!" });
  assertEquals(bad.ok, false);
});

Deno.test("tryJsonParse parses valid and reports invalid JSON", async () => {
  assertEquals(await tryJsonParse.run({ text: '{"a":1}' }), {
    ok: true,
    value: { a: 1 },
    error: "",
  });
  const bad = await tryJsonParse.run({ text: "not json" });
  assertEquals(bad.ok, false);
  assertEquals(bad.value, null);
  assertEquals(bad.error.length > 0, true);
});

Deno.test("dateIso formats UTC ISO strings and handles NaN", async () => {
  assertEquals(await dateIso.run({ ms: 0 }), {
    ok: true,
    iso: "1970-01-01T00:00:00.000Z",
    error: "",
  });
  assertEquals((await dateIso.run({ ms: NaN })).ok, false);
});

Deno.test("randomBytes supports hex encoding and tracks env:randomBytes", async () => {
  const { bytes } = await randomBytes.run({ length: 16, encoding: "hex" });
  assertEquals(bytes.length, 32);
  assertEquals(/^[0-9a-f]+$/.test(bytes), true);
  const prog = parseSource(`gen = () => randomBytes({ length: 16, encoding: "hex" }).bytes`);
  const sig = computeSignature(prog, "gen", builtinRegistry);
  assertEquals(sig.envReads.has("randomBytes"), true);
});

Deno.test("httpRequest returns ok:false instead of throwing on network failure", async () => {
  const req = httpRequest("api.example.com");
  const result = await runWithContext(
    {
      fetch: () => Promise.reject(new Error("dns failure")),
    } as ExecutionContext,
    () => req.run({ path: "/", method: "GET" }),
  );
  assertEquals(result, {
    status: 0,
    body: "",
    ok: false,
    error: "dns failure",
  });
});

Deno.test("parseUrl, parseNumber, stringRegex flags, and stringRegexReplace", async () => {
  const u = await parseUrl.run({ url: "https://example.com:8443/hook?x=1" });
  assertEquals(u.ok, true);
  assertEquals(u.protocol, "https:");
  assertEquals(u.hostname, "example.com");
  assertEquals(u.port, "8443");
  assertEquals((await parseUrl.run({ url: "not a url" })).ok, false);

  assertEquals(await parseNumber.run({ text: "42" }), { ok: true, value: 42 });
  assertEquals(await parseNumber.run({ text: "ff", radix: 16 }), {
    ok: true,
    value: 255,
  });
  assertEquals(await parseNumber.run({ text: "12zz", radix: 16 }), {
    ok: false,
    value: 0,
  });

  const re = await stringRegex.run({
    text: "Verify YOUR Email",
    pattern: "verify your email",
    flags: "i",
  });
  assertEquals(re.match, true);

  const rep = await stringRegexReplace.run({
    text: "foo..bar!!",
    pattern: "[^a-z0-9]",
    replacement: "_",
  });
  assertEquals(rep.result, "foo__bar__");
});

Deno.test("order-independent top-level value bindings with cross-references", async () => {
  const prog = parseSource(`
    main = (local: string) => ({
      address: \`\${local}@\${domain}\`,
      day: limits.day,
      monthMs,
      keywords,
      shadowed: shadowTest(99),
    })

    shadowTest = (domain: number) => domain + 1

    dayMs = 24 * 60 * 60 * 1000
    monthMs = 30 * dayMs
    domain = "example.com"
    limits = { day: 20, month: 100 }
    keywords = ["support", "admin"]
  `);
  assertEquals(await interpret(prog, "main", { local: "bot" }, dummyCtx), {
    address: "bot@example.com",
    day: 20,
    monthMs: 2592000000,
    keywords: ["support", "admin"],
    shadowed: 100,
  });
});

Deno.test("top-level bindings reject duplicates, cycles, and non-constant calls", () => {
  assertThrows(
    () => parseSource(`a = 1\na = 2\nmain = () => a`),
    Error,
    "Duplicate top-level binding 'a'",
  );
  assertThrows(
    () => parseSource(`a = b + 1\nb = a + 1\nmain = () => a`),
    Error,
    "Circular top-level binding",
  );
  assertThrows(
    () => parseSource(`a = other()\nother = () => 1\nmain = () => a`),
    Error,
    "must be a pure constant expression",
  );
});

Deno.test("optional chaining (?. and ?.[]) works in interpret and transpilers", async () => {
  const prog = parseSource(`
    main = (obj) => ({
      email: obj?.user?.email ?? "none",
      first: obj?.items?.[0] ?? "empty",
      nested: obj?.missing?.[1]?.name ?? "fallback",
    })
  `);
  assertEquals(
    await interpret(
      prog,
      "main",
      { obj: { user: { email: "a@b.com" }, items: ["x"] } },
      dummyCtx,
    ),
    { email: "a@b.com", first: "x", nested: "fallback" },
  );
  assertEquals(
    await interpret(prog, "main", { obj: null }, dummyCtx),
    { email: "none", first: "empty", nested: "fallback" },
  );
  const ts = toTypescript(prog, "main");
  assertEquals(ts.includes("_getIndex"), true);
  const py = toPython(prog, "main");
  assertEquals(py.includes("_get_index"), true);
});

Deno.test("some, every, find, flatMap, Math.*, Object.entries, Array.isArray", async () => {
  const prog = parseSource(`
    main = (nums, obj, threshold) => ({
      hasBig: some((n) => n > threshold, nums),
      allPos: every((n) => n > 0, nums),
      emptyEvery: every((n) => n > 0, []),
      firstBig: find((n) => n > threshold, nums),
      doubled: flatMap((n) => [n, n * 2], nums),
      floored: Math.floor(1797219696976 / 86400000) * 86400000,
      bounded: Math.max(1, Math.min(10, Math.abs(-5))),
      isArr: Array.isArray(nums),
      notArr: Array.isArray(obj),
      entries: Object.entries(obj),
    })
  `);
  assertEquals(
    await interpret(
      prog,
      "main",
      { nums: [1, 3, 5], obj: { a: 1, b: 2 }, threshold: 4 },
      dummyCtx,
    ),
    {
      hasBig: true,
      allPos: true,
      emptyEvery: true,
      firstBig: 5,
      doubled: [1, 2, 3, 6, 5, 10],
      floored: 1797206400000,
      bounded: 5,
      isArr: true,
      notArr: false,
      entries: [["a", 1], ["b", 2]],
    },
  );
});

Deno.test("bundleProgram isolates module-private helpers and imports constants", async () => {
  const files: Record<string, string> = {
    "/app/shared.ss": `
      defaultLimit = 42
      normalize = (s: string) => s.trim()
      formatShared = (s: string) => normalize(s)
    `,
    "/app/other.ss": `
      normalize = (s: string) => s.toUpperCase()
      formatOther = (s: string) => normalize(s)
    `,
    "/app/main.ss": `
      import { defaultLimit, formatShared } from "./shared.ss"
      import { formatOther } from "./other.ss"
      run = (s: string) => ({
        limit: defaultLimit,
        a: formatShared(s),
        b: formatOther(s),
      })
    `,
  };
  const { program } = await bundleProgram(
    "/app/main.ss",
    (spec, fromPath) => {
      const path = fromPath
        ? new URL(spec, `file://${fromPath}`).pathname
        : spec;
      const source = files[path];
      if (!source) return Promise.reject(new Error(`Missing ${path}`));
      return Promise.resolve({ path, source });
    },
  );
  assertEquals(
    await interpret(program, "run", { s: "  hi  " }, dummyCtx),
    { limit: 42, a: "hi", b: "  HI  " },
  );
});

Deno.test("bundleProgram supports cross-module derived constants and trailing commas", async () => {
  const files: Record<string, string> = {
    "/app/base.ss": `
      dayMs = 24 * 60 * 60 * 1000
      double = (n: number) => n * 2
    `,
    "/app/main.ss": `
      import {
        dayMs,
        double,
      } from "./base.ss"
      weekMs = 7 * dayMs
      run = () => ({
        weekMs,
        doubled: double(3),
      })
    `,
  };
  const { program } = await bundleProgram(
    "/app/main.ss",
    (spec, fromPath) => {
      const path = fromPath
        ? new URL(spec, `file://${fromPath}`).pathname
        : spec;
      return Promise.resolve({ path, source: files[path] });
    },
  );
  assertEquals(await interpret(program, "run", {}, dummyCtx), {
    weekMs: 604800000,
    doubled: 6,
  });
});

Deno.test("Signature.effects captures emits from void host op calls", () => {
  const dbWrite = op({
    input: z.object({ id: z.string() }),
    output: z.object({ ok: z.literal(true) }),
    tags: ["pure"],
    emits: ["db:write"],
    resources: { memoryBytes: 128, runtimeMs: 1, diskBytes: 0 },
    run: () => Promise.resolve({ ok: true as const }),
  });
  const reg = new Map<string, OpEntry>([
    ...builtinRegistry.entries(),
    ["dbWrite", { staticFields: new Set(), unaryField: null, create: () => dbWrite }],
  ]);
  const prog = parseSource(`
    writer = (id: string) => {
      dbWrite({ id, })
      return { saved: true }
    }
    reader = (id: string) => ({ id })
  `);
  const wSig = computeSignature(prog, "writer", reg);
  const rSig = computeSignature(prog, "reader", reg);
  assertEquals(wSig.effects.has("db:write"), true);
  assertEquals(rSig.effects.has("db:write"), false);
});

Deno.test("contextual keywords (from, hash, perms) and void map statements work everywhere", async () => {
  const seen: string[] = [];
  const logOp = op({
    input: z.object({ item: z.string() }),
    output: z.object({ ok: z.literal(true) }),
    tags: ["pure"],
    emits: ["log:write"],
    resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
    run: ({ item }) => {
      seen.push(item);
      return Promise.resolve({ ok: true as const });
    },
  });
  const reg = new Map<string, OpEntry>([
    ...builtinRegistry.entries(),
    ["logItem", { staticFields: new Set(), unaryField: "item", create: () => logOp }],
  ]);
  const prog = parse(
    tokenize(`
      format = (from: string, items: string[]) => {
        hash = sha256({ data: from, encoding: "hex" }).hash
        perms = "read"
        map((x) => logItem(x), items)
        return { from, hash, perms }
      }
    `),
    new Map([...builtinUnaryFields.entries(), ["logItem", "item"]]),
  );
  const res = await interpret(
    prog,
    "format",
    { from: "alice@example.com", items: ["a", "b"] },
    dummyCtx,
    reg,
  );
  assertEquals(seen, ["a", "b"]);
  assertEquals((res as { from: string; perms: string }).from, "alice@example.com");
  assertEquals((res as { from: string; perms: string }).perms, "read");
  const sig = computeSignature(prog, "format", reg);
  assertEquals(sig.effects.has("log:write"), true);
  // Python transpilation escapes `from` safely
  const py = toPython(prog, "format");
  assertEquals(py.includes("_ss_from"), true);
});

Deno.test("Signature.explicitDataFlow separates direct data flow from 1-bit PC control-flow taint", () => {
  const secretReader = op({
    input: z.object({}),
    output: z.object({ value: z.string() }),
    tags: ["pure"],
    emits: ["secret:HOOK_KEY"],
    resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
    run: () => Promise.resolve({ value: "top-secret" }),
  });
  const reg = new Map<string, OpEntry>([
    ...builtinRegistry.entries(),
    ["readHookKey", { staticFields: new Set(), unaryField: null, create: () => secretReader }],
  ]);
  const prog = parseSource(`
    handle = (sig: string, body: string) => {
      sec = readHookKey().value
      expected = hmacSha256({ key: sec, data: body }).signature
      if !timingSafeEqual(sig, expected).equal {
        return { ok: false }
      }
      httpRequest({ host: "api.example.com", method: "POST", path: "/ok", body })
      return { ok: true }
    }
  `);
  const s = computeSignature(prog, "handle", reg);
  // Full non-interference dataFlow includes 1-bit PC taint from the auth branch
  assertEquals(s.dataFlow.get("host:api.example.com")?.has("secret:HOOK_KEY"), true);
  // explicitDataFlow proves the secret itself is NEVER transmitted to the host or returned!
  assertEquals(s.explicitDataFlow.get("host:api.example.com")?.has("secret:HOOK_KEY") ?? false, false);
  assertEquals(s.explicitDataFlow.get("return")?.has("secret:HOOK_KEY") ?? false, false);
});

Deno.test("ExecutionContext.hostHeaders injects auth strictly for exact declared host", async () => {
  const seenHeaders: Array<{ url: string; auth: string | null }> = [];
  const mockFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    seenHeaders.push({ url: String(input), auth: h.get("authorization") });
    return Promise.resolve(new Response("ok", { status: 200 }));
  }) as typeof fetch;

  const prog = parseSource(`
    callBoth = () => {
      a = httpRequest({ host: "api.resend.com", path: "/emails", headers: { Authorization: "spoof" } })
      b = httpRequest({ host: "other.example.com", path: "/ping" })
      c = httpRequest({ host: "api.resend.com", subdomain: "evil", path: "/x" })
      return { a: a.status, b: b.status, c: c.status }
    }
  `);
  await interpret(prog, "callBoth", {}, {
    fetch: mockFetch,
    hostHeaders: { "api.resend.com": { Authorization: "Bearer real-secret" } },
  });
  assertEquals(seenHeaders, [
    { url: "https://api.resend.com/emails", auth: "Bearer real-secret" },
    { url: "https://other.example.com/ping", auth: null },
    { url: "https://evil.api.resend.com/x", auth: null },
  ]);
});

Deno.test("createRuntime, hostOp, secretOp, createGuardOps, and createHttpHandler", async () => {
  const guards = createGuardOps();
  const files: Record<string, string> = {
    "/app/routes.ss": `
      routes = () => [
        { method: "POST", path: "/items/:id", module: "handlers.ss", fn: "create", auth: "token", lock: "item:{id}", hosts: ["api.example.com"], secrets: ["SIGNING_KEY"] },
        { method: "GET", path: "/items/:id", module: "handlers.ss", fn: "read", auth: "none", readOnly: true },
      ]
    `,
    "/app/auth.ss": `
      authorize = (headers) => {
        if headers["x-token"] != "ok" {
          return { ok: false, status: 401, body: { error: "unauthorized" } }
        }
        return { ok: true, context: { caller: "admin" } }
      }
    `,
    "/app/handlers.ss": `
      create = (params, body, caller) => {
        sec = getSecret("SIGNING_KEY").value
        sig = hmacSha256({ key: sec, data: params.id }).signature
        fresh = markReplay({ eventKey: params.id, ttlMs: 60000 }).fresh
        if !fresh { return { status: 409, body: { error: "replay" } } }
        saveItem({ id: params.id, value: body?.name ?? "" })
        httpRequest({ host: "api.example.com", method: "POST", path: "/notify", body: params.id })
        return { status: 201, body: { id: params.id, caller, sigLen: sig.length } }
      }
      read = (params) => ({ status: 200, body: { id: params.id } })
    `,
  };
  const saved: Array<{ id: string; value: string }> = [];
  const runtime = createRuntime({
    loadSource: (spec, fromPath) => {
      const path = fromPath
        ? new URL(spec, `file://${fromPath}`).pathname
        : `/app/${spec}`;
      return Promise.resolve({ path, source: files[path] });
    },
    ops: {
      ...guards.ops,
      getSecret: secretOp(["SIGNING_KEY"], (k) => k === "SIGNING_KEY" ? "s3cr3t" : undefined),
      saveItem: hostOp({
        emits: ["db:write"],
        run: (row: { id: string; value: string }) => {
          saved.push(row);
          return Promise.resolve({ ok: true });
        },
      }),
    },
    getFetch: () =>
      (() => Promise.resolve(new Response("ok", { status: 200 }))) as typeof fetch,
  });

  const { handleRequest, verifyPolicies } = createHttpHandler({
    runtime,
    routesModule: { module: "routes.ss" },
    authModule: { module: "auth.ss" },
    withLock: guards.withKeyedLock,
    healthPath: "/health",
  });

  const checks = await verifyPolicies();
  assertEquals(checks.map((c) => c.violations), [[], []]);

  const health = await handleRequest(new Request("http://localhost/health"));
  assertEquals(health.status, 200);

  const unauth = await handleRequest(
    new Request("http://localhost/items/42", { method: "POST", body: "{}" }),
  );
  assertEquals(unauth.status, 401);

  const created = await handleRequest(
    new Request("http://localhost/items/42", {
      method: "POST",
      headers: { "x-token": "ok", "content-type": "application/json" },
      body: JSON.stringify({ name: "widget" }),
    }),
  );
  assertEquals(created.status, 201);
  assertEquals(await created.json(), { id: "42", caller: "admin", sigLen: 64 });
  assertEquals(saved, [{ id: "42", value: "widget" }]);

  const replay = await handleRequest(
    new Request("http://localhost/items/42", {
      method: "POST",
      headers: { "x-token": "ok" },
      body: "{}",
    }),
  );
  assertEquals(replay.status, 409);

  const got = await handleRequest(new Request("http://localhost/items/42"));
  assertEquals(got.status, 200);
  assertEquals(await got.json(), { id: "42" });
});

Deno.test("computed object keys, Object.values/fromEntries, sortBy, reverse, range, Math.pow, and indexed map/filter", async () => {
  const prog = parseSource(`
    main = (items, dynKey) => {
      indexed = map((x, i) => ({ name: x.name, score: x.score, idx: i }), items)
      evenOnly = filter((x, i) => i % 2 == 0, indexed)
      sorted = sortBy((x) => [-x.score, x.name], filter((x) => x.score > 0, indexed))
      byKey = reduce((acc, x) => ({ ...acc, [x.name]: x.score }), { [dynKey]: 99 }, items)
      rebuilt = Object.fromEntries(map((e) => [e[0], e[1] * 2], Object.entries(byKey)))
      return {
        evenCount: evenOnly.length,
        sortedNames: map((x) => x.name, sorted),
        rev: [1, 2, 3].reverse(),
        rng1: range(4),
        rng2: range(2, 5),
        pow: Math.pow(10, 3),
        vals: Object.values(byKey),
        rebuilt,
      }
    }
  `);
  const items = [
    { name: "b", score: 10 },
    { name: "a", score: 10 },
    { name: "c", score: 25 },
    { name: "z", score: 0 },
  ];
  const res = await interpret(prog, "main", { items, dynKey: "init" }, dummyCtx);
  assertEquals(res, {
    evenCount: 2,
    sortedNames: ["c", "a", "b"],
    rev: [3, 2, 1],
    rng1: [0, 1, 2, 3],
    rng2: [2, 3, 4],
    pow: 1000,
    vals: [99, 10, 10, 25, 0],
    rebuilt: { init: 198, b: 20, a: 20, c: 50, z: 0 },
  });
  // Verify transpilers emit valid code referencing the new ops
  const ts = toTypescript(prog, "main");
  assertEquals(ts.includes("arraySortBy"), true);
  assertEquals(ts.includes("objectFromEntries"), true);
  const py = toPython(prog, "main");
  assertEquals(py.includes("_op_array_sort_by"), true);
  assertEquals(py.includes("_op_object_from_entries"), true);
});

Deno.test("wildcard '_' param, trailing commas everywhere, and returning-if local scoping", async () => {
  const prog = parseSource(`
    helper = (
      a: number,
      b: number,
    ) => a + b

    main = (xs: number[]) => {
      if xs.length == 1 {
        item = xs[0]
        return [item]
      }
      zeros = map((_) => 0, range(2),)
      evens = filter((_, idx) => idx % 2 == 0, xs,)
      doubled = map((n) => {
        item = helper(
          n,
          n,
        )
        return item
      }, evens,)
      return [...zeros, ...doubled]
    }
  `);
  assertEquals(await interpret(prog, "main", { xs: [7] }, dummyCtx), [7]);
  assertEquals(await interpret(prog, "main", { xs: [1, 2, 3, 4] }, dummyCtx), [
    0,
    0,
    2,
    6,
  ]);
});

Deno.test("createHttpHandler supports text responses, cors, defaultHeaders, origin, jsonError, and notFound", async () => {
  const files: Record<string, string> = {
    "/app/routes.ss": `
      routes = () => [
        { method: "GET", path: "/csv", module: "h.ss", fn: "csv", readOnly: true },
        { method: "POST", path: "/echo", module: "h.ss", fn: "echo" },
      ]
    `,
    "/app/h.ss": `
      csv = (origin) => ({
        status: 200,
        headers: { "Content-Type": "text/csv; charset=utf-8" },
        text: \`origin,\${origin}\\n\`,
      })
      echo = (body, jsonError) => jsonError
        ? { status: 400, body: { code: "invalid_json" } }
        : { status: 200, body: { got: body } }
    `,
  };
  const runtime = createRuntime({
    loadSource: (spec) =>
      Promise.resolve({ path: `/app/${spec}`, source: files[`/app/${spec}`] }),
  });
  const { handleRequest } = createHttpHandler({
    runtime,
    routesModule: { module: "routes.ss" },
    cors: true,
    defaultHeaders: (_req, url) => ({ "X-Origin": url.origin }),
    notFound: () => new Response("custom 404", { status: 404 }),
  });

  const opt = await handleRequest(
    new Request("https://demo.test/csv", { method: "OPTIONS" }),
  );
  assertEquals(opt.status, 204);
  assertEquals(opt.headers.get("Access-Control-Allow-Origin"), "*");

  const csvRes = await handleRequest(new Request("https://demo.test/csv"));
  assertEquals(csvRes.status, 200);
  assertEquals(csvRes.headers.get("Content-Type"), "text/csv; charset=utf-8");
  assertEquals(csvRes.headers.get("X-Origin"), "https://demo.test");
  assertEquals(await csvRes.text(), "origin,https://demo.test\n");

  const badJson = await handleRequest(
    new Request("https://demo.test/echo", { method: "POST", body: "{bad" }),
  );
  assertEquals(badJson.status, 400);
  assertEquals(await badJson.json(), { code: "invalid_json" });

  const nf = await handleRequest(new Request("https://demo.test/missing"));
  assertEquals(nf.status, 404);
  assertEquals(nf.headers.get("X-Origin"), "https://demo.test");
  assertEquals(await nf.text(), "custom 404");
});

Deno.test("array & object destructuring in assignments and parameters (interpret + transpilers)", async () => {
  const prog = parseSource(`
    formatUser = ({ id, name: displayName }, [tag, weight]) => \`\${id}:\${displayName}:\${tag}=\${weight}\`

    main = (users, rates) => {
      [first, second] = users
      { name } = first
      { id: secondId } = second
      scaled = Object.fromEntries(map(([k, v]) => [k, v * 2], Object.entries(rates)))
      total = reduce((acc, [_, v]) => acc + v, 0, Object.entries(rates))
      labels = map(({ id, name: n }, i) => \`\${i}-\${id}-\${n}\`, users)
      return {
        name,
        secondId,
        scaled,
        total,
        labels,
        formatted: formatUser(first, ["vip", 3]),
      }
    }
  `);
  const users = [
    { id: "u1", name: "Alice" },
    { id: "u2", name: "Bob" },
  ];
  const rates = { USD: 1, EUR: 2 };
  const res = await interpret(prog, "main", { users, rates }, dummyCtx);
  assertEquals(res, {
    name: "Alice",
    secondId: "u2",
    scaled: { USD: 2, EUR: 4 },
    total: 3,
    labels: ["0-u1-Alice", "1-u2-Bob"],
    formatted: "u1:Alice:vip=3",
  });
  const ts = toTypescript(prog, "main");
  assertEquals(ts.includes("dparam0"), true);
  const py = toPython(prog, "main");
  assertEquals(py.includes("dparam0"), true);
});

Deno.test("bundleProgram attributes syntax errors with module file path", async () => {
  const files: Record<string, string> = {
    "/app/bad.ss": `broken = (x) => x +`,
    "/app/main.ss": `import { broken } from "./bad.ss"\nrun = () => broken(1)`,
  };
  let errMsg = "";
  try {
    await bundleProgram("/app/main.ss", (spec, fromPath) => {
      const path = fromPath
        ? new URL(spec, `file://${fromPath}`).pathname
        : spec;
      return Promise.resolve({ path, source: files[path] });
    });
  } catch (e) {
    errMsg = (e as Error).message;
  }
  assertEquals(errMsg.startsWith("/app/bad.ss:"), true);
});

Deno.test("createHttpHandler declarative bodySchema validates and trims request bodies", async () => {
  const files: Record<string, string> = {
    "/app/routes.ss": `
      routes = () => [
        {
          method: "POST",
          path: "/groups",
          module: "h.ss",
          fn: "create",
          bodySchema: {
            name: { type: "string", trim: true, min: 1, max: 50, required: true },
            currency: { type: "string", trim: true, pattern: "^[A-Z]{3}$" },
            amount: { type: "number", positive: true },
            mode: { enum: ["a", "b"] },
          },
        },
      ]
    `,
    "/app/h.ss": `
      create = (body) => ({ status: 201, body })
    `,
  };
  const runtime = createRuntime({
    loadSource: (spec) =>
      Promise.resolve({ path: `/app/${spec}`, source: files[`/app/${spec}`] }),
  });
  const { handleRequest } = createHttpHandler({
    runtime,
    routesModule: { module: "routes.ss" },
  });

  const missing = await handleRequest(
    new Request("http://localhost/groups", { method: "POST", body: "{}" }),
  );
  assertEquals(missing.status, 400);
  assertEquals((await missing.json()).error.code, "validation_error");

  const badEnum = await handleRequest(
    new Request("http://localhost/groups", {
      method: "POST",
      body: JSON.stringify({ name: "Trip", mode: "c" }),
    }),
  );
  assertEquals(badEnum.status, 400);

  const ok = await handleRequest(
    new Request("http://localhost/groups", {
      method: "POST",
      body: JSON.stringify({
        name: "  Tokyo  ",
        currency: "JPY",
        amount: 100,
        mode: "a",
      }),
    }),
  );
  assertEquals(ok.status, 201);
  assertEquals(await ok.json(), {
    name: "Tokyo",
    currency: "JPY",
    amount: 100,
    mode: "a",
  });
});

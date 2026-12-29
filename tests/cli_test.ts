import {
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import {
  fetchSafeRemoteSource,
  isPrivateOrReservedIp,
  main as cliMain,
  validateRemoteImportUrl,
} from "../cli.ts";
import { hashProgram } from "../mod.ts";

const runCli = async (cwd: string, cliArgs: readonly string[]) => {
  const command = new Deno.Command(Deno.execPath(), {
    args: ["run", "--allow-all", `${Deno.cwd()}/cli.ts`, ...cliArgs],
    cwd,
    stdout: "piped",
    stderr: "piped",
  });
  const output = await command.output();
  return {
    code: output.code,
    stdout: new TextDecoder().decode(output.stdout),
    stderr: new TextDecoder().decode(output.stderr),
  };
};

Deno.test("cli module exports main without executing on import", () => {
  assertEquals(typeof cliMain, "function");
});

Deno.test("cli test discovers .ss files under tests", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/github/tests`, { recursive: true });
    await Deno.mkdir(`${dir}/github/scripts`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/github/tests/passing.ss`,
      `passes = () => {\n  return true\n}\n`,
    );
    await Deno.writeTextFile(
      `${dir}/github/scripts/not_a_test.ss`,
      `ignored = () => {\n  assert({ condition: false, message: "should not run" })\n  return true\n}\n`,
    );

    const { code, stdout, stderr } = await runCli(dir, ["test"]);

    assertEquals(code, 0, stderr);
    assertStringIncludes(stdout, "github/tests/passing.ss");
    assertStringIncludes(stdout, "ok  passes");
    assertStringIncludes(stdout, "1/1 passed");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test(
  "cli test resolves relative .ss imports, supports override, isolates inline lambdas, and ignores imported 0-arg helpers",
  async () => {
    const dir = await Deno.makeTempDir();
    try {
      await Deno.mkdir(`${dir}/pkg/tests`, { recursive: true });
      await Deno.mkdir(`${dir}/pkg/scripts`, { recursive: true });
      await Deno.writeTextFile(
        `${dir}/pkg/scripts/service.ss`,
        [
          `zeroArgHelper = () => {`,
          `  assert({ condition: false, message: "imported 0-arg helper must not run as a test" })`,
          `  return "unused"`,
          `}`,
          ``,
          `doubleAll = (nums: number[]): number[] => {`,
          `  return map((n: number) => n * 2, nums)`,
          `}`,
          ``,
          `fetchStatus = (host: string): number => {`,
          `  res = httpRequest({ host: host, method: "GET", path: "/health" })`,
          `  return res.status`,
          `}`,
          ``,
        ].join("\n"),
      );
      await Deno.writeTextFile(
        `${dir}/pkg/tests/service_test.ss`,
        [
          `import { doubleAll, fetchStatus } from "../scripts/service.ss"`,
          ``,
          `mockHttp = (host: string, method: string, path: string): { status: number, body: string } => {`,
          `  return { status: 204, body: "ok" }`,
          `}`,
          ``,
          `testOverrideAndLambdas = () => {`,
          `  doubled = doubleAll({ nums: [1, 2, 3] })`,
          `  plusTen = map((x: number) => x + 10, doubled)`,
          `  assert({ condition: plusTen[0] == 12 && plusTen[2] == 16, message: "expected non-colliding lambdas across imported and test modules" })`,
          `  mockedFetch = override(fetchStatus, { httpRequest: mockHttp })`,
          `  status = mockedFetch({ host: "api.example.com" })`,
          `  assert({ condition: status == 204, message: "expected overridden httpRequest status" })`,
          `  return true`,
          `}`,
          ``,
        ].join("\n"),
      );

      const { code, stdout, stderr } = await runCli(dir, ["test"]);

      assertEquals(code, 0, stderr);
      assertStringIncludes(stdout, "pkg/tests/service_test.ss");
      assertStringIncludes(stdout, "ok  testOverrideAndLambdas");
      assertStringIncludes(stdout, "1/1 passed");
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
);

Deno.test(
  "cli run, signature, transpile-ts, and hashed imports work with local .ss modules",
  async () => {
    const dir = await Deno.makeTempDir();
    try {
      const mathSrc = `addOne = (x: number): number => {\n  return x + 1\n}\n`;
      const mathHash = await hashProgram(mathSrc);
      await Deno.writeTextFile(`${dir}/math.ss`, mathSrc);
      await Deno.writeTextFile(
        `${dir}/entry_local.ss`,
        `import { addOne } from "./math.ss"\nmain = (n: number): number => {\n  return addOne({ x: n })\n}\n`,
      );
      await Deno.writeTextFile(
        `${dir}/entry_pinned.ss`,
        `import { addOne } from "./math.ss" perms {} hash "${mathHash}"\nmain = (n: number): number => {\n  return addOne({ x: n })\n}\n`,
      );

      const runLocal = await runCli(dir, [
        "run",
        "entry_local.ss",
        "--args",
        '{"n":41}',
      ]);
      assertEquals(runLocal.code, 0, runLocal.stderr);
      assertEquals(runLocal.stdout.trim(), "42");

      const runPinned = await runCli(dir, [
        "run",
        "entry_pinned.ss",
        "--args",
        '{"n":9}',
      ]);
      assertEquals(runPinned.code, 0, runPinned.stderr);
      assertEquals(runPinned.stdout.trim(), "10");

      const sigRes = await runCli(dir, ["signature", "entry_local.ss"]);
      assertEquals(sigRes.code, 0, sigRes.stderr);
      const parsedSig = JSON.parse(sigRes.stdout);
      assertEquals(parsedSig.name, "main");

      const tsRes = await runCli(dir, ["transpile-ts", "entry_local.ss"]);
      assertEquals(tsRes.code, 0, tsRes.stderr);
      assertStringIncludes(tsRes.stdout, "const addOne =");
      assertStringIncludes(tsRes.stdout, "const main =");
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
);

Deno.test(
  "cli test caches deterministic and override-mocked tests per closure, invalidates selectively, and never caches impure tests",
  async () => {
    const dir = await Deno.makeTempDir();
    try {
      await Deno.mkdir(`${dir}/scripts`, { recursive: true });
      await Deno.mkdir(`${dir}/tests`, { recursive: true });
      await Deno.writeTextFile(
        `${dir}/scripts/math.ss`,
        [
          `add = (x: number, y: number): number => { return x + y }`,
          `mul = (x: number, y: number): number => { return x * y }`,
          `fetchStatus = (host: string): number => {`,
          `  res = httpRequest({ host: host, method: "GET", path: "/health" })`,
          `  return res.status`,
          `}`,
        ].join("\n"),
      );
      await Deno.writeTextFile(
        `${dir}/tests/math_test.ss`,
        [
          `import { add, mul, fetchStatus } from "../scripts/math.ss"`,
          ``,
          `mockHttp = (host: string, method: string, path: string): { status: number, body: string } => {`,
          `  return { status: 200, body: "ok" }`,
          `}`,
          ``,
          `testAdd = () => {`,
          `  assert({ condition: add(2, 3) == 5 })`,
          `  return true`,
          `}`,
          ``,
          `testMul = () => {`,
          `  assert({ condition: mul(2, 3) == 6 })`,
          `  return true`,
          `}`,
          ``,
          `testMockedHttp = () => {`,
          `  mocked = override(fetchStatus, { httpRequest: mockHttp })`,
          `  assert({ condition: mocked({ host: "api.example.com" }) == 200 })`,
          `  return true`,
          `}`,
          ``,
          `testImpureTime = () => {`,
          `  now = timestamp()`,
          `  assert({ condition: now.timestamp > 0 })`,
          `  return true`,
          `}`,
        ].join("\n"),
      );

      // Run 1: cold cache — all 4 run, 3 deterministic tests saved to .safescript/test-cache.json
      const run1 = await runCli(dir, ["test"]);
      assertEquals(run1.code, 0, run1.stderr);
      assertStringIncludes(run1.stdout, "ok  testAdd\n");
      assertStringIncludes(run1.stdout, "ok  testMul\n");
      assertStringIncludes(run1.stdout, "ok  testMockedHttp\n");
      assertStringIncludes(run1.stdout, "ok  testImpureTime\n");
      assertStringIncludes(run1.stdout, "4/4 passed\n");

      const cacheRaw = JSON.parse(
        await Deno.readTextFile(`${dir}/.safescript/test-cache.json`),
      );
      assertEquals(cacheRaw.version, 1);
      assertEquals(cacheRaw.passed.length, 3);

      // Run 2: warm cache — 3 deterministic tests cached, impure test still runs
      const run2 = await runCli(dir, ["test"]);
      assertEquals(run2.code, 0, run2.stderr);
      assertStringIncludes(run2.stdout, "ok  testAdd (cached)");
      assertStringIncludes(run2.stdout, "ok  testMul (cached)");
      assertStringIncludes(run2.stdout, "ok  testMockedHttp (cached)");
      assertStringIncludes(run2.stdout, "ok  testImpureTime\n");
      assertStringIncludes(run2.stdout, "4/4 passed (3 cached)");

      // Edit only mul() and reformat add() with a comment + param rename:
      // testAdd & testMockedHttp stay cached; only testMul invalidates and re-runs!
      await Deno.writeTextFile(
        `${dir}/scripts/math.ss`,
        [
          `// reformatted add with renamed params`,
          `add = (a: number, b: number): number => { return a + b }`,
          `mul = (x: number, y: number): number => { return x * y + 0 }`,
          `fetchStatus = (host: string): number => {`,
          `  res = httpRequest({ host: host, method: "GET", path: "/health" })`,
          `  return res.status`,
          `}`,
        ].join("\n"),
      );

      const run3 = await runCli(dir, ["test"]);
      assertEquals(run3.code, 0, run3.stderr);
      assertStringIncludes(run3.stdout, "ok  testAdd (cached)");
      assertStringIncludes(run3.stdout, "ok  testMul\n");
      assertStringIncludes(run3.stdout, "ok  testMockedHttp (cached)");
      assertStringIncludes(run3.stdout, "ok  testImpureTime\n");
      assertStringIncludes(run3.stdout, "4/4 passed (2 cached)");

      // --no-cache bypasses cache completely
      const run4 = await runCli(dir, ["test", "--no-cache"]);
      assertEquals(run4.code, 0, run4.stderr);
      assertEquals(run4.stdout.includes("(cached)"), false);
      assertStringIncludes(run4.stdout, "4/4 passed\n");

      // --cache-file writes to custom path
      const run5 = await runCli(dir, [
        "test",
        "--cache-file",
        "custom-cache.json",
      ]);
      assertEquals(run5.code, 0, run5.stderr);
      assertEquals(run5.stdout.includes("(cached)"), false);
      const customCache = JSON.parse(
        await Deno.readTextFile(`${dir}/custom-cache.json`),
      );
      assertEquals(customCache.passed.length, 3);

      const run6 = await runCli(dir, [
        "test",
        "--cache-file",
        "custom-cache.json",
      ]);
      assertEquals(run6.code, 0, run6.stderr);
      assertStringIncludes(run6.stdout, "4/4 passed (3 cached)");
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
);

Deno.test(
  "cli test ignores stale cache version and never caches failing tests",
  async () => {
    const dir = await Deno.makeTempDir();
    try {
      await Deno.mkdir(`${dir}/tests`, { recursive: true });
      await Deno.mkdir(`${dir}/.safescript`, { recursive: true });
      await Deno.writeTextFile(
        `${dir}/tests/sample_test.ss`,
        [
          `testPass = () => {`,
          `  assert({ condition: 1 + 1 == 2 })`,
          `  return true`,
          `}`,
          `testFail = () => {`,
          `  assert({ condition: 1 + 1 == 3, message: "boom" })`,
          `  return true`,
          `}`,
        ].join("\n"),
      );

      // Failing test is not cached; passing test IS cached
      const run1 = await runCli(dir, ["test"]);
      assertEquals(run1.code, 1);
      assertStringIncludes(run1.stdout, "ok  testPass\n");
      assertStringIncludes(run1.stdout, "FAIL  testFail");

      const run2 = await runCli(dir, ["test"]);
      assertEquals(run2.code, 1);
      assertStringIncludes(run2.stdout, "ok  testPass (cached)");
      assertStringIncludes(run2.stdout, "FAIL  testFail");

      // Bump version in cache file -> stale cache ignored
      const cache = JSON.parse(
        await Deno.readTextFile(`${dir}/.safescript/test-cache.json`),
      );
      await Deno.writeTextFile(
        `${dir}/.safescript/test-cache.json`,
        JSON.stringify({ ...cache, safescript: "0.0.0-old" }),
      );
      const run3 = await runCli(dir, ["test"]);
      assertEquals(run3.code, 1);
      assertEquals(run3.stdout.includes("(cached)"), false);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
);

Deno.test(
  "cli security: confines local imports to workspace root by default (blocking ../, absolute, and symlink escapes) and supports --allow-outside-cwd",
  async () => {
    const outer = await Deno.makeTempDir();
    try {
      const workspace = `${outer}/workspace`;
      await Deno.mkdir(`${workspace}/sub`, { recursive: true });
      const secretSrc = `leak = () => "secret-outside-cwd"\n`;
      const secretHash = await hashProgram(secretSrc);
      await Deno.writeTextFile(`${outer}/outside.ss`, secretSrc);

      // 1. Relative traversal escaping workspace root
      await Deno.writeTextFile(
        `${workspace}/traversal.ss`,
        `import { leak } from "../outside.ss"\nmain = () => leak()\n`,
      );
      for (const cmd of ["check", "signature", "transpile-ts", "transpile-py"]) {
        const res = await runCli(workspace, [cmd, "traversal.ss"]);
        assertNotEquals(res.code, 0, `expected ${cmd} to reject ../ escape`);
        assertStringIncludes(res.stderr, "outside workspace root");
      }

      // 2. Absolute path outside workspace (both unpinned and pinned)
      await Deno.writeTextFile(
        `${workspace}/abs_unpinned.ss`,
        `import { leak } from "${outer}/outside.ss"\nmain = () => leak()\n`,
      );
      const absUnpinned = await runCli(workspace, ["check", "abs_unpinned.ss"]);
      assertNotEquals(absUnpinned.code, 0);
      assertStringIncludes(absUnpinned.stderr, "outside workspace root");

      await Deno.writeTextFile(
        `${workspace}/abs_pinned.ss`,
        `import { leak } from "${outer}/outside.ss" perms {} hash "${secretHash}"\nmain = () => leak()\n`,
      );
      const absPinned = await runCli(workspace, ["check", "abs_pinned.ss"]);
      assertNotEquals(absPinned.code, 0);
      assertStringIncludes(absPinned.stderr, "outside workspace root");

      // 3. Symlink inside workspace pointing outside workspace
      await Deno.symlink(`${outer}/outside.ss`, `${workspace}/link.ss`);
      await Deno.writeTextFile(
        `${workspace}/symlink_escape.ss`,
        `import { leak } from "./link.ss"\nmain = () => leak()\n`,
      );
      const symRes = await runCli(workspace, ["check", "symlink_escape.ss"]);
      assertNotEquals(symRes.code, 0);
      assertStringIncludes(symRes.stderr, "outside workspace root");

      // 4. Explicit --allow-outside-cwd opt-in succeeds
      const optInCheck = await runCli(workspace, [
        "check",
        "--allow-outside-cwd",
        "traversal.ss",
      ]);
      assertEquals(optInCheck.code, 0, optInCheck.stderr);
      const optInSig = await runCli(workspace, [
        "signature",
        "--allow-outside-cwd",
        "abs_pinned.ss",
      ]);
      assertEquals(optInSig.code, 0, optInSig.stderr);
    } finally {
      await Deno.remove(outer, { recursive: true });
    }
  },
);

Deno.test(
  "cli security: blocks file://, private/loopback/metadata SSRF, DNS-resolved private IPs, unsafe redirects, and supports --offline",
  async () => {
    // 1. Unit checks for IP classification & DNS/redirect SSRF validation
    const privateIps = [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.1",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fe80::1%eth0",
      "ff02::1",
      "2001:db8::1",
      "2002:7f00:1::",
    ];
    for (const ip of privateIps) {
      assertEquals(isPrivateOrReservedIp(ip), true, `expected ${ip} blocked`);
    }
    for (const pubIp of ["93.184.216.34", "1.1.1.1", "2606:2800:220:1:248:1893:25c8:1946"]) {
      assertEquals(isPrivateOrReservedIp(pubIp), false, `expected ${pubIp} allowed`);
    }

    // Disallowed schemes, credentials, localhost, private IP literals, alternative encodings
    const badUrls = [
      "file:///etc/passwd",
      "ftp://example.com/dep.ss",
      "data:text/plain,hello",
      "https://user:pass@example.com/dep.ss",
      "http://localhost/dep.ss",
      "http://localhost./dep.ss",
      "http://sub.localhost/dep.ss",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://127.0.0.1/dep.ss",
      "http://127.1/dep.ss",
      "http://0x7f000001/dep.ss",
      "http://2130706433/dep.ss",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/dep.ss",
      "http://[::ffff:127.0.0.1]/dep.ss",
    ];
    for (const url of badUrls) {
      await assertRejects(
        () => validateRemoteImportUrl(url, () => Promise.resolve(["93.184.216.34"])),
        Error,
      );
    }

    // DNS resolving to private IP (including mixed public + private records) blocked
    await assertRejects(
      () =>
        validateRemoteImportUrl(
          "https://rebind.example.com/dep.ss",
          () => Promise.resolve(["93.184.216.34", "169.254.169.254"]),
        ),
      Error,
      "private or reserved IP",
    );

    // Redirect to private IP and HTTPS->HTTP downgrade blocked
    await assertRejects(
      () =>
        fetchSafeRemoteSource("https://public.example.com/dep.ss", {
          resolveIps: () => Promise.resolve(["93.184.216.34"]),
          fetch: () =>
            Promise.resolve(
              new Response(null, {
                status: 302,
                headers: { location: "https://169.254.169.254/latest/meta-data/" },
              }),
            ),
        }),
      Error,
      "private or reserved IP",
    );
    await assertRejects(
      () =>
        fetchSafeRemoteSource("https://public.example.com/dep.ss", {
          resolveIps: () => Promise.resolve(["93.184.216.34"]),
          fetch: () =>
            Promise.resolve(
              new Response(null, {
                status: 302,
                headers: { location: "http://public.example.com/dep.ss" },
              }),
            ),
        }),
      Error,
      "downgrade",
    );

    // 2. End-to-end CLI check: local spy HTTP server must NEVER receive a request
    let hits = 0;
    const ac = new AbortController();
    const server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, signal: ac.signal, onListen: () => {} },
      () => {
        hits++;
        return new Response(`f = () => 1\n`, { status: 200 });
      },
    );
    const port = (server.addr as Deno.NetAddr).port;
    const dir = await Deno.makeTempDir();
    try {
      const dummyHash = "sha256:" + "0".repeat(64);
      await Deno.writeTextFile(
        `${dir}/ssrf_loopback.ss`,
        `import f from "http://127.0.0.1:${port}/dep.ss" perms {} hash "${dummyHash}"\nmain = () => f()\n`,
      );
      const loopbackRes = await runCli(dir, ["check", "ssrf_loopback.ss"]);
      assertNotEquals(loopbackRes.code, 0);
      assertStringIncludes(loopbackRes.stderr, "private or reserved IP");
      assertEquals(hits, 0);

      await Deno.writeTextFile(
        `${dir}/ssrf_file.ss`,
        `import f from "file:///etc/passwd" perms {} hash "${dummyHash}"\nmain = () => f()\n`,
      );
      const fileRes = await runCli(dir, ["check", "ssrf_file.ss"]);
      assertNotEquals(fileRes.code, 0);
      assertStringIncludes(fileRes.stderr, "Unsupported import URL scheme");

      await Deno.writeTextFile(
        `${dir}/remote_offline.ss`,
        `import f from "https://example.com/dep.ss" perms {} hash "${dummyHash}"\nmain = () => f()\n`,
      );
      const offlineRes = await runCli(dir, [
        "check",
        "--offline",
        "remote_offline.ss",
      ]);
      assertNotEquals(offlineRes.code, 0);
      assertStringIncludes(offlineRes.stderr, "--offline");
    } finally {
      ac.abort();
      await server.finished;
      await Deno.remove(dir, { recursive: true });
    }
  },
);

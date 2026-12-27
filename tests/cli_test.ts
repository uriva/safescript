import { assertEquals, assertStringIncludes } from "@std/assert";
import { main as cliMain } from "../cli.ts";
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

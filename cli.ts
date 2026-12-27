import process from "node:process";
import denoConfig from "./deno.json" with { type: "json" };
import {
  builtinRegistry,
  builtinUnaryFields,
  bundleProgram,
  computeSignature,
  hashFunctionClosure,
  interpret,
  parse,
  resolveImports,
  tokenize,
  toPython,
  toTypescript,
} from "./mod.ts";
import type {
  DocAnnotation,
  ExecutionContext,
  FnDef,
  OpEntry,
  Program,
} from "./mod.ts";

const USAGE = `safescript — run .ss programs from the command line

Usage:
  safescript [command]

Commands:
  run <file.ss> [function] [--args '{"key":"value"}']   Execute a .ss program
  check [--syntax-only] <file.ss> [more.ss...]           Type-check and verify .ss files
  signature <file.ss> [function]                         Print the program signature
  transpile-ts <file.ss> [function]                      Transpile to TypeScript
  transpile-py <file.ss> [function]                      Transpile to Python
  test [--no-cache] [--cache-file <path>] [file.ss]      Run zero-input functions as tests
  skill <file.ss>                                        Generate SKILL.md from doc() annotations

Examples:
  safescript run script.ss
  safescript run script.ss main --args '{"name":"world"}'
  safescript signature script.ss
  safescript transpile-ts script.ss > script.ts
  safescript transpile-py script.ss > script.py
  safescript test
  safescript test tests.ss
  safescript skill script.ss > SKILL.md`;

const COMMANDS = new Set([
  "run",
  "check",
  "signature",
  "transpile-ts",
  "transpile-py",
  "test",
  "skill",
]);

const isUserNamedFn = (fn: FnDef): boolean => !fn.name.startsWith("__lambda_");

const resolveArgs = (raw: string): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed !== "object" || parsed === null || Array.isArray(parsed)
    ) {
      throw new Error("Arguments must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch (e) {
    if (e instanceof SyntaxError) {
      throw new Error(`Invalid JSON for --args: ${(e as SyntaxError).message}`);
    }
    throw e;
  }
};

const readFile = async (path: string): Promise<string> => {
  try {
    return await Deno.readTextFile(path);
  } catch {
    try {
      const { readFileSync } = await import("node:fs");
      return readFileSync(path, "utf-8");
    } catch (e) {
      throw new Error(`Cannot read file '${path}': ${(e as Error).message}`);
    }
  }
};

const writeFileEnsuringDir = async (
  path: string,
  content: string,
): Promise<void> => {
  const slashIdx = path.lastIndexOf("/");
  const parentDir = slashIdx > 0 ? path.slice(0, slashIdx) : "";
  try {
    if (parentDir) await Deno.mkdir(parentDir, { recursive: true });
    await Deno.writeTextFile(path, content);
  } catch {
    try {
      const { mkdirSync, writeFileSync } = await import("node:fs");
      if (parentDir) mkdirSync(parentDir, { recursive: true });
      writeFileSync(path, content, "utf-8");
    } catch {
      // Ignore write errors (e.g. read-only FS or missing --allow-write)
    }
  }
};

const DEFAULT_TEST_CACHE_PATH = ".safescript/test-cache.json";
const TEST_CACHE_FORMAT_VERSION = 1;
const TEST_CACHE_SALT =
  `safescript-test-v${TEST_CACHE_FORMAT_VERSION}:${denoConfig.version}`;

const loadTestCache = async (cachePath: string): Promise<Set<string>> => {
  try {
    const raw = await readFile(cachePath);
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      safescript?: unknown;
      passed?: unknown;
    };
    if (
      parsed.version !== TEST_CACHE_FORMAT_VERSION ||
      parsed.safescript !== denoConfig.version ||
      !Array.isArray(parsed.passed)
    ) {
      return new Set();
    }
    return new Set(
      parsed.passed.filter((x): x is string => typeof x === "string"),
    );
  } catch {
    return new Set();
  }
};

const saveTestCache = async (
  cachePath: string,
  passed: ReadonlySet<string>,
): Promise<void> => {
  const payload = {
    version: TEST_CACHE_FORMAT_VERSION,
    safescript: denoConfig.version,
    passed: [...passed].sort(),
  };
  await writeFileEnsuringDir(
    cachePath,
    `${JSON.stringify(payload, null, 2)}\n`,
  );
};

const isDeterministicTest = (
  program: Program,
  fnName: string,
  registry: ReadonlyMap<string, OpEntry>,
): boolean => {
  try {
    const sig = computeSignature(program, fnName, registry);
    return (
      sig.hosts.size === 0 &&
      sig.envReads.size === 0 &&
      sig.effects.size === 0 &&
      sig.diskBytes === 0
    );
  } catch {
    return false;
  }
};

const absolutizePath = (path: string): string => {
  if (path.startsWith("file://")) return new URL(path).pathname;
  if (path.startsWith("/")) return path;
  return `${Deno.cwd()}/${path}`;
};

const relativePath = (path: string): string => {
  const cwd = Deno.cwd();
  if (path === cwd) return ".";
  if (path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  return path;
};

const isRemoteUrl = (spec: string): boolean =>
  spec.startsWith("http://") || spec.startsWith("https://");

const resolveSourceLocation = (importerPath: string, spec: string): string =>
  isRemoteUrl(spec)
    ? spec
    : spec.startsWith("/")
    ? spec
    : new URL(spec, `file://${importerPath}`).pathname;

const loadCliProgram = async (
  sourcePath: string,
): Promise<{
  readonly ownFunctions: readonly FnDef[];
  readonly program: Program;
  readonly registry: ReadonlyMap<string, OpEntry>;
}> => {
  const { ownFunctions, program } = await bundleProgram(
    sourcePath,
    async (spec, fromPath) => {
      const path = fromPath ? resolveSourceLocation(fromPath, spec) : spec;
      return { path, source: await readFile(path) };
    },
    builtinUnaryFields,
  );
  const fetchSource = async (spec: string): Promise<string> => {
    const loc = resolveSourceLocation(sourcePath, spec);
    if (isRemoteUrl(loc)) {
      const res = await fetch(loc);
      if (!res.ok) {
        throw new Error(`Failed to fetch '${spec}': HTTP ${res.status}`);
      }
      return await res.text();
    }
    return await readFile(loc);
  };
  const registry = await resolveImports(program, fetchSource, builtinRegistry);
  return { ownFunctions, program, registry };
};

const discoverTestFiles = async (dir: string): Promise<string[]> => {
  const entries: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (
      entry.name === ".git" ||
      entry.name === "node_modules" ||
      entry.name === ".safescript"
    ) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      entries.push(...await discoverTestFiles(path));
      continue;
    }
    if (!entry.isFile) continue;
    if (!path.endsWith(".ss")) continue;
    if (!path.includes("/tests/")) continue;
    entries.push(path);
  }
  return entries.sort();
};

const parseRunCliArgs = (
  args: readonly string[],
  idx = 0,
  acc: {
    readonly filePath: string;
    readonly functionName: string;
    readonly fnArgs: Record<string, unknown>;
  } = { filePath: "", functionName: "", fnArgs: {} },
): {
  readonly filePath: string;
  readonly functionName: string;
  readonly fnArgs: Record<string, unknown>;
} => {
  if (idx >= args.length) return acc;
  const arg = args[idx];
  if (arg === "--args") {
    if (idx + 1 >= args.length) {
      console.error("Error: --args requires a JSON string argument");
      process.exit(1);
    }
    return parseRunCliArgs(args, idx + 2, {
      ...acc,
      fnArgs: resolveArgs(args[idx + 1]),
    });
  }
  if (!acc.filePath) {
    return parseRunCliArgs(args, idx + 1, { ...acc, filePath: arg });
  }
  if (!acc.functionName) {
    return parseRunCliArgs(args, idx + 1, { ...acc, functionName: arg });
  }
  console.error(`Error: Unexpected argument: ${arg}`);
  process.exit(1);
};

const defaultEntryFnName = (
  ownFunctions: readonly FnDef[],
): string | undefined => {
  const userFns = ownFunctions.filter(isUserNamedFn);
  const mainFn = userFns.find((f) => f.name === "main");
  return mainFn?.name ?? userFns[0]?.name;
};

const handleRun = async (args: string[]) => {
  const parsed = parseRunCliArgs(args);
  if (!parsed.filePath) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }

  const sourcePath = absolutizePath(parsed.filePath);
  const { ownFunctions, program, registry } = await loadCliProgram(sourcePath);
  const functionName = parsed.functionName || defaultEntryFnName(ownFunctions);
  if (!functionName) {
    console.error("Error: No functions found in the program");
    process.exit(1);
  }

  const ctx: ExecutionContext = {
    fetch: globalThis.fetch.bind(globalThis),
  };
  const result = await interpret(
    program,
    functionName,
    parsed.fnArgs,
    ctx,
    registry,
    sourcePath,
  );
  console.log(
    typeof result === "string" ? result : JSON.stringify(result, null, 2),
  );
};

const handleSignature = async (args: string[]) => {
  const filePath = args[0];
  if (!filePath) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }

  const sourcePath = absolutizePath(filePath);
  const { ownFunctions, program, registry } = await loadCliProgram(sourcePath);
  const functionName = args[1] ?? defaultEntryFnName(ownFunctions);
  if (!functionName) {
    console.error("Error: No functions found");
    process.exit(1);
  }

  const sig = computeSignature(program, functionName, registry);
  console.log(JSON.stringify(sig, (_key, value) => {
    if (value instanceof Set) return [...value];
    if (value instanceof Map) return Object.fromEntries(value);
    return value;
  }, 2));
};

const handleTranspile = async (args: string[], lang: "ts" | "py") => {
  const filePath = args[0];
  if (!filePath) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }

  const sourcePath = absolutizePath(filePath);
  const { ownFunctions, program } = await loadCliProgram(sourcePath);
  const mainFn = ownFunctions.filter(isUserNamedFn).find((f) =>
    f.name === "main"
  );
  const functionName = args[1] ?? mainFn?.name;
  if (!functionName && ownFunctions.filter(isUserNamedFn).length === 0) {
    console.error("Error: No functions found");
    process.exit(1);
  }

  const code = lang === "ts"
    ? toTypescript(program, functionName)
    : toPython(program, functionName);
  console.log(code);
};

type TestCliArgs = {
  readonly filePath: string | null;
  readonly noCache: boolean;
  readonly cacheFile: string;
};

const parseTestCliArgs = (
  args: readonly string[],
  idx = 0,
  acc: TestCliArgs = {
    filePath: null,
    noCache: false,
    cacheFile: DEFAULT_TEST_CACHE_PATH,
  },
): TestCliArgs => {
  if (idx >= args.length) return acc;
  const arg = args[idx];
  if (arg === "--no-cache") {
    return parseTestCliArgs(args, idx + 1, { ...acc, noCache: true });
  }
  if (arg === "--cache-file") {
    if (idx + 1 >= args.length) {
      console.error("Error: --cache-file requires a path argument");
      process.exit(1);
    }
    return parseTestCliArgs(args, idx + 2, {
      ...acc,
      cacheFile: args[idx + 1],
    });
  }
  if (arg.startsWith("-")) {
    console.error(`Error: Unknown option for test: ${arg}`);
    process.exit(1);
  }
  if (acc.filePath === null) {
    return parseTestCliArgs(args, idx + 1, { ...acc, filePath: arg });
  }
  console.error(`Error: Unexpected argument: ${arg}`);
  process.exit(1);
};

const runTestFile = async (
  filePath: string,
  cache: Set<string> | null,
): Promise<{
  readonly passed: number;
  readonly failed: number;
  readonly cached: number;
  readonly cacheUpdated: boolean;
}> => {
  const sourcePath = absolutizePath(filePath);
  const { ownFunctions, program, registry } = await loadCliProgram(sourcePath);
  const userFns = ownFunctions.filter(isUserNamedFn);

  if (userFns.length === 0) {
    console.error("Error: No functions found");
    process.exit(1);
  }

  const ctx: ExecutionContext = {
    fetch: globalThis.fetch.bind(globalThis),
  };

  const tests = userFns.filter((f) => f.params.length === 0);
  if (tests.length === 0) {
    console.error("Error: No zero-input functions found");
    process.exit(1);
  }

  type Outcome = {
    readonly ok: boolean;
    readonly cached: boolean;
    readonly addedToCache: boolean;
  };

  const outcomes = await tests.reduce<Promise<readonly Outcome[]>>(
    async (accPromise, fn) => {
      const acc = await accPromise;
      const cacheKey = cache && isDeterministicTest(program, fn.name, registry)
        ? await hashFunctionClosure(program, fn.name, TEST_CACHE_SALT)
        : null;

      if (cache && cacheKey && cache.has(cacheKey)) {
        console.log(`ok  ${fn.name} (cached)`);
        return [...acc, { ok: true, cached: true, addedToCache: false }];
      }

      try {
        await interpret(program, fn.name, {}, ctx, registry, sourcePath);
        if (cache && cacheKey) cache.add(cacheKey);
        console.log(`ok  ${fn.name}`);
        return [
          ...acc,
          { ok: true, cached: false, addedToCache: Boolean(cache && cacheKey) },
        ];
      } catch (e) {
        console.log(`FAIL  ${fn.name}  ${(e as Error).message}`);
        return [...acc, { ok: false, cached: false, addedToCache: false }];
      }
    },
    Promise.resolve([]),
  );

  const passed = outcomes.filter((o) => o.ok).length;
  const cached = outcomes.filter((o) => o.cached).length;
  const cacheUpdated = outcomes.some((o) => o.addedToCache);
  return { passed, failed: outcomes.length - passed, cached, cacheUpdated };
};

const handleTest = async (args: string[]) => {
  const parsed = parseTestCliArgs(args);
  const files = parsed.filePath
    ? [parsed.filePath]
    : await discoverTestFiles(Deno.cwd());

  if (files.length === 0) {
    console.error("Error: No .ss test files found under tests/");
    process.exit(1);
  }

  const cachePath = absolutizePath(parsed.cacheFile);
  const cache = parsed.noCache ? null : await loadTestCache(cachePath);

  const totals = await files.reduce<
    Promise<{
      readonly passed: number;
      readonly failed: number;
      readonly cached: number;
      readonly cacheUpdated: boolean;
    }>
  >(
    async (accPromise, file) => {
      const acc = await accPromise;
      if (!parsed.filePath) {
        console.log(`\n${relativePath(absolutizePath(file))}`);
      }
      const result = await runTestFile(file, cache);
      return {
        passed: acc.passed + result.passed,
        failed: acc.failed + result.failed,
        cached: acc.cached + result.cached,
        cacheUpdated: acc.cacheUpdated || result.cacheUpdated,
      };
    },
    Promise.resolve({ passed: 0, failed: 0, cached: 0, cacheUpdated: false }),
  );

  if (cache && totals.cacheUpdated) {
    await saveTestCache(cachePath, cache);
  }

  const cachedSuffix = totals.cached > 0 ? ` (${totals.cached} cached)` : "";
  console.log(
    `\n${totals.passed}/${totals.passed + totals.failed} passed${cachedSuffix}`,
  );
  process.exit(totals.failed > 0 ? 1 : 0);
};

const collectDocs = (
  program: Program,
): readonly DocAnnotation[] => {
  const inlineDocs = program.functions.flatMap((fn) =>
    fn.body.flatMap((stmt): readonly DocAnnotation[] => {
      if (stmt.kind !== "void_call" || stmt.call.op !== "doc") return [];
      const targetArg = stmt.call.args.find((a) => a.key === "target");
      const textArg = stmt.call.args.find((a) => a.key === "text");
      if (!textArg || textArg.value.kind !== "string") return [];
      const target = targetArg?.value.kind === "reference"
        ? targetArg.value.name
        : undefined;
      return [{ target, text: textArg.value.value }];
    })
  );
  return [...program.docs, ...inlineDocs];
};

const handleCheck = async (args: string[]) => {
  const syntaxOnly = args.includes("--syntax-only");
  const files = args.filter((a) => !a.startsWith("-"));
  if (files.length === 0) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }
  const failures: Array<{ file: string; message: string }> = [];
  for (const filePath of files) {
    const sourcePath = absolutizePath(filePath);
    try {
      const { ownFunctions, program, registry } = await loadCliProgram(
        sourcePath,
      );
      const userFns = ownFunctions.filter(isUserNamedFn);
      if (!syntaxOnly) {
        for (const fn of userFns) {
          computeSignature(program, fn.name, registry);
        }
      }
      console.log(
        `ok  ${relativePath(sourcePath)} (${userFns.length} function${
          userFns.length === 1 ? "" : "s"
        })`,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error(`FAIL  ${relativePath(sourcePath)}: ${message}`);
      failures.push({ file: filePath, message });
    }
  }
  if (failures.length > 0) {
    process.exit(1);
  }
};

const handleSkill = async (args: string[]) => {
  const filePath = args[0];
  if (!filePath) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }
  const sourcePath = absolutizePath(filePath);
  const source = await readFile(sourcePath);
  const program = parse(tokenize(source), builtinUnaryFields);
  const docs = collectDocs(program);

  const moduleDocs = docs.filter((d) => !d.target);
  const fnDocs = docs.filter((d) => d.target);

  const moduleLines = moduleDocs.flatMap((d) => [d.text, ""]);
  const fnLines = fnDocs.length > 0
    ? [
      ...(moduleLines.length > 0 ? ["---\n"] : []),
      ...fnDocs.flatMap((d) => [`## ${d.target!}\n`, d.text, ""]),
    ]
    : [];
  const lines = [...moduleLines, ...fnLines];

  if (lines.length === 0) {
    console.error("Error: No doc() annotations found");
    process.exit(1);
  }

  console.log(lines.join("\n"));
};

export const main = async (
  rawArgs: readonly string[] = process.argv.slice(2),
): Promise<void> => {
  if (
    rawArgs.length === 0 || rawArgs.includes("--help") || rawArgs.includes("-h")
  ) {
    console.log(USAGE);
    process.exit(0);
  }

  const isExplicitCmd = COMMANDS.has(rawArgs[0]);
  const cmd = isExplicitCmd ? rawArgs[0] : "run";
  const rest = isExplicitCmd ? rawArgs.slice(1) : rawArgs.slice(0);

  try {
    switch (cmd) {
      case "run":
        await handleRun(rest);
        break;
      case "check":
        await handleCheck(rest);
        break;
      case "signature":
        await handleSignature(rest);
        break;
      case "transpile-ts":
        await handleTranspile(rest, "ts");
        break;
      case "transpile-py":
        await handleTranspile(rest, "py");
        break;
      case "test":
        await handleTest(rest);
        break;
      case "skill":
        await handleSkill(rest);
        break;
      default:
        console.error(`Error: Unknown command '${cmd}'`);
        process.exit(1);
    }
  } catch (e) {
    console.error(`Error: ${(e as Error).message}`);
    process.exit(1);
  }
};

if (import.meta.main) {
  await main();
}

/**
 * Safescript command-line interface (`run`, `check`, `signature`,
 * `transpile-ts`, `transpile-py`, `test`, and `skill`).
 *
 * Run directly with Deno:
 * ```sh
 * deno run --allow-read --allow-net jsr:@uri/safescript/cli check script.ss
 * ```
 *
 * @module
 */
import process from "node:process";
import nodePath from "node:path";
import { realpath } from "node:fs/promises";
import { lookup as dnsLookup } from "node:dns/promises";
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

Options (for run, check, signature, transpile-ts, transpile-py, test):
  --allow-outside-cwd   Allow local imports outside the current workspace directory
  --offline             Reject remote http(s) imports without making network requests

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
  return nodePath.resolve(Deno.cwd(), path);
};

const relativePath = (path: string): string => {
  const cwd = Deno.cwd();
  if (path === cwd) return ".";
  if (path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  return path;
};

const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const REMOTE_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REMOTE_REDIRECTS = 5;
const REMOTE_FETCH_TIMEOUT_MS = 15_000;
const MAX_REMOTE_SOURCE_BYTES = 10 * 1024 * 1024;

/**
 * Options controlling local workspace confinement and network access when
 * loading `.ss` modules via the CLI.
 */
export type CliLoadOptions = {
  readonly allowOutsideCwd?: boolean;
  readonly offline?: boolean;
};

const isRemoteUrl = (spec: string): boolean =>
  /^https?:\/\//i.test(spec);

const isPathWithin = (candidate: string, root: string): boolean => {
  const rel = nodePath.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !nodePath.isAbsolute(rel));
};

const resolveRealOrNormalized = async (p: string): Promise<string> => {
  const abs = nodePath.resolve(p);
  try {
    return await realpath(abs);
  } catch {
    return abs;
  }
};

/**
 * Resolve a local `.ss` import path and enforce workspace confinement unless
 * `allowOutsideCwd` is explicitly enabled.
 */
export const resolveConfinedLocalPath = async (
  importerPath: string,
  spec: string,
  workspaceRoot: string,
  allowOutsideCwd = false,
): Promise<string> => {
  if (URI_SCHEME_RE.test(spec)) {
    throw new Error(
      `Unsupported import URL scheme in '${spec}' (only local paths or public http(s) URLs are allowed)`,
    );
  }
  const importerReal = await resolveRealOrNormalized(importerPath);
  const resolved = nodePath.isAbsolute(spec)
    ? nodePath.resolve(spec)
    : nodePath.resolve(nodePath.dirname(importerReal), spec);
  if (allowOutsideCwd) return resolved;

  const normRoot = nodePath.resolve(workspaceRoot);
  const realRoot = await resolveRealOrNormalized(workspaceRoot);
  if (!isPathWithin(resolved, realRoot) && !isPathWithin(resolved, normRoot)) {
    throw new Error(
      `Local import '${spec}' resolves outside workspace root '${realRoot}' (pass --allow-outside-cwd to allow)`,
    );
  }

  let realTarget: string;
  try {
    realTarget = await realpath(resolved);
  } catch (e) {
    throw new Error(
      `Cannot resolve local import '${spec}': ${(e as Error).message}`,
    );
  }
  if (!isPathWithin(realTarget, realRoot)) {
    throw new Error(
      `Local import '${spec}' resolves via symlink outside workspace root '${realRoot}' (pass --allow-outside-cwd to allow)`,
    );
  }
  return realTarget;
};

const parseIpv4 = (
  ip: string,
): readonly [number, number, number, number] | null => {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
};

const isPrivateOrReservedIpv4Tuple = (
  [a, b, c]: readonly [number, number, number, number],
): boolean =>
  a === 0 ||
  a === 10 ||
  (a === 100 && b >= 64 && b <= 127) ||
  a === 127 ||
  (a === 169 && b === 254) ||
  (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 0 && c === 0) ||
  (a === 192 && b === 0 && c === 2) ||
  (a === 192 && b === 168) ||
  (a === 198 && (b === 18 || b === 19)) ||
  (a === 198 && b === 51 && c === 100) ||
  (a === 203 && b === 0 && c === 113) ||
  a >= 224;

const parseIpv6 = (raw: string): readonly number[] | null => {
  let ip = raw.toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  if (!ip.includes(":") || ip.includes("%")) return null;

  const lastColon = ip.lastIndexOf(":");
  const tail = ip.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] === "" ? [] : halves[0].split(":");
  const right = halves.length === 2 && halves[1] !== ""
    ? halves[1].split(":")
    : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (
    (halves.length === 1 && left.length !== 8) ||
    (halves.length === 2 && missing < 1)
  ) {
    return null;
  }
  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
};

/**
 * Return `true` if `rawIp` is a loopback, link-local, RFC1918, carrier-grade
 * NAT, metadata, or otherwise non-public IPv4/IPv6 address.
 */
export const isPrivateOrReservedIp = (rawIp: string): boolean => {
  const stripped = rawIp.trim().replace(/^\[|\]$/g, "");
  if (stripped.length === 0 || stripped.includes("%")) return true;
  const v4 = parseIpv4(stripped);
  if (v4) return isPrivateOrReservedIpv4Tuple(v4);
  const v6 = parseIpv6(stripped);
  if (!v6) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = v6;
  const zeroPrefix6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 &&
    g4 === 0 && g5 === 0;
  if (zeroPrefix6 && g6 === 0 && (g7 === 0 || g7 === 1)) return true;
  if (
    g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 &&
    (g5 === 0xffff || g5 === 0)
  ) {
    return isPrivateOrReservedIpv4Tuple([
      (g6 >> 8) & 0xff,
      g6 & 0xff,
      (g7 >> 8) & 0xff,
      g7 & 0xff,
    ]);
  }
  if (
    g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0
  ) {
    return isPrivateOrReservedIpv4Tuple([
      (g6 >> 8) & 0xff,
      g6 & 0xff,
      (g7 >> 8) & 0xff,
      g7 & 0xff,
    ]);
  }
  if (g0 === 0x0064 && g1 === 0xff9b) return true;
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  if (
    g0 === 0x2001 &&
    (g1 === 0x0000 || (g1 === 0x0002 && g2 === 0x0000) || g1 === 0x0db8)
  ) {
    return true;
  }
  if (g0 === 0x2002) {
    return isPrivateOrReservedIpv4Tuple([
      (g1 >> 8) & 0xff,
      g1 & 0xff,
      (g2 >> 8) & 0xff,
      g2 & 0xff,
    ]);
  }
  if (
    (g0 & 0xfe00) === 0xfc00 ||
    (g0 & 0xffc0) === 0xfe80 ||
    (g0 & 0xffc0) === 0xfec0 ||
    (g0 & 0xff00) === 0xff00
  ) {
    return true;
  }
  return false;
};

const isBlockedRemoteHostname = (host: string): boolean =>
  host.length === 0 ||
  host === "localhost" ||
  host.endsWith(".localhost") ||
  host === "localhost.localdomain" ||
  host.endsWith(".local") ||
  host === "metadata" ||
  host === "metadata.goog" ||
  host.endsWith(".internal") ||
  host === "ip6-localhost" ||
  host === "ip6-loopback";

const defaultResolveIps = async (hostname: string): Promise<readonly string[]> => {
  try {
    const records = await dnsLookup(hostname, { all: true });
    if (records.length > 0) return records.map((r) => r.address);
  } catch {
    // Fallback to Deno.resolveDns below if node:dns fails
  }
  const results: string[] = [];
  for (const recordType of ["A", "AAAA"] as const) {
    try {
      const ips = await Deno.resolveDns(hostname, recordType);
      results.push(...ips);
    } catch {
      // Ignore individual record-type failures
    }
  }
  return results;
};

/**
 * Validate a remote `http(s)` import URL against SSRF rules by checking its
 * scheme, hostname, and DNS-resolved IP addresses.
 */
export const validateRemoteImportUrl = async (
  rawUrl: string,
  resolveIps: (hostname: string) => Promise<readonly string[]> =
    defaultResolveIps,
): Promise<URL> => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid remote import URL '${rawUrl}'`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      `Unsupported remote import URL protocol '${parsed.protocol}' (only http: and https: are allowed)`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error(
      `Remote import URL '${rawUrl}' must not include embedded credentials`,
    );
  }
  const host = parsed.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
    .toLowerCase();
  if (isBlockedRemoteHostname(host)) {
    throw new Error(
      `Blocked remote import from disallowed host '${host}'`,
    );
  }
  if (parseIpv4(host) !== null || host.includes(":")) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error(
        `Blocked remote import from private or reserved IP '${host}'`,
      );
    }
    return parsed;
  }
  const resolvedIps = await resolveIps(host);
  if (resolvedIps.length === 0) {
    throw new Error(`Failed to resolve remote import host '${host}'`);
  }
  for (const ip of resolvedIps) {
    if (isPrivateOrReservedIp(ip)) {
      throw new Error(
        `Blocked remote import host '${host}' resolving to private or reserved IP '${ip}'`,
      );
    }
  }
  return parsed;
};

/**
 * Fetch remote `.ss` source code safely, validating redirects and enforcing
 * byte-size limits.
 */
export const fetchSafeRemoteSource = async (
  rawUrl: string,
  deps?: {
    readonly fetch?: typeof globalThis.fetch;
    readonly resolveIps?: (hostname: string) => Promise<readonly string[]>;
  },
): Promise<string> => {
  const fetchImpl = deps?.fetch ?? globalThis.fetch;
  const resolveIps = deps?.resolveIps ?? defaultResolveIps;
  let currentUrl = (await validateRemoteImportUrl(rawUrl, resolveIps)).href;
  const signal = AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS);

  for (let hops = 0; hops <= MAX_REMOTE_REDIRECTS; hops++) {
    const res = await fetchImpl(currentUrl, { redirect: "manual", signal });
    if (REMOTE_REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) {
        throw new Error(
          `Failed to fetch '${rawUrl}': HTTP ${res.status} without Location header`,
        );
      }
      if (hops === MAX_REMOTE_REDIRECTS) {
        throw new Error(
          `Too many redirects fetching '${rawUrl}' (max ${MAX_REMOTE_REDIRECTS})`,
        );
      }
      const nextUrl = new URL(location, currentUrl).href;
      if (
        currentUrl.startsWith("https://") && !nextUrl.startsWith("https://")
      ) {
        throw new Error(
          `Blocked redirect downgrade from HTTPS to '${nextUrl}'`,
        );
      }
      currentUrl = (await validateRemoteImportUrl(nextUrl, resolveIps)).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Failed to fetch '${rawUrl}': HTTP ${res.status}`);
    }
    const contentLength = res.headers.get("content-length");
    if (contentLength !== null && Number(contentLength) > MAX_REMOTE_SOURCE_BYTES) {
      await res.body?.cancel();
      throw new Error(
        `Remote import '${rawUrl}' exceeds maximum size (${MAX_REMOTE_SOURCE_BYTES} bytes)`,
      );
    }
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > MAX_REMOTE_SOURCE_BYTES) {
      throw new Error(
        `Remote import '${rawUrl}' exceeds maximum size (${MAX_REMOTE_SOURCE_BYTES} bytes)`,
      );
    }
    return text;
  }
  throw new Error(
    `Too many redirects fetching '${rawUrl}' (max ${MAX_REMOTE_REDIRECTS})`,
  );
};

const loadCliProgram = async (
  sourcePath: string,
  options: CliLoadOptions = {},
): Promise<{
  readonly ownFunctions: readonly FnDef[];
  readonly program: Program;
  readonly registry: ReadonlyMap<string, OpEntry>;
}> => {
  const allowOutsideCwd = options.allowOutsideCwd ?? false;
  const offline = options.offline ?? false;
  const entryAbs = nodePath.resolve(sourcePath);
  const entryReal = await resolveRealOrNormalized(entryAbs);
  const cwdReal = await resolveRealOrNormalized(Deno.cwd());
  const workspaceRoot =
    isPathWithin(entryReal, cwdReal) || isPathWithin(entryAbs, cwdReal)
      ? cwdReal
      : nodePath.dirname(entryReal);

  const { ownFunctions, program } = await bundleProgram(
    entryReal,
    async (spec, fromPath) => {
      if (!fromPath) {
        return { path: entryReal, source: await readFile(entryReal) };
      }
      const path = await resolveConfinedLocalPath(
        fromPath,
        spec,
        workspaceRoot,
        allowOutsideCwd,
      );
      return { path, source: await readFile(path) };
    },
    builtinUnaryFields,
  );
  const fetchSource = async (spec: string): Promise<string> => {
    if (isRemoteUrl(spec)) {
      if (offline) {
        throw new Error(
          `Remote import '${spec}' is blocked in --offline mode`,
        );
      }
      return await fetchSafeRemoteSource(spec);
    }
    if (URI_SCHEME_RE.test(spec)) {
      throw new Error(
        `Unsupported import URL scheme in '${spec}' (only local paths or public http(s) URLs are allowed)`,
      );
    }
    const loc = await resolveConfinedLocalPath(
      entryReal,
      spec,
      workspaceRoot,
      allowOutsideCwd,
    );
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
    readonly allowOutsideCwd: boolean;
    readonly offline: boolean;
  } = {
    filePath: "",
    functionName: "",
    fnArgs: {},
    allowOutsideCwd: false,
    offline: false,
  },
): {
  readonly filePath: string;
  readonly functionName: string;
  readonly fnArgs: Record<string, unknown>;
  readonly allowOutsideCwd: boolean;
  readonly offline: boolean;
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
  if (arg === "--allow-outside-cwd") {
    return parseRunCliArgs(args, idx + 1, { ...acc, allowOutsideCwd: true });
  }
  if (arg === "--offline") {
    return parseRunCliArgs(args, idx + 1, { ...acc, offline: true });
  }
  if (arg.startsWith("-")) {
    console.error(`Error: Unknown option for run: ${arg}`);
    process.exit(1);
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

const extractLoadFlags = (
  args: readonly string[],
  allowedFlags: ReadonlySet<string> = new Set(),
): {
  readonly positional: readonly string[];
  readonly flags: ReadonlySet<string>;
  readonly loadOptions: CliLoadOptions;
} => {
  const positional: string[] = [];
  const flags = new Set<string>();
  let allowOutsideCwd = false;
  let offline = false;
  for (const arg of args) {
    if (arg === "--allow-outside-cwd") {
      allowOutsideCwd = true;
    } else if (arg === "--offline") {
      offline = true;
    } else if (allowedFlags.has(arg)) {
      flags.add(arg);
    } else if (arg.startsWith("-")) {
      console.error(`Error: Unknown option: ${arg}`);
      process.exit(1);
    } else {
      positional.push(arg);
    }
  }
  return {
    positional,
    flags,
    loadOptions: { allowOutsideCwd, offline },
  };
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
  const { ownFunctions, program, registry } = await loadCliProgram(sourcePath, {
    allowOutsideCwd: parsed.allowOutsideCwd,
    offline: parsed.offline,
  });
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
  const { positional, loadOptions } = extractLoadFlags(args);
  const filePath = positional[0];
  if (!filePath) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }

  const sourcePath = absolutizePath(filePath);
  const { ownFunctions, program, registry } = await loadCliProgram(
    sourcePath,
    loadOptions,
  );
  const functionName = positional[1] ?? defaultEntryFnName(ownFunctions);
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
  const { positional, loadOptions } = extractLoadFlags(args);
  const filePath = positional[0];
  if (!filePath) {
    console.error("Error: No .ss file specified");
    process.exit(1);
  }

  const sourcePath = absolutizePath(filePath);
  const { ownFunctions, program } = await loadCliProgram(
    sourcePath,
    loadOptions,
  );
  const mainFn = ownFunctions.filter(isUserNamedFn).find((f) =>
    f.name === "main"
  );
  const functionName = positional[1] ?? mainFn?.name;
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
  readonly allowOutsideCwd: boolean;
  readonly offline: boolean;
};

const parseTestCliArgs = (
  args: readonly string[],
  idx = 0,
  acc: TestCliArgs = {
    filePath: null,
    noCache: false,
    cacheFile: DEFAULT_TEST_CACHE_PATH,
    allowOutsideCwd: false,
    offline: false,
  },
): TestCliArgs => {
  if (idx >= args.length) return acc;
  const arg = args[idx];
  if (arg === "--no-cache") {
    return parseTestCliArgs(args, idx + 1, { ...acc, noCache: true });
  }
  if (arg === "--allow-outside-cwd") {
    return parseTestCliArgs(args, idx + 1, { ...acc, allowOutsideCwd: true });
  }
  if (arg === "--offline") {
    return parseTestCliArgs(args, idx + 1, { ...acc, offline: true });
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
  loadOptions: CliLoadOptions = {},
): Promise<{
  readonly passed: number;
  readonly failed: number;
  readonly cached: number;
  readonly cacheUpdated: boolean;
}> => {
  const sourcePath = absolutizePath(filePath);
  const { ownFunctions, program, registry } = await loadCliProgram(
    sourcePath,
    loadOptions,
  );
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
      const result = await runTestFile(file, cache, {
        allowOutsideCwd: parsed.allowOutsideCwd,
        offline: parsed.offline,
      });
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
  const { positional: files, flags, loadOptions } = extractLoadFlags(
    args,
    new Set(["--syntax-only"]),
  );
  const syntaxOnly = flags.has("--syntax-only");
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
        loadOptions,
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

/**
 * Execute the Safescript CLI with the given argument list (defaults to
 * `process.argv.slice(2)`).
 */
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

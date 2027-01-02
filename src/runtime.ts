import { z } from "zod/v4";
import { op } from "./op.ts";
import type {
  ExecutionContext,
  LabelShape,
  OpTag,
  ResourceBounds,
} from "./types.ts";
import type { Program } from "./lang/ast.ts";
import { bundleProgram, type LoadSource } from "./lang/bundle.ts";
import { interpret } from "./lang/interpreter.ts";
import { builtinRegistry, type OpEntry } from "./lang/registry.ts";
import {
  computeSignature,
  hostAllowed,
  type Signature,
} from "./lang/signature.ts";

const defaultResources: ResourceBounds = {
  memoryBytes: 4096,
  runtimeMs: 10,
  diskBytes: 0,
};

export const hostOp = <
  I extends z.ZodObject<z.ZodRawShape> = z.ZodObject<z.ZodRawShape>,
  O extends z.ZodType = z.ZodUnknown,
>(spec: {
  readonly input?: I;
  readonly output?: O;
  readonly tags?: readonly OpTag[];
  readonly hosts?: readonly string[];
  readonly emits?: readonly string[];
  readonly emitsShape?: LabelShape;
  readonly resources?: ResourceBounds;
  readonly unaryField?: string | null;
  // deno-lint-ignore no-explicit-any
  readonly run: (input: any) => Promise<any>;
}): OpEntry => {
  const dagOp = op({
    input: (spec.input ?? z.object({}).passthrough()) as z.ZodObject<
      z.ZodRawShape
    >,
    output: (spec.output ?? z.unknown()) as z.ZodType,
    tags: spec.tags ?? ["pure"],
    hosts: spec.hosts,
    emits: spec.emits,
    emitsShape: spec.emitsShape,
    resources: spec.resources ?? defaultResources,
    run: spec.run,
  });
  return {
    staticFields: new Set(),
    unaryField: spec.unaryField ?? null,
    create: () => dagOp,
  };
};

// Static-name secret op: `getSecret("INBOUND_WEBHOOK_SECRET")` emits
// `secret:INBOUND_WEBHOOK_SECRET` into SafeScript's static signature.
export const secretOp = (
  allowlist: readonly string[],
  readSecret: (name: string) => string | undefined,
): OpEntry => {
  const allowed = new Set(allowlist);
  return {
    staticFields: new Set(["name"]),
    unaryField: "name",
    create: (params) => {
      const name = String(params.name);
      if (!allowed.has(name)) {
        throw new Error(`Secret '${name}' is not in the host allowlist`);
      }
      return op({
        input: z.object({ name: z.string() }),
        output: z.object({ value: z.string(), present: z.boolean() }),
        tags: ["pure"],
        emits: [`secret:${name}`],
        resources: { memoryBytes: 256, runtimeMs: 0, diskBytes: 0 },
        run: () => {
          const value = readSecret(name) ?? "";
          return Promise.resolve({ value, present: value.length > 0 });
        },
      });
    },
  };
};

export type GuardOps = {
  readonly ops: {
    readonly markReplay: OpEntry;
    readonly checkRateLimit: OpEntry;
  };
  readonly withKeyedLock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  readonly reset: () => void;
};

// Reusable browser-portable in-memory replay, rate-limit, and keyed-lock guards.
export const createGuardOps = (): GuardOps => {
  const lockQueues = new Map<string, Promise<unknown>>();
  const replayIds = new Map<string, number>();
  const rateBuckets = new Map<string, readonly number[]>();

  const withKeyedLock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = lockQueues.get(key) ?? Promise.resolve();
    const cur = prev.catch(() => undefined).then(fn);
    const done = cur.finally(() => {
      if (lockQueues.get(key) === done) lockQueues.delete(key);
    });
    lockQueues.set(key, done);
    return cur;
  };

  const ops = {
    markReplay: hostOp({
      tags: ["time"],
      emits: ["guard:replay"],
      run: ({ eventKey, ttlMs }) => {
        const now = Date.now();
        if ((replayIds.get(eventKey) ?? 0) > now) {
          return Promise.resolve({ fresh: false });
        }
        if (replayIds.size > 5_000) {
          const oldest = replayIds.keys().next().value;
          if (oldest) replayIds.delete(oldest);
        }
        replayIds.set(eventKey, now + ttlMs);
        return Promise.resolve({ fresh: true });
      },
    }),
    checkRateLimit: hostOp({
      tags: ["time"],
      emits: ["guard:rateLimit"],
      run: ({ key, maxRequests, windowMs }) => {
        const now = Date.now();
        const recent = (rateBuckets.get(key) ?? []).filter(
          (t) => t > now - windowMs,
        );
        if (recent.length >= maxRequests) {
          return Promise.resolve({ allowed: false });
        }
        if (rateBuckets.size > 5_000) {
          const oldest = rateBuckets.keys().next().value;
          if (oldest) rateBuckets.delete(oldest);
        }
        rateBuckets.set(key, [...recent, now]);
        return Promise.resolve({ allowed: true });
      },
    }),
  };

  const reset = (): void => {
    replayIds.clear();
    rateBuckets.clear();
  };

  return { ops, withKeyedLock, reset };
};

export type RuntimePolicy = {
  readonly module: string;
  readonly fn: string;
  readonly allowedHosts?: readonly string[];
  readonly allowedSecrets?: readonly string[];
  readonly disallowedEffects?: readonly string[];
  readonly secretHostAllowlist?: Readonly<Record<string, readonly string[]>>;
};

export type PolicyCheckResult = {
  readonly handler: string;
  readonly violations: readonly string[];
  readonly signature: Signature;
};

export type SafeScriptRuntime = {
  readonly registry: ReadonlyMap<string, OpEntry>;
  readonly unaryFields: ReadonlyMap<string, string>;
  readonly load: (moduleSpec: string) => Promise<Program>;
  readonly clearCache: () => void;
  readonly run: <T = unknown>(
    moduleSpec: string,
    fnName: string,
    args: Record<string, unknown>,
    ctx?: ExecutionContext,
  ) => Promise<T>;
  readonly signature: (moduleSpec: string, fnName: string) => Promise<Signature>;
  readonly verifyPolicies: (
    policies: readonly RuntimePolicy[],
    defaultSecretHostAllowlist?: Readonly<Record<string, readonly string[]>>,
  ) => Promise<readonly PolicyCheckResult[]>;
};

export const createRuntime = (config: {
  readonly loadSource: LoadSource;
  readonly ops?: Readonly<Record<string, OpEntry>>;
  readonly getFetch?: () => typeof fetch;
  readonly getHostHeaders?: () => Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
  readonly maxSteps?: number;
}): SafeScriptRuntime => {
  const registry = new Map<string, OpEntry>(builtinRegistry);
  if (config.ops) {
    for (const [name, entry] of Object.entries(config.ops)) {
      registry.set(name, entry);
    }
  }
  const unaryFields = new Map<string, string>(
    [...registry.entries()]
      .filter(([, e]) => e.unaryField !== null)
      .map(([name, e]) => [name, e.unaryField!]),
  );
  const cache = new Map<string, Program>();

  const load = async (moduleSpec: string): Promise<Program> => {
    const cached = cache.get(moduleSpec);
    if (cached) return cached;
    const { program } = await bundleProgram(
      moduleSpec,
      config.loadSource,
      unaryFields,
    );
    cache.set(moduleSpec, program);
    return program;
  };

  const defaultCtx: ExecutionContext | null =
    !config.getFetch && !config.getHostHeaders
      ? { fetch: globalThis.fetch }
      : null;
  const maxStepsOpts = config.maxSteps
    ? { maxSteps: config.maxSteps }
    : undefined;

  const run = <T = unknown>(
    moduleSpec: string,
    fnName: string,
    args: Record<string, unknown>,
    ctx?: ExecutionContext,
  ): Promise<T> => {
    const execCtx: ExecutionContext = ctx ?? defaultCtx ?? {
      fetch: config.getFetch ? config.getFetch() : globalThis.fetch,
      ...(config.getHostHeaders
        ? { hostHeaders: config.getHostHeaders() }
        : {}),
    };
    const cachedProgram = cache.get(moduleSpec);
    if (cachedProgram) {
      return interpret(
        cachedProgram,
        fnName,
        args,
        execCtx,
        registry,
        maxStepsOpts,
      ) as Promise<T>;
    }
    return load(moduleSpec).then((program) =>
      interpret(
        program,
        fnName,
        args,
        execCtx,
        registry,
        maxStepsOpts,
      ) as Promise<T>
    );
  };

  const signature = async (
    moduleSpec: string,
    fnName: string,
  ): Promise<Signature> => {
    const program = await load(moduleSpec);
    return computeSignature(program, fnName, registry);
  };

  const verifyPolicies = async (
    policies: readonly RuntimePolicy[],
    defaultSecretHostAllowlist: Readonly<Record<string, readonly string[]>> = {},
  ): Promise<readonly PolicyCheckResult[]> => {
    const results: PolicyCheckResult[] = [];
    for (const p of policies) {
      const sig = await signature(p.module, p.fn);
      const violations: string[] = [];

      const allowedHosts = new Set(p.allowedHosts ?? []);
      for (const host of sig.hosts) {
        if (!hostAllowed(host, allowedHosts)) {
          violations.push(`Disallowed host '${host}'`);
        }
      }

      const allowedSecrets = p.allowedSecrets ?? [];
      for (const eff of sig.effects) {
        if (eff.startsWith("secret:")) {
          const name = eff.slice("secret:".length);
          if (!allowedSecrets.includes(name)) {
            violations.push(`Unauthorized secret read '${name}'`);
          }
        }
      }

      for (const disallowed of p.disallowedEffects ?? []) {
        if (sig.effects.has(disallowed)) {
          violations.push(`Disallowed effect '${disallowed}'`);
        }
      }

      const secretHosts: Record<string, readonly string[]> = {
        ...defaultSecretHostAllowlist,
        ...(p.secretHostAllowlist ?? {}),
      };
      for (const [sink, sources] of sig.explicitDataFlow.entries()) {
        if (!sink.startsWith("host:")) continue;
        const host = sink.slice("host:".length);
        for (const src of sources) {
          if (!src.startsWith("secret:")) continue;
          const secretName = src.slice("secret:".length);
          const allowedForSecret = new Set(secretHosts[secretName] ?? []);
          if (!hostAllowed(host, allowedForSecret)) {
            violations.push(
              `Explicit flow of '${src}' to disallowed host '${host}'`,
            );
          }
        }
      }

      results.push({
        handler: `${p.module}#${p.fn}`,
        violations,
        signature: sig,
      });
    }
    return results;
  };

  return {
    registry,
    unaryFields,
    load,
    clearCache: () => cache.clear(),
    run,
    signature,
    verifyPolicies,
  };
};

export type BodyFieldSchema = {
  readonly type?: "string" | "number" | "boolean" | "array" | "object";
  readonly required?: boolean;
  readonly nullable?: boolean;
  readonly trim?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly positive?: boolean;
  readonly nonnegative?: boolean;
  readonly enum?: readonly (string | number | boolean)[];
  readonly pattern?: string;
};

export type HttpRoute<AuthMeta = Record<string, unknown>> = {
  readonly method: string;
  readonly path: string;
  readonly module: string;
  readonly fn: string;
  readonly auth?: string;
  readonly rawBody?: boolean;
  readonly bodySchema?: Readonly<Record<string, BodyFieldSchema>>;
  readonly lock?: string;
  readonly lockKey?: (
    params: Record<string, string>,
    auth: AuthMeta,
  ) => string;
  readonly hosts?: readonly string[];
  readonly secrets?: readonly string[];
  readonly readOnly?: boolean;
};

export type HttpAuthOutcome<AuthMeta = Record<string, unknown>> =
  | { readonly ok: true; readonly context: AuthMeta }
  | { readonly ok: false; readonly status: number; readonly body: unknown };

const buildResponse = (
  result: {
    readonly status: number;
    readonly body?: unknown;
    readonly text?: string;
    readonly headers?: Record<string, string>;
  },
  extraHeaders?: Record<string, string>,
): Response => {
  const headers = new Headers(extraHeaders);
  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) headers.set(k, v);
  }
  if (result.status === 204) {
    return new Response(null, { status: 204, headers });
  }
  if (typeof result.text === "string") {
    return new Response(result.text, { status: result.status, headers });
  }
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json; charset=utf-8");
  }
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers,
  });
};

const resolveLockKey = <AuthMeta extends Record<string, unknown>>(
  r: HttpRoute<AuthMeta>,
  params: Record<string, string>,
  auth: AuthMeta,
): string | null => {
  if (r.lockKey) return r.lockKey(params, auth);
  if (!r.lock) return null;
  const ctx: Record<string, unknown> = { ...auth, ...params };
  return r.lock.replace(/\{(\w+)\}/g, (_, k: string) => String(ctx[k] ?? ""));
};

const validateRouteBody = (
  rawBody: unknown,
  jsonError: boolean,
  schema: Readonly<Record<string, BodyFieldSchema>>,
):
  | { readonly ok: true; readonly body: Record<string, unknown> }
  | { readonly ok: false; readonly code: string; readonly message: string } => {
  if (jsonError) {
    return {
      ok: false,
      code: "invalid_json",
      message: "Request body must be valid JSON",
    };
  }
  if (rawBody === null || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return {
      ok: false,
      code: "validation_error",
      message: "Request body must be a JSON object",
    };
  }
  const cleaned: Record<string, unknown> = {
    ...(rawBody as Record<string, unknown>),
  };
  for (const [field, rule] of Object.entries(schema)) {
    const raw = Object.hasOwn(cleaned, field) ? cleaned[field] : undefined;
    if (raw === undefined) {
      if (rule.required) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: is required`,
        };
      }
      continue;
    }
    if (raw === null) {
      if (rule.nullable) continue;
      return {
        ok: false,
        code: "validation_error",
        message: `${field}: cannot be null`,
      };
    }
    const val = typeof raw === "string" && rule.trim ? raw.trim() : raw;
    if (val !== raw) cleaned[field] = val;
    if (rule.type) {
      const validType = rule.type === "array"
        ? Array.isArray(val)
        : rule.type === "object"
        ? typeof val === "object" && !Array.isArray(val)
        : rule.type === "number"
        ? typeof val === "number" && Number.isFinite(val)
        : rule.type === "string"
        ? typeof val === "string"
        : typeof val === "boolean";
      if (!validType) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: expected ${rule.type}`,
        };
      }
    }
    if (
      rule.enum &&
      !rule.enum.includes(val as string | number | boolean)
    ) {
      return {
        ok: false,
        code: "validation_error",
        message: `${field}: must be one of ${rule.enum.join(", ")}`,
      };
    }
    if (typeof val === "string") {
      if (rule.min !== undefined && val.length < rule.min) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must be at least ${rule.min} characters`,
        };
      }
      if (rule.max !== undefined && val.length > rule.max) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must be at most ${rule.max} characters`,
        };
      }
      if (rule.pattern && !new RegExp(rule.pattern).test(val)) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: invalid format`,
        };
      }
    } else if (typeof val === "number") {
      if (rule.positive && val <= 0) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must be positive`,
        };
      }
      if (rule.nonnegative && val < 0) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must be non-negative`,
        };
      }
      if (rule.min !== undefined && val < rule.min) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must be >= ${rule.min}`,
        };
      }
      if (rule.max !== undefined && val > rule.max) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must be <= ${rule.max}`,
        };
      }
    } else if (Array.isArray(val)) {
      if (rule.min !== undefined && val.length < rule.min) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must have at least ${rule.min} item(s)`,
        };
      }
      if (rule.max !== undefined && val.length > rule.max) {
        return {
          ok: false,
          code: "validation_error",
          message: `${field}: must have at most ${rule.max} item(s)`,
        };
      }
    }
  }
  return { ok: true, body: cleaned };
};

export type HttpHandler = {
  readonly handleRequest: (req: Request) => Promise<Response>;
  readonly verifyPolicies: () => Promise<readonly PolicyCheckResult[]>;
};

export const createHttpHandler = <
  AuthMeta extends Record<string, unknown> = Record<string, unknown>,
>(config: {
  readonly runtime: SafeScriptRuntime;
  readonly routes?: readonly HttpRoute<AuthMeta>[];
  readonly routesModule?: { readonly module: string; readonly fn?: string };
  readonly authModule?: { readonly module: string; readonly fn?: string };
  readonly authenticate?: (req: {
    readonly method: string;
    readonly authMode: string;
    readonly params: Record<string, string>;
    readonly headers: Record<string, string>;
  }) => Promise<HttpAuthOutcome<AuthMeta>>;
  readonly withLock?: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  readonly healthPath?: string;
  readonly cors?: boolean;
  readonly defaultHeaders?: (
    req: Request,
    url: URL,
  ) => Readonly<Record<string, string>>;
  readonly notFound?: (
    req: Request,
    url: URL,
  ) => Response | Promise<Response>;
  readonly formatValidationError?: (code: string, message: string) => unknown;
  readonly extraPolicies?: readonly RuntimePolicy[];
  readonly secretHostAllowlist?: Readonly<Record<string, readonly string[]>>;
}): HttpHandler => {
  type RouteMatcher = (pathname: string) => Record<string, string> | null;
  type CompiledRoute = HttpRoute<AuthMeta> & { readonly match: RouteMatcher };

  const compilePathMatcher = (path: string): RouteMatcher => {
    if (/[()*?+[\]\\]/.test(path)) {
      const pattern = new URLPattern({ pathname: path });
      return (pathname: string) => {
        const m = pattern.exec({ pathname });
        if (!m) return null;
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(m.pathname.groups)) {
          if (v !== undefined) out[k] = decodeURIComponent(v);
        }
        return out;
      };
    }
    const segs = path.split("/");
    const hasParams = segs.some((s) => s.startsWith(":"));
    if (!hasParams) {
      return (pathname: string) => (pathname === path ? {} : null);
    }
    const paramIndices: Array<readonly [number, string]> = [];
    const literalChecks: Array<readonly [number, string]> = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.startsWith(":")) paramIndices.push([i, s.slice(1)]);
      else literalChecks.push([i, s]);
    }
    const segLen = segs.length;
    return (pathname: string) => {
      const parts = pathname.split("/");
      if (parts.length !== segLen) return null;
      for (let i = 0; i < literalChecks.length; i++) {
        const [idx, expected] = literalChecks[i];
        if (parts[idx] !== expected) return null;
      }
      const out: Record<string, string> = {};
      for (let i = 0; i < paramIndices.length; i++) {
        const [idx, name] = paramIndices[i];
        const raw = parts[idx];
        out[name] = raw.includes("%") ? decodeURIComponent(raw) : raw;
      }
      return out;
    };
  };

  const routeCache: {
    compiled: readonly CompiledRoute[] | null;
    byMethod: Map<string, readonly CompiledRoute[]> | null;
  } = {
    compiled: null,
    byMethod: null,
  };

  const getCompiledRoutes = async (): Promise<readonly CompiledRoute[]> => {
    if (routeCache.compiled) return routeCache.compiled;
    const rawRoutes: readonly HttpRoute<AuthMeta>[] = config.routes ??
      (config.routesModule
        ? await config.runtime.run<readonly HttpRoute<AuthMeta>[]>(
          config.routesModule.module,
          config.routesModule.fn ?? "routes",
          {},
        )
        : []);
    const compiled = rawRoutes.map((r) => ({
      ...r,
      match: compilePathMatcher(r.path),
    }));
    const byMethod = new Map<string, CompiledRoute[]>();
    for (const r of compiled) {
      let list = byMethod.get(r.method);
      if (!list) {
        list = [];
        byMethod.set(r.method, list);
      }
      list.push(r);
    }
    routeCache.compiled = compiled;
    routeCache.byMethod = byMethod;
    return compiled;
  };

  const runAuth = async (req: {
    readonly method: string;
    readonly authMode: string;
    readonly params: Record<string, string>;
    readonly headers: Record<string, string>;
  }): Promise<HttpAuthOutcome<AuthMeta>> => {
    if (config.authenticate) return await config.authenticate(req);
    if (config.authModule) {
      return await config.runtime.run<HttpAuthOutcome<AuthMeta>>(
        config.authModule.module,
        config.authModule.fn ?? "authorize",
        req,
      );
    }
    return { ok: true, context: {} as AuthMeta };
  };

  const handleRequest = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const baseHeaders: Record<string, string> = {
      ...(config.cors
        ? {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods":
            "GET, POST, PATCH, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers":
            "Content-Type, Authorization, Idempotency-Key",
        }
        : {}),
      ...(config.defaultHeaders ? config.defaultHeaders(req, url) : {}),
    };

    if (config.cors && req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: baseHeaders });
    }

    if (
      config.healthPath && req.method === "GET" &&
      url.pathname === config.healthPath
    ) {
      return buildResponse(
        { status: 200, body: { ok: true, runtime: "safescript" } },
        baseHeaders,
      );
    }

    if (!routeCache.byMethod) await getCompiledRoutes();
    const methodRoutes = routeCache.byMethod?.get(req.method) ?? [];
    for (const r of methodRoutes) {
      const params = r.match(url.pathname);
      if (!params) continue;

      const query: Record<string, string> = {};
      for (const [k, v] of url.searchParams) query[k] = v;
      const headers: Record<string, string> = {};
      for (const [k, v] of req.headers) headers[k.toLowerCase()] = v;

      const authRes: HttpAuthOutcome<AuthMeta> =
        r.auth && r.auth !== "none"
          ? await runAuth({
            method: req.method,
            authMode: r.auth,
            params,
            headers,
          })
          : { ok: true, context: {} as AuthMeta };
      if (!authRes.ok) {
        return buildResponse(
          { status: authRes.status, body: authRes.body },
          baseHeaders,
        );
      }
      const authContext = authRes.context;

      const rawText = req.method === "GET" || req.method === "HEAD" ||
          req.method === "DELETE"
        ? ""
        : await req.text();
      const parsedBody = r.rawBody
        ? { body: rawText as unknown, jsonError: false }
        : (() => {
          if (!rawText) return { body: null, jsonError: false };
          try {
            return { body: JSON.parse(rawText), jsonError: false };
          } catch {
            return { body: null, jsonError: true };
          }
        })();

      const validatedBody = r.bodySchema
        ? validateRouteBody(parsedBody.body, parsedBody.jsonError, r.bodySchema)
        : { ok: true as const, body: parsedBody.body };
      if (!validatedBody.ok) {
        const errBody = config.formatValidationError
          ? config.formatValidationError(
            validatedBody.code,
            validatedBody.message,
          )
          : {
            error: { code: validatedBody.code, message: validatedBody.message },
          };
        return buildResponse({ status: 400, body: errBody }, baseHeaders);
      }

      const invoke = () =>
        config.runtime.run<{
          readonly status: number;
          readonly body?: unknown;
          readonly text?: string;
          readonly headers?: Record<string, string>;
        }>(r.module, r.fn, {
          params,
          query,
          headers,
          body: validatedBody.body,
          jsonError: parsedBody.jsonError,
          origin: url.origin,
          pathname: url.pathname,
          ...authContext,
        });

      const lockKey = resolveLockKey(r, params, authContext);
      const result = lockKey && config.withLock
        ? await config.withLock(lockKey, invoke)
        : await invoke();

      return buildResponse(result, baseHeaders);
    }

    if (config.notFound) {
      const res = await config.notFound(req, url);
      const merged = new Headers(res.headers);
      for (const [k, v] of Object.entries(baseHeaders)) {
        if (!merged.has(k)) merged.set(k, v);
      }
      return new Response(res.body, { status: res.status, headers: merged });
    }

    return buildResponse(
      { status: 404, body: { error: "Not found", code: "NOT_FOUND" } },
      baseHeaders,
    );
  };

  const verifyPolicies = async (): Promise<readonly PolicyCheckResult[]> => {
    const compiled = await getCompiledRoutes();
    const policies: readonly RuntimePolicy[] = [
      ...(config.extraPolicies ?? []),
      ...compiled.map((r) => ({
        module: r.module,
        fn: r.fn,
        allowedHosts: r.hosts ?? [],
        allowedSecrets: r.secrets ?? [],
        disallowedEffects: r.readOnly ? ["db:write"] : [],
      })),
    ];
    return await config.runtime.verifyPolicies(
      policies,
      config.secretHostAllowlist,
    );
  };

  return { handleRequest, verifyPolicies };
};

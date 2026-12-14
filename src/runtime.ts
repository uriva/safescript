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
import { computeSignature, type Signature } from "./lang/signature.ts";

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

  const run = async <T = unknown>(
    moduleSpec: string,
    fnName: string,
    args: Record<string, unknown>,
    ctx?: ExecutionContext,
  ): Promise<T> => {
    const program = await load(moduleSpec);
    const execCtx: ExecutionContext = ctx ?? {
      fetch: config.getFetch ? config.getFetch() : globalThis.fetch,
      ...(config.getHostHeaders
        ? { hostHeaders: config.getHostHeaders() }
        : {}),
    };
    return (await interpret(
      program,
      fnName,
      args,
      execCtx,
      registry,
      config.maxSteps ? { maxSteps: config.maxSteps } : undefined,
    )) as T;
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

      const allowedHosts = p.allowedHosts ?? [];
      for (const host of sig.hosts) {
        if (!allowedHosts.includes(host)) {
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
          if (!(secretHosts[secretName] ?? []).includes(host)) {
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

export type HttpRoute<AuthMeta = Record<string, unknown>> = {
  readonly method: string;
  readonly path: string;
  readonly module: string;
  readonly fn: string;
  readonly auth?: string;
  readonly rawBody?: boolean;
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

const jsonResponse = (
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response =>
  status === 204
    ? new Response(null, { status: 204, headers })
    : Response.json(body, { status, headers });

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
  readonly extraPolicies?: readonly RuntimePolicy[];
  readonly secretHostAllowlist?: Readonly<Record<string, readonly string[]>>;
}): HttpHandler => {
  type CompiledRoute = HttpRoute<AuthMeta> & { readonly pattern: URLPattern };
  const routeCache: { compiled: readonly CompiledRoute[] | null } = {
    compiled: null,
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
    routeCache.compiled = rawRoutes.map((r) => ({
      ...r,
      pattern: new URLPattern({ pathname: r.path }),
    }));
    return routeCache.compiled;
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
    if (
      config.healthPath && req.method === "GET" &&
      url.pathname === config.healthPath
    ) {
      return jsonResponse({ ok: true, runtime: "safescript" });
    }

    const compiled = await getCompiledRoutes();
    for (const r of compiled) {
      if (r.method !== req.method) continue;
      const match = r.pattern.exec(url);
      if (!match) continue;

      const params = Object.fromEntries(
        Object.entries(match.pathname.groups)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => [k, decodeURIComponent(v!)]),
      );
      const query = Object.fromEntries(url.searchParams.entries());
      const headers = Object.fromEntries(
        [...req.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]),
      );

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
        return jsonResponse(authRes.body, authRes.status);
      }
      const authContext = authRes.context;

      const rawText = req.method === "GET" || req.method === "HEAD" ||
          req.method === "DELETE"
        ? ""
        : await req.text();
      const body = r.rawBody ? rawText : (() => {
        if (!rawText) return null;
        try {
          return JSON.parse(rawText);
        } catch {
          return null;
        }
      })();

      const invoke = () =>
        config.runtime.run<{
          readonly status: number;
          readonly body?: unknown;
          readonly headers?: Record<string, string>;
        }>(r.module, r.fn, { params, query, headers, body, ...authContext });

      const lockKey = resolveLockKey(r, params, authContext);
      const result = lockKey && config.withLock
        ? await config.withLock(lockKey, invoke)
        : await invoke();

      return jsonResponse(result.body, result.status, result.headers);
    }

    return jsonResponse({ error: "Not found", code: "NOT_FOUND" }, 404);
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

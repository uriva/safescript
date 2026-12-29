import { z } from "zod/v4";
import { op } from "../op.ts";
import { getContext } from "../context.ts";

const defaultUserAgent = "Safescript/1.0";

const HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i;
const SUBDOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

export type SubdomainMode =
  | "none"
  | "wildcard"
  | { readonly fixed: string };

export type HttpRequestOptions = {
  readonly subdomainMode?: SubdomainMode;
};

export const validateSubdomain = (subdomain: string): void => {
  if (
    typeof subdomain !== "string" ||
    subdomain.length === 0 ||
    !SUBDOMAIN_RE.test(subdomain)
  ) {
    throw new Error(`Invalid subdomain '${String(subdomain)}'`);
  }
};

export const validateDeclaredHost = (declaredHost: string): void => {
  if (
    typeof declaredHost !== "string" ||
    declaredHost.length === 0 ||
    !HOST_RE.test(declaredHost)
  ) {
    throw new Error(`Invalid declared host '${declaredHost}'`);
  }
  const colonIdx = declaredHost.indexOf(":");
  if (colonIdx >= 0) {
    const port = Number(declaredHost.slice(colonIdx + 1));
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid port in declared host '${declaredHost}'`);
    }
  }
};

export const buildAndValidateHttpUrl = (params: {
  readonly declaredHost: string;
  readonly subdomain?: string;
  readonly path?: string;
  readonly rawUrl?: string;
}): string => {
  const { declaredHost, subdomain, path, rawUrl } = params;
  validateDeclaredHost(declaredHost);

  if (subdomain !== undefined && subdomain !== "") {
    if (!SUBDOMAIN_RE.test(subdomain)) {
      throw new Error(`Invalid subdomain '${subdomain}'`);
    }
  }

  if (path !== undefined && path !== "") {
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      path.startsWith("/\\")
    ) {
      throw new Error(
        `Invalid HTTP path '${path}': must start with '/' and must not start with '//' or '/\\'`,
      );
    }
  }

  const expectedHost = subdomain
    ? `${subdomain}.${declaredHost}`
    : declaredHost;

  const targetUrl = rawUrl !== undefined && rawUrl !== ""
    ? (SCHEME_RE.test(rawUrl) ? rawUrl : (() => {
      if (rawUrl.startsWith("//") || rawUrl.startsWith("/\\")) {
        throw new Error(
          `Invalid relative URL '${rawUrl}': must not start with '//' or '/\\'`,
        );
      }
      return `https://${expectedHost}${
        rawUrl.startsWith("/") ? "" : "/"
      }${rawUrl}`;
    })())
    : `https://${expectedHost}${path ?? ""}`;

  const parsed = (() => {
    try {
      return new URL(targetUrl);
    } catch {
      throw new Error(`Invalid HTTP URL '${targetUrl}'`);
    }
  })();

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported HTTP protocol '${parsed.protocol}'`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("HTTP URL must not include credentials");
  }

  const colonIdx = expectedHost.indexOf(":");
  const expectedHostname = colonIdx >= 0
    ? expectedHost.slice(0, colonIdx)
    : expectedHost;
  const expectedPort = colonIdx >= 0 ? expectedHost.slice(colonIdx + 1) : "";

  if (parsed.hostname.toLowerCase() !== expectedHostname.toLowerCase()) {
    throw new Error(
      `URL host '${parsed.hostname}' does not match declared op host '${expectedHostname}'`,
    );
  }

  const defaultPort = parsed.protocol === "https:" ? "443" : "80";
  if (expectedPort) {
    if (
      parsed.port !== expectedPort &&
      !(expectedPort === defaultPort && parsed.port === "")
    ) {
      throw new Error(
        `URL port '${parsed.port}' does not match declared op host '${expectedHost}'`,
      );
    }
  } else if (parsed.port !== "") {
    throw new Error(
      `URL port '${parsed.port}' does not match declared op host '${expectedHost}'`,
    );
  }

  return targetUrl;
};

const withDefaultUserAgent = (
  headers?: Record<string, string>,
): Record<string, string> => {
  const hasUserAgent = headers !== undefined &&
    Object.keys(headers).some((k) => k.toLowerCase() === "user-agent");
  return hasUserAgent
    ? headers
    : { "User-Agent": defaultUserAgent, ...(headers ?? {}) };
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_HTTP_REDIRECTS = 5;

const resolveHostHeaders = (
  hostHeaders: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
  declaredHost: string,
  subdomain: string | undefined,
  targetUrl: string,
): Readonly<Record<string, string>> | undefined => {
  if (subdomain || !targetUrl.startsWith("https://") || !hostHeaders) {
    return undefined;
  }
  const lower = declaredHost.toLowerCase();
  if (Object.hasOwn(hostHeaders, lower)) return hostHeaders[lower];
  if (Object.hasOwn(hostHeaders, declaredHost)) return hostHeaders[declaredHost];
  return undefined;
};

const mergeRequestHeaders = (
  userHeaders: Record<string, string> | undefined,
  injected: Readonly<Record<string, string>> | undefined,
): Record<string, string> => {
  const base = withDefaultUserAgent(userHeaders);
  if (!injected) return base;
  const injectedLower = new Set(
    Object.keys(injected).map((k) => k.toLowerCase()),
  );
  const filtered: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (!injectedLower.has(k.toLowerCase())) filtered[k] = v;
  }
  return { ...filtered, ...injected };
};

export const defaultHttpTimeoutMs = 60_000;

const isTimeoutOrAbortError = (e: unknown): boolean =>
  e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError");

export const httpRequest = (
  declaredHost: string,
  options?: HttpRequestOptions,
) => {
  validateDeclaredHost(declaredHost);
  const subdomainMode: SubdomainMode = options?.subdomainMode ?? "none";
  const manifestHost = (() => {
    if (subdomainMode === "none") return declaredHost;
    if (subdomainMode === "wildcard") return `*.${declaredHost}`;
    validateSubdomain(subdomainMode.fixed);
    return `${subdomainMode.fixed}.${declaredHost}`;
  })();
  return op({
    input: z.object({
      path: z.string().optional(),
      url: z.string().optional(),
      method: z.enum(["GET", "POST", "PUT", "DELETE", "PATCH"]).optional()
        .default("GET"),
      headers: z.record(z.string()).optional(),
      body: z.union([z.string(), z.record(z.unknown())]).optional(),
      timeout: z.number().optional(),
      subdomain: z.string().optional(),
    }),
    output: z.object({
      status: z.number(),
      body: z.string(),
      ok: z.boolean(),
      error: z.string(),
    }),
    tags: ["network"],
    resources: { memoryBytes: 1_000_000, runtimeMs: 10_000, diskBytes: 0 },
    hosts: [manifestHost],
    run: async (
      { path, url: rawUrl, method, headers, body, timeout, subdomain },
    ) => {
      if (subdomainMode === "none") {
        if (subdomain !== undefined) {
          throw new Error(
            `Subdomain '${subdomain}' is not allowed for exact host '${declaredHost}'`,
          );
        }
      } else if (subdomainMode === "wildcard") {
        if (typeof subdomain !== "string" || subdomain.length === 0) {
          throw new Error(
            `Wildcard host '*.${declaredHost}' requires a non-empty subdomain`,
          );
        }
      } else {
        if (subdomain !== subdomainMode.fixed) {
          throw new Error(
            `Subdomain '${String(subdomain ?? "")}' does not match fixed subdomain '${subdomainMode.fixed}'`,
          );
        }
      }
      const ms = timeout ?? defaultHttpTimeoutMs;
      const targetUrl = buildAndValidateHttpUrl({
        declaredHost,
        subdomain,
        path,
        rawUrl,
      });
      const bodyString = typeof body === "string"
        ? body
        : typeof body === "object" && body !== null
        ? ("text" in body && typeof body.text === "string"
          ? body.text
          : JSON.stringify(body))
        : undefined;
      try {
        const ctx = getContext();
        const injected = subdomainMode === "none"
          ? resolveHostHeaders(
            ctx.hostHeaders,
            declaredHost,
            subdomain,
            targetUrl,
          )
          : undefined;
        const mergedHeaders = mergeRequestHeaders(headers, injected);
        const signal = AbortSignal.timeout(ms);
        let currentUrl = targetUrl;
        let currentMethod = method ?? "GET";
        let currentBody = bodyString;
        let response: Response | undefined;
        for (let hops = 0; hops <= MAX_HTTP_REDIRECTS; hops++) {
          response = await ctx.fetch(currentUrl, {
            method: currentMethod,
            headers: mergedHeaders,
            body: currentBody,
            redirect: "manual",
            signal,
          });
          if (!REDIRECT_STATUSES.has(response.status)) break;
          const location = response.headers.get("location");
          if (!location) break;
          await response.body?.cancel();
          if (hops === MAX_HTTP_REDIRECTS) {
            return {
              status: 0,
              body: "",
              ok: false,
              error: `Too many HTTP redirects (max ${MAX_HTTP_REDIRECTS})`,
            };
          }
          const nextUrl = new URL(location, currentUrl).href;
          if (
            currentUrl.startsWith("https://") &&
            !nextUrl.startsWith("https://")
          ) {
            return {
              status: 0,
              body: "",
              ok: false,
              error: `Blocked HTTP redirect downgrade from HTTPS to '${nextUrl}'`,
            };
          }
          buildAndValidateHttpUrl({ declaredHost, subdomain, rawUrl: nextUrl });
          currentUrl = nextUrl;
          if (
            response.status === 303 ||
            ((response.status === 301 || response.status === 302) &&
              currentMethod === "POST")
          ) {
            currentMethod = "GET";
            currentBody = undefined;
          }
        }
        const responseBody = await response!.text();
        return {
          status: response!.status,
          body: responseBody,
          ok: true,
          error: "",
        };
      } catch (e) {
        if (isTimeoutOrAbortError(e)) {
          return {
            status: 0,
            body: `REQUEST_TIMEOUT: The request timed out after ${ms}ms.`,
            ok: false,
            error: "REQUEST_TIMEOUT",
          };
        }
        return {
          status: 0,
          body: "",
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    },
  });
};

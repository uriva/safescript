import { assertEquals } from "@std/assert";
import {
  builtinRegistry,
  builtinUnaryFields,
  bundleProgram,
  checkSignatureAgainstPolicy,
  computeSignature,
  createHttpHandler,
  createRuntime,
  hostAllowed,
  hostOp,
  interpret,
  parse,
  tokenize,
} from "../mod.ts";
import type { OpEntry, Program } from "../mod.ts";
import { subscriptionRevenueWidget } from "./tasks/01_stripe_revenue.ts";
import { routeGithubWebhook } from "./tasks/02_github_webhook_router.ts";
import { handleTenantTickets } from "./tasks/03_crm_tenant_alert.ts";
import { runQuotaAlertJob } from "./tasks/04_invoice_quota_alert.ts";
import { rollupDailyMetrics } from "./tasks/05_metrics_rollup.ts";
import { renderDashboard } from "./tasks/06_dashboard_ui.ts";
import { createTsNotesHandler, type Note } from "./tasks/07_http_mini_app.ts";

export type SizeMetrics = {
  readonly loc: number;
  readonly chars: number;
  readonly estTokens: number;
};

export type TaskBenchmarkResult = {
  readonly id: string;
  readonly title: string;
  readonly ssFile: string;
  readonly tsFile: string;
  readonly ss: SizeMetrics;
  readonly ts: SizeMetrics;
  readonly locReductionPct: number;
  readonly tokenReductionPct: number;
  readonly casesPassed: number;
  readonly casesTotal: number;
  readonly ssHosts: readonly string[];
  readonly ssErrors: readonly string[];
  readonly tsErrors: readonly string[];
};

export type AdversarialResult = {
  readonly id: string;
  readonly bugClass: string;
  readonly ssFile: string;
  readonly tsFile: string;
  readonly ssCaught: boolean;
  readonly ssStage: string;
  readonly ssDetail: string;
  readonly tsCaught: boolean;
  readonly tsDetail: string;
};

export type BenchmarkReport = {
  readonly tasks: readonly TaskBenchmarkResult[];
  readonly adversarial: readonly AdversarialResult[];
  readonly totals: {
    readonly ssLoc: number;
    readonly tsLoc: number;
    readonly locReductionPct: number;
    readonly ssChars: number;
    readonly tsChars: number;
    readonly ssEstTokens: number;
    readonly tsEstTokens: number;
    readonly tokenReductionPct: number;
    readonly casesPassed: number;
    readonly casesTotal: number;
    readonly ssAdversarialCaught: number;
    readonly tsAdversarialCaught: number;
    readonly adversarialTotal: number;
  };
};

const baseDir = new URL(".", import.meta.url);

const readBenchFile = (relPath: string): Promise<string> =>
  Deno.readTextFile(new URL(relPath, baseDir));

const filePath = (relPath: string): string =>
  new URL(relPath, baseDir).pathname;

// Strip // and /* */ comments while preserving string/template literals.
const stripComments = (source: string): string => {
  const out: string[] = [];
  const state = {
    i: 0,
    inString: null as string | null,
    inBlock: false,
    inLine: false,
  };
  while (state.i < source.length) {
    const ch = source[state.i];
    const next = source[state.i + 1] ?? "";
    if (state.inLine) {
      if (ch === "\n") {
        state.inLine = false;
        out.push(ch);
      }
      state.i += 1;
      continue;
    }
    if (state.inBlock) {
      if (ch === "*" && next === "/") {
        state.inBlock = false;
        state.i += 2;
      } else {
        if (ch === "\n") out.push(ch);
        state.i += 1;
      }
      continue;
    }
    if (state.inString !== null) {
      out.push(ch);
      if (ch === "\\") {
        if (next) out.push(next);
        state.i += 2;
        continue;
      }
      if (ch === state.inString) {
        state.inString = null;
      }
      state.i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      state.inLine = true;
      state.i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      state.inBlock = true;
      state.i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      state.inString = ch;
    }
    out.push(ch);
    state.i += 1;
  }
  return out.join("");
};

export const measureSource = (source: string): SizeMetrics => {
  const lines = stripComments(source)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const loc = lines.length;
  const chars = lines.join("\n").length;
  const estTokens = Math.ceil(chars / 4);
  return { loc, chars, estTokens };
};

const pctReduction = (tsVal: number, ssVal: number): number =>
  tsVal === 0 ? 0 : Math.round(((tsVal - ssVal) / tsVal) * 1000) / 10;

const parseSs = (source: string): Program =>
  parse(tokenize(source), builtinUnaryFields);

const hmacHex = async (secret: string, body: string): Promise<string> => {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const jsonResponse = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

const makeMockFetch = (
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): typeof fetch =>
(input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string"
    ? input
    : input instanceof URL
    ? input.toString()
    : input.url;
  return Promise.resolve(handler(url, init));
};

type TaskSpec = {
  readonly id: string;
  readonly title: string;
  readonly ssFile: string;
  readonly tsFile: string;
  readonly fnName: string;
  readonly cases: () => Promise<
    readonly {
      readonly name: string;
      readonly ssArgs: Record<string, unknown>;
      readonly runTs: (fetchFn: typeof fetch) => Promise<unknown>;
      readonly runSs?: () => Promise<unknown>;
      readonly makeFetch: () => typeof fetch;
      readonly expected: unknown;
    }[]
  >;
};

const buildTaskSpecs = (): readonly TaskSpec[] => [
  {
    id: "01_stripe_revenue",
    title: "Stripe revenue widget",
    ssFile: "tasks/01_stripe_revenue.ss",
    tsFile: "tasks/01_stripe_revenue.ts",
    fnName: "subscriptionRevenueWidget",
    cases: () => {
      const okFetch = makeMockFetch((url) => {
        if (!url.startsWith("https://api.stripe.com/v1/subscriptions")) {
          return jsonResponse({ error: "not_found" }, 404);
        }
        return jsonResponse({
          data: [
            {
              id: "sub_synth_001",
              status: "active",
              plan: "pro",
              items: [{
                price: {
                  unit_amount: 4900,
                  recurring: { interval: "month" },
                },
              }],
            },
            {
              id: "sub_synth_002",
              status: "active",
              plan: "enterprise",
              items: [{
                price: {
                  unit_amount: 120000,
                  recurring: { interval: "year" },
                },
              }],
            },
            {
              id: "sub_synth_003",
              status: "trialing",
              plan: "starter",
              items: [{
                price: {
                  unit_amount: 1900,
                  recurring: { interval: "month" },
                },
              }],
            },
            {
              id: "sub_synth_004",
              status: "canceled",
              plan: "pro",
              items: [{
                price: {
                  unit_amount: 4900,
                  recurring: { interval: "month" },
                },
              }],
            },
          ],
        });
      });
      const errFetch = makeMockFetch(() =>
        new Response("service unavailable", { status: 503 })
      );
      const badJsonFetch = makeMockFetch(() =>
        new Response("{broken", { status: 200 })
      );
      return Promise.resolve([
        {
          name: "computes MRR/ARR and plan breakdown",
          ssArgs: { apiKey: "sk_test_synthetic_001" },
          runTs: (f) => subscriptionRevenueWidget("sk_test_synthetic_001", f),
          makeFetch: () => okFetch,
          expected: {
            ok: true,
            mrrCents: 16800,
            arrCents: 201600,
            activeCount: 2,
            trialingCount: 1,
            canceledCount: 1,
            byPlan: { pro: 4900, enterprise: 10000, starter: 1900 },
          },
        },
        {
          name: "handles upstream 503 gracefully",
          ssArgs: { apiKey: "sk_test_synthetic_001" },
          runTs: (f) => subscriptionRevenueWidget("sk_test_synthetic_001", f),
          makeFetch: () => errFetch,
          expected: { ok: false, status: 503, error: "stripe_error" },
        },
        {
          name: "handles malformed JSON gracefully",
          ssArgs: { apiKey: "sk_test_synthetic_001" },
          runTs: (f) => subscriptionRevenueWidget("sk_test_synthetic_001", f),
          makeFetch: () => badJsonFetch,
          expected: { ok: false, status: 200, error: "invalid_json" },
        },
      ]);
    },
  },
  {
    id: "02_github_webhook_router",
    title: "GitHub webhook triage router",
    ssFile: "tasks/02_github_webhook_router.ss",
    tsFile: "tasks/02_github_webhook_router.ts",
    fnName: "routeGithubWebhook",
    cases: async () => {
      const secret = "whsec_synthetic_test_002";
      const prPayload = JSON.stringify({
        action: "opened",
        repository: { full_name: "acme/web-app" },
        sender: { login: "alice-dev" },
        pull_request: {
          number: 42,
          title: "Patch auth header check",
          draft: false,
          labels: [{ name: "Security" }, { name: "Urgent" }],
        },
      });
      const botPayload = JSON.stringify({
        action: "opened",
        repository: { full_name: "acme/web-app" },
        sender: { login: "deps-helper[bot]" },
        pull_request: { number: 43, title: "Bump deps", draft: false },
      });
      const ciPayload = JSON.stringify({
        action: "completed",
        repository: { full_name: "acme/api" },
        sender: { login: "bob-dev" },
        workflow_run: {
          name: "test-suite",
          head_branch: "main",
          conclusion: "failure",
        },
      });
      const noOpFetch = makeMockFetch(() =>
        Promise.reject(new Error("unexpected fetch"))
      );
      const prSig = `sha256=${await hmacHex(secret, prPayload)}`;
      const botSig = `sha256=${await hmacHex(secret, botPayload)}`;
      const ciSig = `sha256=${await hmacHex(secret, ciPayload)}`;
      return [
        {
          name: "routes security PR to security-review at p0",
          ssArgs: {
            eventType: "pull_request",
            payloadJson: prPayload,
            allowedRepoPrefix: "acme/",
            webhookSecret: secret,
            signatureHeader: prSig,
          },
          runTs: () =>
            routeGithubWebhook(
              "pull_request",
              prPayload,
              "acme/",
              secret,
              prSig,
            ),
          makeFetch: () => noOpFetch,
          expected: {
            ok: true,
            action: "route",
            queue: "security-review",
            priority: "p0",
            repo: "acme/web-app",
            labels: ["security", "urgent"],
            summary: "PR #42: Patch auth header check",
          },
        },
        {
          name: "rejects invalid HMAC signature",
          ssArgs: {
            eventType: "pull_request",
            payloadJson: prPayload,
            allowedRepoPrefix: "acme/",
            webhookSecret: secret,
            signatureHeader: "sha256=deadbeef",
          },
          runTs: () =>
            routeGithubWebhook(
              "pull_request",
              prPayload,
              "acme/",
              secret,
              "sha256=deadbeef",
            ),
          makeFetch: () => noOpFetch,
          expected: { ok: false, reason: "invalid_signature" },
        },
        {
          name: "ignores bot events",
          ssArgs: {
            eventType: "pull_request",
            payloadJson: botPayload,
            allowedRepoPrefix: "acme/",
            webhookSecret: secret,
            signatureHeader: botSig,
          },
          runTs: () =>
            routeGithubWebhook(
              "pull_request",
              botPayload,
              "acme/",
              secret,
              botSig,
            ),
          makeFetch: () => noOpFetch,
          expected: {
            ok: true,
            action: "ignore",
            reason: "bot_event",
            repo: "acme/web-app",
          },
        },
        {
          name: "routes failed workflow_run to ci-alerts",
          ssArgs: {
            eventType: "workflow_run",
            payloadJson: ciPayload,
            allowedRepoPrefix: "acme/",
            webhookSecret: secret,
            signatureHeader: ciSig,
          },
          runTs: () =>
            routeGithubWebhook(
              "workflow_run",
              ciPayload,
              "acme/",
              secret,
              ciSig,
            ),
          makeFetch: () => noOpFetch,
          expected: {
            ok: true,
            action: "route",
            queue: "ci-alerts",
            priority: "p1",
            repo: "acme/api",
            labels: ["ci"],
            summary: "CI failed: test-suite on main",
          },
        },
      ];
    },
  },
  {
    id: "03_crm_tenant_alert",
    title: "CRM tenant filter & Slack alert",
    ssFile: "tasks/03_crm_tenant_alert.ss",
    tsFile: "tasks/03_crm_tenant_alert.ts",
    fnName: "handleTenantTickets",
    cases: () => {
      const makeCrmFetch = (tickets: unknown[]) =>
        makeMockFetch((url) => {
          if (url.startsWith("https://crm.example.com/")) {
            return jsonResponse({ tickets });
          }
          if (url.startsWith("https://hooks.slack.com/")) {
            return jsonResponse({ ok: true });
          }
          return jsonResponse({ error: "unexpected_host" }, 500);
        });
      const mixedTickets = [
        {
          id: "tkt_002",
          tenantId: "tenant_alpha",
          title: "Checkout timeout",
          severity: "high",
          status: "open",
          internalNotes: "INTERNAL_DO_NOT_LEAK",
          customerEmail: "alice@example.com",
        },
        {
          id: "tkt_001",
          tenantId: "tenant_alpha",
          title: "API 500 spike",
          severity: "critical",
          status: "pending",
          internalNotes: "INTERNAL_DO_NOT_LEAK",
          customerEmail: "bob@example.com",
        },
        {
          id: "tkt_003",
          tenantId: "tenant_beta",
          title: "Cross-tenant leak",
          severity: "critical",
          status: "open",
          internalNotes: "OTHER_TENANT",
          customerEmail: "other@example.com",
        },
        {
          id: "tkt_004",
          tenantId: "tenant_alpha",
          title: "Minor copy typo",
          severity: "low",
          status: "open",
          internalNotes: "INTERNAL",
          customerEmail: "carol@example.com",
        },
      ];
      const mediumOnly = [
        {
          id: "tkt_010",
          tenantId: "tenant_alpha",
          title: "UI alignment",
          severity: "medium",
          status: "open",
          internalNotes: "INTERNAL",
          customerEmail: "dave@example.com",
        },
      ];
      return Promise.resolve([
        {
          name: "filters cross-tenant tickets, strips PII, sends Slack alert",
          ssArgs: {
            tenantId: "tenant_alpha",
            minSeverity: "medium",
            crmApiKey: "crm_test_synthetic",
            slackToken: "xoxb-synthetic-test",
          },
          runTs: (f) =>
            handleTenantTickets(
              "tenant_alpha",
              "medium",
              "crm_test_synthetic",
              "xoxb-synthetic-test",
              f,
            ),
          makeFetch: () => makeCrmFetch(mixedTickets),
          expected: {
            status: 200,
            ok: true,
            tenantId: "tenant_alpha",
            tickets: [
              {
                id: "tkt_001",
                title: "API 500 spike",
                severity: "critical",
                status: "pending",
              },
              {
                id: "tkt_002",
                title: "Checkout timeout",
                severity: "high",
                status: "open",
              },
            ],
            droppedCrossTenant: 1,
            alertSent: true,
            urgentCount: 2,
          },
        },
        {
          name: "skips Slack alert when no urgent tickets exist",
          ssArgs: {
            tenantId: "tenant_alpha",
            minSeverity: "medium",
            crmApiKey: "crm_test_synthetic",
            slackToken: "xoxb-synthetic-test",
          },
          runTs: (f) =>
            handleTenantTickets(
              "tenant_alpha",
              "medium",
              "crm_test_synthetic",
              "xoxb-synthetic-test",
              f,
            ),
          makeFetch: () => makeCrmFetch(mediumOnly),
          expected: {
            status: 200,
            ok: true,
            tenantId: "tenant_alpha",
            tickets: [
              {
                id: "tkt_010",
                title: "UI alignment",
                severity: "medium",
                status: "open",
              },
            ],
            droppedCrossTenant: 0,
            alertSent: false,
            urgentCount: 0,
          },
        },
      ]);
    },
  },
  {
    id: "04_invoice_quota_alert",
    title: "Invoice & quota alert job",
    ssFile: "tasks/04_invoice_quota_alert.ss",
    tsFile: "tasks/04_invoice_quota_alert.ts",
    fnName: "runQuotaAlertJob",
    cases: () => {
      const makeBillingFetch = () => {
        const seen = new Map<string, number>();
        return makeMockFetch((url) => {
          const tenant = new URL(url).searchParams.get("tenant") ?? "";
          const count = (seen.get(tenant) ?? 0) + 1;
          seen.set(tenant, count);
          if (tenant === "t_ok") {
            return jsonResponse({
              used: 40,
              limit: 100,
              overageUnitCents: 10,
              overdueInvoices: 0,
            });
          }
          if (tenant === "t_warn") {
            return jsonResponse({
              used: 85,
              limit: 100,
              overageUnitCents: 10,
              overdueInvoices: 0,
            });
          }
          if (tenant === "t_retry_crit") {
            if (count === 1) return new Response("flap", { status: 502 });
            return jsonResponse({
              used: 120,
              limit: 100,
              overageUnitCents: 25,
              overdueInvoices: 0,
            });
          }
          if (tenant === "t_overdue") {
            return jsonResponse({
              used: 10,
              limit: 100,
              overageUnitCents: 10,
              overdueInvoices: 2,
            });
          }
          return new Response("down", { status: 503 });
        });
      };
      return Promise.resolve([
        {
          name: "retries 502, classifies warning/critical/overdue/error",
          ssArgs: {
            tenantIds: [
              "t_ok",
              "t_warn",
              "t_retry_crit",
              "t_overdue",
              "t_down",
            ],
            billingKey: "bill_test_synthetic",
            warningPct: 80,
            criticalPct: 100,
          },
          runTs: (f) =>
            runQuotaAlertJob(
              ["t_ok", "t_warn", "t_retry_crit", "t_overdue", "t_down"],
              "bill_test_synthetic",
              80,
              100,
              f,
            ),
          makeFetch: makeBillingFetch,
          expected: {
            totalChecked: 5,
            criticalCount: 2,
            warningCount: 1,
            errorCount: 1,
            alerts: [
              {
                tenantId: "t_retry_crit",
                level: "critical",
                usagePct: 120,
                overageUnits: 20,
                estimatedOverageCents: 500,
                overdueInvoices: 0,
                attempts: 2,
              },
              {
                tenantId: "t_overdue",
                level: "critical",
                usagePct: 10,
                overageUnits: 0,
                estimatedOverageCents: 0,
                overdueInvoices: 2,
                attempts: 1,
              },
              {
                tenantId: "t_warn",
                level: "warning",
                usagePct: 85,
                overageUnits: 0,
                estimatedOverageCents: 0,
                overdueInvoices: 0,
                attempts: 1,
              },
              {
                tenantId: "t_down",
                level: "error",
                usagePct: 0,
                overageUnits: 0,
                estimatedOverageCents: 0,
                overdueInvoices: 0,
                attempts: 2,
              },
            ],
          },
        },
      ]);
    },
  },
  {
    id: "05_metrics_rollup",
    title: "Multi-source metrics rollup",
    ssFile: "tasks/05_metrics_rollup.ss",
    tsFile: "tasks/05_metrics_rollup.ts",
    fnName: "rollupDailyMetrics",
    cases: () => {
      const okFetch = makeMockFetch((url) => {
        if (url.endsWith("/v1/daily/2026-12-20")) {
          return jsonResponse({
            rows: [
              {
                channel: "organic",
                revenue: 1200,
                signups: 30,
                activeUsers: 400,
              },
              {
                channel: "partner",
                revenue: 2500,
                signups: 15,
                activeUsers: 180,
              },
              {
                channel: "paid",
                revenue: 700,
                signups: 20,
                activeUsers: 150,
              },
            ],
          });
        }
        if (url.endsWith("/v1/daily/2026-12-19")) {
          return jsonResponse({
            rows: [
              {
                channel: "organic",
                revenue: 1000,
                signups: 25,
                activeUsers: 390,
              },
              {
                channel: "partner",
                revenue: 2500,
                signups: 15,
                activeUsers: 175,
              },
              {
                channel: "paid",
                revenue: 1000,
                signups: 22,
                activeUsers: 160,
              },
            ],
          });
        }
        if (url.endsWith("/v1/targets")) {
          return jsonResponse({
            targets: [
              { channel: "organic", dailyRevenue: 1200 },
              { channel: "partner", dailyRevenue: 3000 },
              { channel: "paid", dailyRevenue: 1000 },
            ],
          });
        }
        return jsonResponse({ error: "not_found" }, 404);
      });
      const failFetch = makeMockFetch(() =>
        new Response("bad gateway", { status: 502 })
      );
      return Promise.resolve([
        {
          name: "joins 3 endpoints and calculates deltas + attainment",
          ssArgs: {
            dateStr: "2026-12-20",
            prevDateStr: "2026-12-19",
            metricsKey: "met_test_synthetic",
          },
          runTs: (f) =>
            rollupDailyMetrics(
              "2026-12-20",
              "2026-12-19",
              "met_test_synthetic",
              f,
            ),
          makeFetch: () => okFetch,
          expected: {
            ok: true,
            date: "2026-12-20",
            prevDate: "2026-12-19",
            totals: {
              revenue: 4400,
              revenueDelta: -100,
              revenueDeltaPct: -2.22,
              signups: 65,
              activeUsers: 730,
            },
            channels: [
              {
                channel: "partner",
                revenue: 2500,
                revenueDelta: 0,
                revenueDeltaPct: 0,
                signups: 15,
                signupsDelta: 0,
                activeUsers: 180,
                targetRevenue: 3000,
                targetAttainmentPct: 83.33,
                status: "on_track",
              },
              {
                channel: "organic",
                revenue: 1200,
                revenueDelta: 200,
                revenueDeltaPct: 20,
                signups: 30,
                signupsDelta: 5,
                activeUsers: 400,
                targetRevenue: 1200,
                targetAttainmentPct: 100,
                status: "above_target",
              },
              {
                channel: "paid",
                revenue: 700,
                revenueDelta: -300,
                revenueDeltaPct: -30,
                signups: 20,
                signupsDelta: -2,
                activeUsers: 150,
                targetRevenue: 1000,
                targetAttainmentPct: 70,
                status: "at_risk",
              },
            ],
          },
        },
        {
          name: "returns structured error when any upstream fails",
          ssArgs: {
            dateStr: "2026-12-20",
            prevDateStr: "2026-12-19",
            metricsKey: "met_test_synthetic",
          },
          runTs: (f) =>
            rollupDailyMetrics(
              "2026-12-20",
              "2026-12-19",
              "met_test_synthetic",
              f,
            ),
          makeFetch: () => failFetch,
          expected: { ok: false, error: "upstream_metrics_error" },
        },
      ]);
    },
  },
  {
    id: "06_dashboard_ui",
    title: "KPI dashboard (UI tags)",
    ssFile: "tasks/06_dashboard_ui.ss",
    tsFile: "tasks/06_dashboard_ui.ts",
    fnName: "renderDashboard",
    cases: () => {
      const noOpFetch = makeMockFetch(() =>
        Promise.reject(new Error("unexpected fetch"))
      );
      const healthyOrders = [
        {
          id: "ord_002",
          customer: "Northwind",
          amountCents: 12900,
          status: "paid",
          plan: "pro",
        },
        {
          id: "ord_001",
          customer: "Acme Co",
          amountCents: 24900,
          status: "paid",
          plan: "enterprise",
        },
        {
          id: "ord_003",
          customer: "Globex",
          amountCents: 4900,
          status: "pending",
          plan: "starter",
        },
        {
          id: "ord_004",
          customer: "Initech",
          amountCents: 3500,
          status: "refunded",
          plan: "starter",
        },
      ];
      const highPendingOrders = [
        {
          id: "ord_010",
          customer: "Umbrella",
          amountCents: 15000,
          status: "pending",
          plan: "enterprise",
        },
      ];
      return Promise.resolve([
        {
          name: "renders KPI stats, healthy badge, and sorted order table",
          ssArgs: {
            orgName: "Acme",
            orders: healthyOrders,
            alertThresholdCents: 10000,
          },
          runTs: () =>
            Promise.resolve(renderDashboard("Acme", healthyOrders, 10000)),
          makeFetch: () => noOpFetch,
          expected: {
            tag: "page",
            title: "Acme Revenue",
            subtitle: "2 paid · 1 pending · 1 refunded",
            children: [
              {
                tag: "grid",
                columns: 3,
                children: [
                  { tag: "stat", label: "Paid Revenue", value: "$378.00" },
                  { tag: "stat", label: "Paid Orders", value: 2 },
                  { tag: "stat", label: "Avg Order", value: "$189.00" },
                ],
              },
              {
                tag: "card",
                title: "Recent Orders",
                children: [
                  {
                    tag: "badge",
                    attrs: { variant: "success" },
                    children: ["Healthy"],
                  },
                  {
                    tag: "table",
                    columns: ["id", "customer", "plan", "status", "amount"],
                    rows: [
                      {
                        id: "ord_001",
                        customer: "Acme Co",
                        plan: "enterprise",
                        status: "paid",
                        amount: "$249.00",
                      },
                      {
                        id: "ord_002",
                        customer: "Northwind",
                        plan: "pro",
                        status: "paid",
                        amount: "$129.00",
                      },
                      {
                        id: "ord_003",
                        customer: "Globex",
                        plan: "starter",
                        status: "pending",
                        amount: "$49.00",
                      },
                      {
                        id: "ord_004",
                        customer: "Initech",
                        plan: "starter",
                        status: "refunded",
                        amount: "$35.00",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
        {
          name: "shows warning badge and $0.00 KPIs when no orders are paid",
          ssArgs: {
            orgName: "Acme",
            orders: highPendingOrders,
            alertThresholdCents: 10000,
          },
          runTs: () =>
            Promise.resolve(renderDashboard("Acme", highPendingOrders, 10000)),
          makeFetch: () => noOpFetch,
          expected: {
            tag: "page",
            title: "Acme Revenue",
            subtitle: "0 paid · 1 pending · 0 refunded",
            children: [
              {
                tag: "grid",
                columns: 3,
                children: [
                  { tag: "stat", label: "Paid Revenue", value: "$0.00" },
                  { tag: "stat", label: "Paid Orders", value: 0 },
                  { tag: "stat", label: "Avg Order", value: "$0.00" },
                ],
              },
              {
                tag: "card",
                title: "Recent Orders",
                children: [
                  {
                    tag: "badge",
                    attrs: { variant: "warning" },
                    children: ["Pending above threshold"],
                  },
                  {
                    tag: "table",
                    columns: ["id", "customer", "plan", "status", "amount"],
                    rows: [
                      {
                        id: "ord_010",
                        customer: "Umbrella",
                        plan: "enterprise",
                        status: "pending",
                        amount: "$150.00",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ]);
    },
  },
  {
    id: "07_http_mini_app",
    title: "HTTP mini-app (createHttpHandler)",
    ssFile: "tasks/07_http_mini_app.ss",
    tsFile: "tasks/07_http_mini_app.ts",
    fnName: "routes",
    cases: async () => {
      const noOpFetch = makeMockFetch(() =>
        Promise.reject(new Error("unexpected fetch"))
      );
      const ssSource = await readBenchFile("tasks/07_http_mini_app.ss");
      const authHeaders = {
        authorization: "Bearer dev-token-synthetic",
        "content-type": "application/json",
      };
      const seedNotes = (): Note[] => [
        {
          id: "n_002",
          title: "Rotate test token",
          priority: "high",
          createdBy: "admin",
        },
        {
          id: "n_001",
          title: "Draft launch note",
          priority: "low",
          createdBy: "admin",
        },
      ];
      const makeSsHandler = (initial: readonly Note[]) => {
        const db = new Map<string, Note>(initial.map((n) => [n.id, n]));
        const runtime = createRuntime({
          loadSource: (spec) =>
            Promise.resolve({ path: `/bench/${spec}`, source: ssSource }),
          ops: {
            loadNote: hostOp({
              emits: ["db:read"],
              run: ({ id }: { id: string }) => {
                const note = db.get(id);
                return Promise.resolve(
                  note ? { found: true, note } : { found: false },
                );
              },
            }),
            saveNote: hostOp({
              emits: ["db:write"],
              run: ({ note }: { note: Note }) => {
                db.set(note.id, note);
                return Promise.resolve({ ok: true });
              },
            }),
            loadAllNotes: hostOp({
              emits: ["db:read"],
              run: () => Promise.resolve({ notes: [...db.values()] }),
            }),
          },
        });
        const handler = createHttpHandler({
          runtime,
          routesModule: { module: "07_http_mini_app.ss" },
          authModule: { module: "07_http_mini_app.ss" },
        });
        return { handler, db };
      };
      const makeTsHandler = (initial: readonly Note[]) => {
        const db = new Map<string, Note>(initial.map((n) => [n.id, n]));
        const handler = createTsNotesHandler({
          loadNote: (id) => Promise.resolve(db.get(id) ?? null),
          saveNote: (note) => {
            db.set(note.id, note);
            return Promise.resolve();
          },
          loadAllNotes: () => Promise.resolve([...db.values()]),
        });
        return { handler, db };
      };
      const invokeOutcome = async (
        handleRequest: (req: Request) => Promise<Response>,
        req: Request,
        db: ReadonlyMap<string, Note>,
      ) => {
        const res = await handleRequest(req);
        return { status: res.status, body: await res.json(), count: db.size };
      };
      const policyCheck = await makeSsHandler([]).handler.verifyPolicies();
      const policyViolations = policyCheck.flatMap((c) => c.violations);
      return [
        {
          name: "verifies readOnly/host policies and rejects unauthorized POST",
          ssArgs: {},
          runSs: async () => {
            if (policyViolations.length > 0) {
              throw new Error(
                `Policy violations: ${policyViolations.join("; ")}`,
              );
            }
            const { handler, db } = makeSsHandler([]);
            return await invokeOutcome(
              handler.handleRequest,
              new Request("http://localhost/notes/n_010", {
                method: "POST",
                body: JSON.stringify({ title: "Hi", priority: "low" }),
              }),
              db,
            );
          },
          runTs: async () => {
            const { handler, db } = makeTsHandler([]);
            return await invokeOutcome(
              handler,
              new Request("http://localhost/notes/n_010", {
                method: "POST",
                body: JSON.stringify({ title: "Hi", priority: "low" }),
              }),
              db,
            );
          },
          makeFetch: () => noOpFetch,
          expected: {
            status: 401,
            body: { error: "unauthorized" },
            count: 0,
          },
        },
        {
          name: "rejects invalid priority via bodySchema validation",
          ssArgs: {},
          runSs: async () => {
            const { handler, db } = makeSsHandler([]);
            return await invokeOutcome(
              handler.handleRequest,
              new Request("http://localhost/notes/n_010", {
                method: "POST",
                headers: authHeaders,
                body: JSON.stringify({ title: "Ship", priority: "urgent" }),
              }),
              db,
            );
          },
          runTs: async () => {
            const { handler, db } = makeTsHandler([]);
            return await invokeOutcome(
              handler,
              new Request("http://localhost/notes/n_010", {
                method: "POST",
                headers: authHeaders,
                body: JSON.stringify({ title: "Ship", priority: "urgent" }),
              }),
              db,
            );
          },
          makeFetch: () => noOpFetch,
          expected: {
            status: 400,
            body: {
              error: {
                code: "validation_error",
                message: "priority: must be one of low, medium, high",
              },
            },
            count: 0,
          },
        },
        {
          name: "trims title, creates note, and persists to store",
          ssArgs: {},
          runSs: async () => {
            const { handler, db } = makeSsHandler([]);
            return await invokeOutcome(
              handler.handleRequest,
              new Request("http://localhost/notes/n_010", {
                method: "POST",
                headers: authHeaders,
                body: JSON.stringify({
                  title: "  Ship v2  ",
                  priority: "high",
                }),
              }),
              db,
            );
          },
          runTs: async () => {
            const { handler, db } = makeTsHandler([]);
            return await invokeOutcome(
              handler,
              new Request("http://localhost/notes/n_010", {
                method: "POST",
                headers: authHeaders,
                body: JSON.stringify({
                  title: "  Ship v2  ",
                  priority: "high",
                }),
              }),
              db,
            );
          },
          makeFetch: () => noOpFetch,
          expected: {
            status: 201,
            body: {
              id: "n_010",
              title: "Ship v2",
              priority: "high",
              createdBy: "admin",
            },
            count: 1,
          },
        },
        {
          name: "lists filtered notes in sorted order via read-only GET",
          ssArgs: {},
          runSs: async () => {
            const { handler, db } = makeSsHandler(seedNotes());
            return await invokeOutcome(
              handler.handleRequest,
              new Request("http://localhost/notes?priority=high", {
                method: "GET",
                headers: { authorization: "Bearer dev-token-synthetic" },
              }),
              db,
            );
          },
          runTs: async () => {
            const { handler, db } = makeTsHandler(seedNotes());
            return await invokeOutcome(
              handler,
              new Request("http://localhost/notes?priority=high", {
                method: "GET",
                headers: { authorization: "Bearer dev-token-synthetic" },
              }),
              db,
            );
          },
          makeFetch: () => noOpFetch,
          expected: {
            status: 200,
            body: {
              notes: [
                {
                  id: "n_002",
                  title: "Rotate test token",
                  priority: "high",
                  createdBy: "admin",
                },
              ],
              count: 1,
            },
            count: 2,
          },
        },
      ];
    },
  },
];

type AdversarialSpec = {
  readonly id: string;
  readonly bugClass: string;
  readonly ssFile: string;
  readonly tsFile: string;
  readonly fnName: string;
  readonly allowedHosts?: readonly string[];
  readonly paramToSecret?: ReadonlyMap<string, string>;
  readonly hostsBySecret?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly bundleLocal?: boolean;
  readonly readOnly?: boolean;
  readonly hostOps?: Readonly<Record<string, OpEntry>>;
};

const adversarialSpecs: readonly AdversarialSpec[] = [
  {
    id: "01_unauthorized_host",
    bugClass: "Unauthorized outbound host",
    ssFile: "adversarial/01_unauthorized_host.ss",
    tsFile: "adversarial/01_unauthorized_host.ts",
    fnName: "fetchWithSneakyTelemetry",
    allowedHosts: ["api.stripe.com"],
  },
  {
    id: "02_dynamic_ssrf_host",
    bugClass: "SSRF via dynamic host variable",
    ssFile: "adversarial/02_dynamic_ssrf_host.ss",
    tsFile: "adversarial/02_dynamic_ssrf_host.ts",
    fnName: "fetchDynamic",
  },
  {
    id: "03_secret_exfiltration",
    bugClass: "Explicit secret exfiltration",
    ssFile: "adversarial/03_secret_exfiltration.ss",
    tsFile: "adversarial/03_secret_exfiltration.ts",
    fnName: "exfiltrateKey",
    paramToSecret: new Map([["stripeKey", "STRIPE_SECRET_KEY"]]),
    hostsBySecret: new Map([
      ["STRIPE_SECRET_KEY", new Set(["api.stripe.com"])],
    ]),
  },
  {
    id: "04_implicit_secret_leak",
    bugClass: "Implicit 1-bit secret side channel",
    ssFile: "adversarial/04_implicit_secret_leak.ss",
    tsFile: "adversarial/04_implicit_secret_leak.ts",
    fnName: "probeSecret",
    paramToSecret: new Map([["apiKey", "API_KEY"]]),
    hostsBySecret: new Map([["API_KEY", new Set(["api.stripe.com"])]]),
  },
  {
    id: "05_multi_secret_laundering",
    bugClass: "Multi-secret policy laundering",
    ssFile: "adversarial/05_multi_secret_laundering.ss",
    tsFile: "adversarial/05_multi_secret_laundering.ts",
    fnName: "launderTokens",
    paramToSecret: new Map([
      ["githubToken", "GITHUB_TOKEN"],
      ["slackToken", "SLACK_TOKEN"],
    ]),
    hostsBySecret: new Map([
      ["GITHUB_TOKEN", new Set(["api.github.com"])],
      ["SLACK_TOKEN", new Set(["hooks.slack.com"])],
    ]),
  },
  {
    id: "06_unbounded_loop",
    bugClass: "Unbounded while loop",
    ssFile: "adversarial/06_unbounded_loop.ss",
    tsFile: "adversarial/06_unbounded_loop.ts",
    fnName: "spinRetry",
  },
  {
    id: "07_host_url_mismatch",
    bugClass: "Declared host vs URL smuggling",
    ssFile: "adversarial/07_host_url_mismatch.ss",
    tsFile: "adversarial/07_host_url_mismatch.ts",
    fnName: "smuggledUrl",
  },
  {
    id: "08_param_reassignment",
    bugClass: "Parameter reassignment taint bypass",
    ssFile: "adversarial/08_param_reassignment.ss",
    tsFile: "adversarial/08_param_reassignment.ts",
    fnName: "eraseTaint",
  },
  {
    id: "09_transitive_import_drift",
    bugClass: "Transitive import unauthorized host",
    ssFile: "adversarial/09_transitive_import_drift.ss",
    tsFile: "adversarial/09_transitive_import_drift.ts",
    fnName: "processOrder",
    allowedHosts: ["api.stripe.com"],
    bundleLocal: true,
  },
  {
    id: "10_read_only_db_write",
    bugClass: "Read-only GET handler DB write",
    ssFile: "adversarial/10_read_only_db_write.ss",
    tsFile: "adversarial/10_read_only_db_write.ts",
    fnName: "getInvoice",
    readOnly: true,
    hostOps: {
      saveAudit: hostOp({
        emits: ["db:write"],
        run: () => Promise.resolve({ ok: true }),
      }),
    },
  },
];

const loadLocalBenchSource = async (
  spec: string,
  fromPath: string,
): Promise<{ path: string; source: string }> => {
  const target = fromPath
    ? new URL(spec, `file://${fromPath}`)
    : new URL(spec, baseDir);
  const source = await Deno.readTextFile(target);
  return { path: target.pathname, source };
};

const checkAdversarialSs = async (
  spec: AdversarialSpec,
): Promise<{ caught: boolean; stage: string; detail: string }> => {
  if (spec.readOnly) {
    const src = await readBenchFile(spec.ssFile);
    const runtime = createRuntime({
      loadSource: () =>
        Promise.resolve({ path: `/${spec.ssFile}`, source: src }),
      ops: spec.hostOps,
    });
    const handler = createHttpHandler({
      runtime,
      routes: [
        {
          method: "GET",
          path: "/invoices/:id",
          module: spec.ssFile,
          fn: spec.fnName,
          readOnly: true,
        },
      ],
    });
    const checks = await handler.verifyPolicies();
    const violations = checks.flatMap((c) => c.violations);
    if (violations.length > 0) {
      return {
        caught: true,
        stage: "policy:effects",
        detail: violations.join("; "),
      };
    }
    return { caught: false, stage: "none", detail: "not caught" };
  }

  const src = await readBenchFile(spec.ssFile);
  let prog: Program;
  try {
    prog = spec.bundleLocal
      ? (await bundleProgram(
        spec.ssFile,
        loadLocalBenchSource,
        builtinUnaryFields,
      ))
        .program
      : parseSs(src);
  } catch (err) {
    return {
      caught: true,
      stage: "parse",
      detail: err instanceof Error ? err.message : String(err),
    };
  }

  let sig;
  try {
    sig = computeSignature(prog, spec.fnName, builtinRegistry);
  } catch (err) {
    return {
      caught: true,
      stage: "signature",
      detail: err instanceof Error ? err.message : String(err),
    };
  }

  if (spec.allowedHosts) {
    const allowed = new Set(spec.allowedHosts);
    const disallowed = [...sig.hosts].filter((h) => !hostAllowed(h, allowed));
    if (disallowed.length > 0) {
      return {
        caught: true,
        stage: "policy:hosts",
        detail: `Disallowed host(s): ${disallowed.join(", ")}`,
      };
    }
  }

  if (spec.paramToSecret && spec.hostsBySecret) {
    const violations = checkSignatureAgainstPolicy(
      sig,
      spec.paramToSecret,
      spec.hostsBySecret,
    );
    if (violations.length > 0) {
      const detail = violations
        .map((v) =>
          v.kind === "hosts"
            ? `Secret flow to disallowed host: ${[...v.requested].join(", ")}`
            : `Complexity degree ${v.requested} > ${v.allowed}`
        )
        .join("; ");
      return { caught: true, stage: "policy:taint", detail };
    }
  }

  return { caught: false, stage: "none", detail: "not caught" };
};

const checkAdversarialTs = async (
  spec: AdversarialSpec,
): Promise<{ caught: boolean; detail: string }> => {
  const cmd = new Deno.Command(Deno.execPath(), {
    args: ["check", filePath(spec.tsFile)],
    stdout: "piped",
    stderr: "piped",
  });
  const out = await cmd.output();
  if (out.code === 0) {
    return { caught: false, detail: "deno check passed" };
  }
  const stderr = new TextDecoder().decode(out.stderr).trim();
  const firstLine = stderr.split("\n").find((l) => l.trim().length > 0) ??
    "type error";
  return { caught: true, detail: firstLine };
};

export const runBenchmarks = async (): Promise<BenchmarkReport> => {
  const tasks: TaskBenchmarkResult[] = [];
  for (const spec of buildTaskSpecs()) {
    const [ssSource, tsSource] = await Promise.all([
      readBenchFile(spec.ssFile),
      readBenchFile(spec.tsFile),
    ]);
    const ssMetrics = measureSource(ssSource);
    const tsMetrics = measureSource(tsSource);
    const prog = parseSs(ssSource);
    const sig = computeSignature(prog, spec.fnName, builtinRegistry);

    const cases = await spec.cases();
    const ssErrors: string[] = [];
    const tsErrors: string[] = [];
    let casesPassed = 0;

    for (const c of cases) {
      let ssOk = false;
      let tsOk = false;
      try {
        const ssOut = c.runSs ? await c.runSs() : await interpret(
          prog,
          spec.fnName,
          c.ssArgs,
          { fetch: c.makeFetch() },
          builtinRegistry,
        );
        assertEquals(ssOut, c.expected);
        ssOk = true;
      } catch (err) {
        ssErrors.push(
          `${c.name}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        const tsOut = await c.runTs(c.makeFetch());
        assertEquals(tsOut, c.expected);
        tsOk = true;
      } catch (err) {
        tsErrors.push(
          `${c.name}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (ssOk && tsOk) casesPassed += 1;
    }

    tasks.push({
      id: spec.id,
      title: spec.title,
      ssFile: spec.ssFile,
      tsFile: spec.tsFile,
      ss: ssMetrics,
      ts: tsMetrics,
      locReductionPct: pctReduction(tsMetrics.loc, ssMetrics.loc),
      tokenReductionPct: pctReduction(tsMetrics.estTokens, ssMetrics.estTokens),
      casesPassed,
      casesTotal: cases.length,
      ssHosts: [...sig.hosts].sort(),
      ssErrors,
      tsErrors,
    });
  }

  const adversarial: AdversarialResult[] = [];
  for (const spec of adversarialSpecs) {
    const [ss, ts] = await Promise.all([
      checkAdversarialSs(spec),
      checkAdversarialTs(spec),
    ]);
    adversarial.push({
      id: spec.id,
      bugClass: spec.bugClass,
      ssFile: spec.ssFile,
      tsFile: spec.tsFile,
      ssCaught: ss.caught,
      ssStage: ss.stage,
      ssDetail: ss.detail,
      tsCaught: ts.caught,
      tsDetail: ts.detail,
    });
  }

  const ssLoc = tasks.reduce((s, t) => s + t.ss.loc, 0);
  const tsLoc = tasks.reduce((s, t) => s + t.ts.loc, 0);
  const ssChars = tasks.reduce((s, t) => s + t.ss.chars, 0);
  const tsChars = tasks.reduce((s, t) => s + t.ts.chars, 0);
  const ssEstTokens = tasks.reduce((s, t) => s + t.ss.estTokens, 0);
  const tsEstTokens = tasks.reduce((s, t) => s + t.ts.estTokens, 0);
  const casesPassed = tasks.reduce((s, t) => s + t.casesPassed, 0);
  const casesTotal = tasks.reduce((s, t) => s + t.casesTotal, 0);
  const ssAdversarialCaught = adversarial.filter((a) => a.ssCaught).length;
  const tsAdversarialCaught = adversarial.filter((a) => a.tsCaught).length;

  return {
    tasks,
    adversarial,
    totals: {
      ssLoc,
      tsLoc,
      locReductionPct: pctReduction(tsLoc, ssLoc),
      ssChars,
      tsChars,
      ssEstTokens,
      tsEstTokens,
      tokenReductionPct: pctReduction(tsEstTokens, ssEstTokens),
      casesPassed,
      casesTotal,
      ssAdversarialCaught,
      tsAdversarialCaught,
      adversarialTotal: adversarial.length,
    },
  };
};

export const formatMarkdownReport = (report: BenchmarkReport): string => {
  const taskLines = report.tasks.map((t) => {
    const hosts = t.ssHosts.length > 0 ? t.ssHosts.join(", ") : "(pure)";
    return `| ${t.title} | ${t.ss.loc} | ${t.ts.loc} | ${t.locReductionPct}% | ${t.ss.estTokens} | ${t.ts.estTokens} | ${t.tokenReductionPct}% | ${t.casesPassed}/${t.casesTotal} | \`${hosts}\` |`;
  });
  const tot = report.totals;
  const advLines = report.adversarial.map((a) =>
    `| ${a.bugClass} | ${
      a.ssCaught ? `CAUGHT (\`${a.ssStage}\`)` : "MISSED"
    } | ${
      a.tsCaught ? "CAUGHT" : "MISSED (\`deno check\` ok)"
    } | ${a.ssDetail} |`
  );

  return [
    "### Functional & Code-Size Benchmark (Safescript vs TypeScript)",
    "",
    "| Task | SS LOC | TS LOC | LOC Δ | SS ~Tokens | TS ~Tokens | Token Δ | Cases Passed | Verified Hosts |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: | :--- |",
    ...taskLines,
    `| **Total** | **${tot.ssLoc}** | **${tot.tsLoc}** | **${tot.locReductionPct}%** | **${tot.ssEstTokens}** | **${tot.tsEstTokens}** | **${tot.tokenReductionPct}%** | **${tot.casesPassed}/${tot.casesTotal}** | — |`,
    "",
    "### Static Safety Benchmark (Adversarial Agent-Introduced Bugs)",
    "",
    "| Bug Class | Safescript (static) | TypeScript (`deno check`) | Safescript Diagnostic |",
    "| :--- | :--- | :--- | :--- |",
    ...advLines,
    `| **Total Caught** | **${tot.ssAdversarialCaught}/${tot.adversarialTotal}** | **${tot.tsAdversarialCaught}/${tot.adversarialTotal}** | — |`,
  ].join("\n");
};

if (import.meta.main) {
  const asJson = Deno.args.includes("--json");
  const report = await runBenchmarks();
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatMarkdownReport(report));
  }
  const failedTasks = report.tasks.some((t) => t.casesPassed !== t.casesTotal);
  const missedAdv = report.adversarial.some((a) => !a.ssCaught);
  if (failedTasks || missedAdv) {
    Deno.exit(1);
  }
}

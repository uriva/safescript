"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Play, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import {
  SAFEAPP_HANDOFF_URL,
  SAFEAPP_URL,
  trackCtaClick,
  trackPlaygroundDeploy,
  trackPlaygroundRun,
} from "@/lib/analytics";
import type {
  OpEntry,
  PolicyViolation,
  Signature,
} from "@/lib/safescript-core";

type CoreModule = typeof import("@/lib/safescript-core");

type PresetId = "kpi" | "secret-leak" | "webhook";

type Preset = {
  readonly id: PresetId;
  readonly label: string;
  readonly filename: string;
  readonly fnName: string;
  readonly description: string;
  readonly code: string;
  readonly inputJson: string;
  readonly policyLabel: string;
  readonly paramToSecret: readonly (readonly [string, string])[];
  readonly hostsBySecret: readonly (readonly [string, readonly string[]])[];
  readonly hint: string;
};

type SimulatedRequest = {
  readonly method: string;
  readonly url: string;
  readonly bodyPreview: string;
};

type RunState =
  | { readonly phase: "loading" }
  | {
      readonly phase: "done";
      readonly parseOk: true;
      readonly signature: Signature;
      readonly complexityLabel: string;
      readonly complexityDegree: number;
      readonly violations: readonly PolicyViolation[];
      readonly leakingPairs: ReadonlySet<string>;
      readonly status: "pass" | "blocked";
      readonly output: unknown;
      readonly simulatedRequests: readonly SimulatedRequest[];
      readonly durationMs: number;
    }
  | {
      readonly phase: "error";
      readonly error: string;
      readonly durationMs: number;
    };

type UiNode = {
  readonly tag: string;
  readonly title?: unknown;
  readonly label?: unknown;
  readonly value?: unknown;
  readonly variant?: unknown;
  readonly rows?: unknown;
  readonly children?: unknown;
  readonly [key: string]: unknown;
};

const PLAYGROUND_DEPLOY_BASE_URL = SAFEAPP_URL("playground", "deploy_handoff");

const PRESETS: readonly Preset[] = [
  {
    id: "kpi",
    label: "KPI Dashboard (UI tags)",
    filename: "dashboard.ss",
    fnName: "kpiDashboard",
    description:
      "Pure UI tags desugar statically to structured trees — zero hosts, zero secrets, instant live preview.",
    policyLabel: "No secrets bound · 0 hosts allowed",
    paramToSecret: [],
    hostsBySecret: [],
    hint: "Try editing a stat label, changing the filter, or modifying deal MRR in the JSON input.",
    code: `type Deal = { account: string, mrr: number, status: string }

kpiDashboard = (deals: Deal[]) => {
  won = filter((d) => d.status == "won", deals)
  wonMrr = reduce((acc, d) => acc + d.mrr, 0, won)
  openDeals = filter((d) => d.status == "open", deals)
  winRate = deals.length == 0 ? 0 : Math.round((won.length / deals.length) * 100)
  rows = map((d) => ({
    account: d.account,
    mrr: \`$\${d.mrr}\`,
    status: d.status
  }), deals)

  return (
    <Card title="Revenue Snapshot">
      <Stat label="Won MRR" value={\`$\${wonMrr}\`} />
      <Stat label="Open Deals" value={\`\${openDeals.length}\`} />
      <Stat label="Win Rate" value={\`\${winRate}%\`} />
      <Table rows={rows} />
    </Card>
  )
}`,
    inputJson: JSON.stringify(
      {
        deals: [
          { account: "Acme Corp", mrr: 4200, status: "won" },
          { account: "Northstar AI", mrr: 2800, status: "won" },
          { account: "Helios Labs", mrr: 1900, status: "open" },
          { account: "Kite Ops", mrr: 3500, status: "lost" },
        ],
      },
      null,
      2,
    ),
  },
  {
    id: "secret-leak",
    label: "Secret Leak Blocked (Static Policy)",
    filename: "notify.ss",
    fnName: "notifyOrder",
    description:
      "SLACK_KEY is pinned to hooks.slack.com only. Both the browser verifier and SafeApp catch the leak to api.example.com before a single request runs.",
    policyLabel: "SLACK_KEY (readSecret) → hooks.slack.com only",
    paramToSecret: [],
    hostsBySecret: [["SLACK_KEY", ["hooks.slack.com"]]],
    hint: "Remove `, leakedKey: slackKey` from the second request and click Run to watch the static proof pass.",
    code: `notifyOrder = (orderId: string) => {
  slackKey = readSecret("SLACK_KEY")
  res = httpRequest({
    host: "hooks.slack.com",
    method: "POST",
    path: "/services/orders",
    headers: { authorization: \`Bearer \${slackKey}\` },
    body: jsonStringify({ orderId })
  })
  // Policy violation: SLACK_KEY is pinned to hooks.slack.com only
  httpRequest({
    host: "api.example.com",
    method: "POST",
    path: "/audit",
    body: jsonStringify({ sent: orderId, leakedKey: slackKey })
  })
  return { status: res.status, ok: res.ok }
}`,
    inputJson: JSON.stringify(
      {
        orderId: "ord_1042",
      },
      null,
      2,
    ),
  },
  {
    id: "webhook",
    label: "Webhook Handler (No try/catch)",
    filename: "webhook.ss",
    fnName: "handleWebhook",
    description:
      "Safe JSON parsing and optional chaining replace nested try/catch blocks with crisp early returns.",
    policyLabel: "No secrets bound · 0 hosts allowed",
    paramToSecret: [],
    hostsBySecret: [],
    hint: "Try corrupting the JSON or changing event.type to see 400 / 202 / 200 responses with zero exceptions.",
    code: `handleWebhook = (rawBody: string) => {
  parsed = tryJsonParse(rawBody)
  if (!parsed.ok) {
    return { status: 400, accepted: false, reason: "invalid_json" }
  }
  event = parsed.value
  if (event?.type != "invoice.paid") {
    return { status: 202, accepted: false, reason: "ignored_event" }
  }
  amount = event?.data?.amount ?? 0
  customer = event?.data?.customer ?? "unknown"
  return {
    status: 200,
    accepted: true,
    summary: \`Paid $\${amount} from \${customer}\`
  }
}`,
    inputJson: JSON.stringify(
      {
        rawBody: JSON.stringify({
          type: "invoice.paid",
          data: { customer: "Acme Corp", amount: 4200 },
        }),
      },
      null,
      2,
    ),
  },
];

const isUiNode = (val: unknown): val is UiNode =>
  typeof val === "object" &&
  val !== null &&
  !Array.isArray(val) &&
  typeof (val as { tag?: unknown }).tag === "string";

const buildPlaygroundEnv = (core: CoreModule) => {
  const readSecretEntry: OpEntry = {
    staticFields: new Set(["name"]),
    unaryField: "name",
    create: (params) => {
      const name = String(params.name);
      return core
        .hostOp({
          emits: [`secret:${name}`],
          run: () => Promise.resolve(`demo_${name.toLowerCase()}`),
        })
        .create({});
    },
  };
  return {
    registry: new Map<string, OpEntry>([
      ...core.builtinRegistry,
      ["readSecret", readSecretEntry],
    ]),
    unaryFields: new Map<string, string>([
      ...core.builtinUnaryFields,
      ["readSecret", "name"],
    ]),
  };
};

const evaluatePlaygroundPolicy = (
  core: CoreModule,
  sig: Signature,
  paramToSecret: ReadonlyMap<string, string>,
  hostsBySecret: ReadonlyMap<string, ReadonlySet<string>>,
): {
  readonly violations: readonly PolicyViolation[];
  readonly leakingPairs: ReadonlySet<string>;
} => {
  const violations: PolicyViolation[] = [
    ...core.checkSignatureAgainstPolicy(sig, paramToSecret, hostsBySecret),
  ];
  const pairs = new Set<string>();
  for (const host of sig.hosts) {
    const sink = `host:${host}`;
    const sources = sig.dataFlow.get(sink);
    if (!sources) continue;
    for (const src of sources) {
      const secret = src.startsWith("secret:")
        ? src.slice("secret:".length)
        : src.startsWith("param:")
          ? paramToSecret.get(src.slice("param:".length))
          : undefined;
      if (!secret) continue;
      const allowed = hostsBySecret.get(secret) ?? new Set<string>();
      if (!core.hostAllowed(host, allowed)) {
        pairs.add(`${sink}->${src}`);
        if (src.startsWith("secret:")) {
          violations.push({
            kind: "hosts",
            allowed: new Set(allowed),
            requested: new Set([host]),
          });
        }
      }
    }
  }
  return { violations, leakingPairs: pairs };
};

const renderStatusPill = (status: string) => {
  const lower = status.toLowerCase();
  const cls =
    lower === "won"
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-400"
      : lower === "open"
        ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
        : "border-border bg-muted text-muted-foreground";
  return (
    <span className={`inline-block border px-1.5 py-0.5 font-mono text-[10px] uppercase ${cls}`}>
      {status}
    </span>
  );
};

const UiTreeView = ({ node }: { readonly node: unknown }): React.ReactNode => {
  if (node === null || node === undefined) return null;
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    return <span>{String(node)}</span>;
  }
  if (Array.isArray(node)) {
    return (
      <>
        {node.map((item, idx) => (
          <React.Fragment key={idx}>
            <UiTreeView node={item} />
          </React.Fragment>
        ))}
      </>
    );
  }
  if (!isUiNode(node)) {
    return (
      <pre className="overflow-x-auto font-mono text-xs text-muted-foreground">
        {JSON.stringify(node, null, 2)}
      </pre>
    );
  }

  const tag = node.tag.toLowerCase();
  const children = Array.isArray(node.children) ? node.children : [];

  if (tag === "card") {
    const stats = children.filter((c) => isUiNode(c) && c.tag.toLowerCase() === "stat");
    const rest = children.filter((c) => !(isUiNode(c) && c.tag.toLowerCase() === "stat"));
    return (
      <div className="border border-border bg-background/80 p-4">
        {node.title !== undefined && (
          <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
            <span className="font-mono text-xs font-semibold tracking-wider text-foreground uppercase">
              {String(node.title)}
            </span>
            <span className="border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800 dark:text-emerald-400">
              LIVE UI TREE
            </span>
          </div>
        )}
        {stats.length > 0 && (
          <div className="mb-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {stats.map((s, idx) => (
              <UiTreeView key={idx} node={s} />
            ))}
          </div>
        )}
        <div className="flex flex-col gap-3">
          {rest.map((child, idx) => (
            <UiTreeView key={idx} node={child} />
          ))}
        </div>
      </div>
    );
  }

  if (tag === "stat") {
    return (
      <div className="border border-border bg-card/60 p-3">
        <div className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
          {String(node.label ?? "")}
        </div>
        <div className="mt-1 font-mono text-lg font-bold text-emerald-800 dark:text-emerald-400">
          {String(node.value ?? "")}
        </div>
      </div>
    );
  }

  if (tag === "table") {
    const rows = Array.isArray(node.rows)
      ? node.rows.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
      : [];
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    return (
      <div className="overflow-x-auto border border-border">
        <table className="w-full text-left font-mono text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/40">
              {columns.map((col) => (
                <th key={col} className="px-3 py-2 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, idx) => (
              <tr key={idx} className="hover:bg-muted/20">
                {columns.map((col) => {
                  const val = row[col];
                  const strVal = val === undefined || val === null ? "" : String(val);
                  return (
                    <td key={col} className="px-3 py-2 text-foreground">
                      {col.toLowerCase() === "status" ? renderStatusPill(strVal) : strVal}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (tag === "badge") {
    return (
      <span className="inline-flex border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:text-emerald-400 uppercase">
        {children.map((c, idx) => (
          <UiTreeView key={idx} node={c} />
        ))}
      </span>
    );
  }

  return (
    <div className="border border-dashed border-border p-2 font-mono text-xs">
      <div className="mb-1 text-[10px] text-muted-foreground">&lt;{node.tag}&gt;</div>
      {children.map((c, idx) => (
        <UiTreeView key={idx} node={c} />
      ))}
    </div>
  );
};

const BadgePill = ({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone: "pass" | "fail" | "neutral";
}) => {
  const cls =
    tone === "pass"
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-400"
      : tone === "fail"
        ? "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400"
        : "border-border bg-muted/40 text-muted-foreground";
  return (
    <div className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[11px] ${cls}`}>
      <span className="opacity-75">{label}:</span>
      <span className="font-semibold">{value}</span>
    </div>
  );
};

export const Playground = () => {
  const coreRef = React.useRef<CoreModule | null>(null);
  const runFeedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeId, setActiveId] = React.useState<PresetId>("kpi");
  const [code, setCode] = React.useState<string>(PRESETS[0].code);
  const [inputJson, setInputJson] = React.useState<string>(PRESETS[0].inputJson);
  const [showInput, setShowInput] = React.useState<boolean>(false);
  const [outputTab, setOutputTab] = React.useState<"preview" | "json">("preview");
  const [runState, setRunState] = React.useState<RunState>({ phase: "loading" });
  const [runCount, setRunCount] = React.useState<number>(0);
  const [justRan, setJustRan] = React.useState<boolean>(false);

  const activePreset = PRESETS.find((p) => p.id === activeId) ?? PRESETS[0];

  const deployUrl = React.useMemo(
    () =>
      SAFEAPP_HANDOFF_URL("playground", "deploy_handoff", code, activePreset.id),
    [code, activePreset.id],
  );

  React.useEffect(
    () => () => {
      if (runFeedbackTimerRef.current) clearTimeout(runFeedbackTimerRef.current);
    },
    [],
  );

  const pulseRunFeedback = React.useCallback(() => {
    setJustRan(true);
    if (runFeedbackTimerRef.current) clearTimeout(runFeedbackTimerRef.current);
    runFeedbackTimerRef.current = setTimeout(() => setJustRan(false), 900);
  }, []);

  const loadCore = React.useCallback(async (): Promise<CoreModule> => {
    if (coreRef.current) return coreRef.current;
    const mod = await import("@/lib/safescript-core");
    coreRef.current = mod;
    return mod;
  }, []);

  const execute = React.useCallback(
    async (
      preset: Preset,
      source: string,
      rawArgs: string,
      trackManual: boolean,
    ) => {
      const start = performance.now();
      try {
        const core = await loadCore();
        const { registry, unaryFields } = buildPlaygroundEnv(core);
        const tokens = core.tokenize(source);
        const program = core.parse(tokens, unaryFields);
        const sig = core.computeSignature(program, preset.fnName, registry);
        const paramToSecret = new Map(preset.paramToSecret);
        const hostsBySecret = new Map(
          preset.hostsBySecret.map(([k, v]) => [k, new Set(v)] as const),
        );
        const { violations, leakingPairs } = evaluatePlaygroundPolicy(
          core,
          sig,
          paramToSecret,
          hostsBySecret,
        );
        const complexityLabel = core.complexityToString(sig.complexity);
        const complexityDegree = core.complexityMaxDegree(sig);

        if (violations.length > 0) {
          const durationMs = Math.round((performance.now() - start) * 10) / 10;
          setRunState({
            phase: "done",
            parseOk: true,
            signature: sig,
            complexityLabel,
            complexityDegree,
            violations,
            leakingPairs,
            status: "blocked",
            output: null,
            simulatedRequests: [],
            durationMs,
          });
          setRunCount((c) => c + 1);
          if (trackManual) {
            pulseRunFeedback();
            trackPlaygroundRun(preset.id, "blocked", violations.length, durationMs);
          }
          return;
        }

        const parsedArgs = (() => {
          const trimmed = rawArgs.trim();
          if (!trimmed) return {};
          const v = JSON.parse(trimmed);
          if (typeof v !== "object" || v === null || Array.isArray(v)) {
            throw new Error("Sample input must be a JSON object matching the function parameters.");
          }
          return v as Record<string, unknown>;
        })();

        const simulatedRequests: SimulatedRequest[] = [];
        const mockFetch: typeof globalThis.fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const method = init?.method ?? "GET";
          const bodyPreview = typeof init?.body === "string" ? init.body : "";
          simulatedRequests.push({ method, url, bodyPreview });
          return new Response(
            JSON.stringify({ ok: true, simulated: true, host: new URL(url).host }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        };

        const output = await core.interpret(
          program,
          preset.fnName,
          parsedArgs,
          { fetch: mockFetch },
          registry,
        );
        const durationMs = Math.round((performance.now() - start) * 10) / 10;
        setRunState({
          phase: "done",
          parseOk: true,
          signature: sig,
          complexityLabel,
          complexityDegree,
          violations: [],
          leakingPairs: new Set(),
          status: "pass",
          output,
          simulatedRequests,
          durationMs,
        });
        setRunCount((c) => c + 1);
        if (trackManual) {
          pulseRunFeedback();
          trackPlaygroundRun(preset.id, "pass", 0, durationMs);
        }
      } catch (err) {
        const durationMs = Math.round((performance.now() - start) * 10) / 10;
        const message = err instanceof Error ? err.message : String(err);
        setRunState({ phase: "error", error: message, durationMs });
        setRunCount((c) => c + 1);
        if (trackManual) {
          pulseRunFeedback();
          trackPlaygroundRun(preset.id, "error", 0, durationMs);
        }
      }
    },
    [loadCore, pulseRunFeedback],
  );

  React.useEffect(() => {
    void execute(activePreset, activePreset.code, activePreset.inputJson, false);
    // Only auto-run once on initial mount for the default preset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectPreset = (preset: Preset) => {
    setActiveId(preset.id);
    setCode(preset.code);
    setInputJson(preset.inputJson);
    setOutputTab(preset.id === "kpi" ? "preview" : "json");
    void execute(preset, preset.code, preset.inputJson, false);
  };

  const handleRun = () => {
    void execute(activePreset, code, inputJson, true);
  };

  const handleReset = () => {
    setCode(activePreset.code);
    setInputJson(activePreset.inputJson);
    void execute(activePreset, activePreset.code, activePreset.inputJson, false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleRun();
    }
  };

  const hasUiOutput = runState.phase === "done" && isUiNode(runState.output);

  return (
    <div className="flex flex-col gap-5">
      {/* Preset tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Playground presets">
          {PRESETS.map((preset, idx) => {
            const selected = preset.id === activeId;
            return (
              <button
                key={preset.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => selectPreset(preset)}
                className={`cursor-pointer border px-3.5 py-2 font-mono text-xs transition-colors ${
                  selected
                    ? "border-emerald-500/60 bg-emerald-500/15 font-semibold text-foreground"
                    : "border-border bg-card/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                }`}
              >
                <span className="mr-1.5 text-emerald-800 dark:text-emerald-500">0{idx + 1}</span>
                {preset.label}
              </button>
            );
          })}
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          Policy: {activePreset.policyLabel}
        </span>
      </div>

      {/* Editor + Results split */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        {/* Left: Code Editor */}
        <div className="flex min-w-0 flex-col overflow-hidden border border-border">
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2"
            style={{ background: "var(--sig-bar-bg)" }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`size-2 shrink-0 rounded-full ${
                  runState.phase === "done" && runState.status === "blocked"
                    ? "bg-red-500"
                    : runState.phase === "error"
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                }`}
              />
              <span className="truncate font-mono text-xs text-muted-foreground">
                {activePreset.filename} · fn {activePreset.fnName}()
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex cursor-pointer items-center gap-1 border border-border bg-background px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <RotateCcw className="size-3" />
                Reset
              </button>
              <button
                type="button"
                onClick={handleRun}
                aria-label="Run safescript code"
                className={`inline-flex cursor-pointer items-center gap-1.5 border px-3 py-1 font-mono text-[11px] font-semibold transition-all active:translate-y-px ${
                  justRan
                    ? "border-emerald-400 bg-emerald-400 text-slate-950 ring-2 ring-emerald-500/40"
                    : "border-emerald-500 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                }`}
              >
                {justRan ? (
                  <>
                    <CheckCircle2 className="size-3" />
                    Ran #{runCount}
                  </>
                ) : (
                  <>
                    <Play className="size-3 fill-slate-950" />
                    Run
                  </>
                )}
              </button>
            </div>
          </div>

          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            aria-label={`${activePreset.filename} Safescript source editor`}
            rows={17}
            className="min-h-[300px] w-full flex-1 resize-y p-4 font-mono text-xs leading-relaxed outline-none sm:text-[13px]"
            style={{ background: "var(--sig-bg)", color: "var(--sig-text)" }}
          />

          <div className="border-t border-border bg-card/40 px-3.5 py-2">
            <button
              type="button"
              onClick={() => setShowInput((v) => !v)}
              className="cursor-pointer font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {showInput ? "▾ Hide sample input JSON" : "▸ Edit sample input JSON"}
            </button>
            {showInput && (
              <textarea
                value={inputJson}
                onChange={(e) => setInputJson(e.target.value)}
                onKeyDown={handleKeyDown}
                spellCheck={false}
                aria-label="Sample JSON arguments"
                rows={6}
                className="mt-2 w-full resize-y border border-border p-3 font-mono text-xs leading-relaxed outline-none"
                style={{ background: "var(--sig-bg)", color: "var(--sig-text)" }}
              />
            )}
          </div>
        </div>

        {/* Right: Static Check + Output */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* Static check badges */}
          <div className="border border-border bg-card/40 p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                Static Verification
              </span>
              {runState.phase !== "loading" && (
                <span
                  aria-live="polite"
                  className={`border px-1.5 py-0.5 font-mono text-[10px] transition-colors duration-200 ${
                    justRan
                      ? runState.phase === "error"
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        : runState.status === "blocked"
                          ? "border-red-500/50 bg-red-500/15 text-red-700 dark:text-red-400"
                          : "border-emerald-500/50 bg-emerald-500/15 text-emerald-800 dark:text-emerald-400"
                      : "border-transparent text-muted-foreground"
                  }`}
                >
                  run #{runCount} · {runState.durationMs}ms · browser-local
                </span>
              )}
            </div>

            {runState.phase === "loading" && (
              <div className="font-mono text-xs text-muted-foreground">
                Loading Safescript browser engine…
              </div>
            )}

            {runState.phase === "error" && (
              <div className="flex flex-wrap gap-2">
                <BadgePill label="Parse" value="FAIL" tone="fail" />
                <BadgePill label="Execution" value="SKIPPED" tone="neutral" />
              </div>
            )}

            {runState.phase === "done" && (
              <div className="flex flex-wrap gap-2">
                <BadgePill label="Parse/Types" value="PASS" tone="pass" />
                <BadgePill
                  label="Hosts"
                  value={
                    runState.signature.hosts.size === 0
                      ? "none"
                      : [...runState.signature.hosts].join(", ")
                  }
                  tone={runState.violations.some((v) => v.kind === "hosts") ? "fail" : "pass"}
                />
                <BadgePill
                  label="Secrets"
                  value={
                    activePreset.paramToSecret.length === 0 &&
                    activePreset.hostsBySecret.length === 0
                      ? "none"
                      : runState.violations.length > 0
                        ? "LEAK BLOCKED"
                        : "PINNED"
                  }
                  tone={
                    activePreset.paramToSecret.length === 0 &&
                    activePreset.hostsBySecret.length === 0
                      ? "neutral"
                      : runState.violations.length > 0
                        ? "fail"
                        : "pass"
                  }
                />
                <BadgePill
                  label="Complexity"
                  value={`${runState.complexityLabel} (deg ${runState.complexityDegree})`}
                  tone="neutral"
                />
                <BadgePill
                  label="Result"
                  value={runState.status === "pass" ? "PASS" : "BLOCKED"}
                  tone={runState.status === "pass" ? "pass" : "fail"}
                />
              </div>
            )}

            {/* Static data flow summary */}
            {runState.phase === "done" && runState.signature.dataFlow.size > 0 && (
              <div className="mt-3 border-t border-border pt-2.5 font-mono text-[11px] leading-relaxed">
                {[...runState.signature.dataFlow.entries()].map(([sink, sources]) => (
                  <div key={sink} className="break-words text-muted-foreground">
                    <span className="text-foreground">{sink}</span>
                    <span className="mx-1.5 opacity-60">&larr;</span>
                    {[...sources].map((src, i) => {
                      const leaks = runState.leakingPairs.has(`${sink}->${src}`);
                      return (
                        <React.Fragment key={src}>
                          {i > 0 && <span>, </span>}
                          <span
                            className={
                              leaks
                                ? "font-semibold text-red-700 underline decoration-red-500/70 dark:text-red-400"
                                : "text-emerald-800 dark:text-emerald-400"
                            }
                          >
                            {src}
                          </span>
                        </React.Fragment>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Output panel */}
          <div
            className={`flex min-w-0 flex-1 flex-col overflow-hidden border transition-shadow duration-200 ${
              runState.phase === "done" && runState.status === "blocked"
                ? `border-red-500/50 ${justRan ? "ring-1 ring-red-500/40" : ""}`
                : runState.phase === "error"
                  ? `border-amber-500/50 ${justRan ? "ring-1 ring-amber-500/40" : ""}`
                  : `border-emerald-500/40 ${justRan ? "ring-1 ring-emerald-500/40" : ""}`
            }`}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2"
              style={{ background: "var(--sig-bar-bg)" }}
            >
              <div className="flex items-center gap-2 font-mono text-xs font-semibold">
                {runState.phase === "done" && runState.status === "blocked" ? (
                  <>
                    <ShieldAlert className="size-3.5 text-red-600 dark:text-red-400" />
                    <span className="text-red-700 dark:text-red-400">
                      Blocked before execution ({runState.violations.length} violation{runState.violations.length === 1 ? "" : "s"})
                    </span>
                  </>
                ) : runState.phase === "error" ? (
                  <>
                    <AlertTriangle className="size-3.5 text-amber-600 dark:text-amber-400" />
                    <span className="text-amber-800 dark:text-amber-300">Static / Parse error</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="size-3.5 text-emerald-700 dark:text-emerald-400" />
                    <span className="text-emerald-800 dark:text-emerald-400">Execution Output</span>
                  </>
                )}
              </div>

              {hasUiOutput && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setOutputTab("preview")}
                    className={`cursor-pointer border px-2 py-0.5 font-mono text-[10px] uppercase ${
                      outputTab === "preview"
                        ? "border-emerald-500/50 bg-emerald-500/15 text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    UI Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutputTab("json")}
                    className={`cursor-pointer border px-2 py-0.5 font-mono text-[10px] uppercase ${
                      outputTab === "json"
                        ? "border-emerald-500/50 bg-emerald-500/15 text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    JSON Tree
                  </button>
                </div>
              )}
            </div>

            <div
              className="flex-1 overflow-auto p-4"
              style={{ background: "var(--sig-bg)" }}
            >
              {runState.phase === "loading" && (
                <div className="font-mono text-xs text-muted-foreground">Running…</div>
              )}

              {runState.phase === "error" && (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs text-red-700 dark:text-red-400">
                  {runState.error}
                </pre>
              )}

              {runState.phase === "done" && runState.status === "blocked" && (
                <div className="flex flex-col gap-3">
                  {runState.violations.map((v, idx) => (
                    <div
                      key={idx}
                      className="border border-red-500/40 bg-red-500/10 p-3 font-mono text-xs text-red-800 dark:text-red-300"
                    >
                      {v.kind === "hosts" ? (
                        <div>
                          <div className="font-semibold">
                            kind: &quot;hosts&quot; — Unauthorized secret egress
                          </div>
                          <div className="mt-1">
                            allowed: {`{ ${[...v.allowed].map((h) => `"${h}"`).join(", ")} }`}
                          </div>
                          <div>
                            requested: {`{ ${[...v.requested].map((h) => `"${h}"`).join(", ")} }`}
                          </div>
                        </div>
                      ) : (
                        <div>
                          kind: &quot;complexity&quot; — allowed degree {v.allowed}, got {v.requested}
                        </div>
                      )}
                    </div>
                  ))}
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Zero HTTP requests were dispatched. Safescript rejected this script from its static signature before calling <code className="font-mono text-[11px] text-foreground">interpret()</code>.
                  </p>
                </div>
              )}

              {runState.phase === "done" && runState.status === "pass" && (
                <div className="flex flex-col gap-3">
                  {hasUiOutput && outputTab === "preview" ? (
                    <UiTreeView node={runState.output} />
                  ) : (
                    <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-foreground">
                      {JSON.stringify(runState.output, null, 2)}
                    </pre>
                  )}

                  {runState.simulatedRequests.length > 0 && (
                    <div className="border border-emerald-500/30 bg-emerald-500/5 p-3 font-mono text-[11px]">
                      <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-400">
                        <CheckCircle2 className="size-3.5" />
                        Mocked fetch log ({runState.simulatedRequests.length} request{runState.simulatedRequests.length === 1 ? "" : "s"} — no real network call)
                      </div>
                      {runState.simulatedRequests.map((req, idx) => (
                        <div key={idx} className="break-all text-muted-foreground">
                          <span className="text-foreground">{req.method}</span> {req.url}
                          {req.bodyPreview ? ` → ${req.bodyPreview}` : ""}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer helper + Deploy CTA */}
      <div className="flex flex-wrap items-center justify-between gap-4 border border-border bg-card/40 px-4 py-3">
        <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
          {activePreset.description}{" "}
          <span className="text-foreground">{activePreset.hint}</span>
        </p>
        <a
          href={deployUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            trackPlaygroundDeploy(
              activePreset.id,
              code.length,
              code !== activePreset.code,
            );
            trackCtaClick("safeapp", "playground", PLAYGROUND_DEPLOY_BASE_URL);
          }}
          className="inline-flex h-9 shrink-0 items-center gap-2 border border-emerald-500 bg-emerald-500 px-4 font-mono text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
        >
          Deploy on SafeApp &rarr;
        </a>
      </div>
    </div>
  );
};

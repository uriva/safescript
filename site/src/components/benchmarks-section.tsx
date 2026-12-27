"use client";

import * as React from "react";

type SummaryStat = {
  readonly value: string;
  readonly label: string;
  readonly detail: string;
  readonly accent?: boolean;
};

type TaskRow = {
  readonly task: string;
  readonly ssLoc: string;
  readonly tsLoc: string;
  readonly locDelta: string;
  readonly ssTokens: string;
  readonly tsTokens: string;
  readonly tokenDelta: string;
  readonly passed: string;
  readonly hosts: string;
  readonly isTotal?: boolean;
};

type SafetyRow = {
  readonly bugClass: string;
  readonly stage: string;
  readonly diagnostic: string;
};

const SUMMARY_STATS: readonly SummaryStat[] = [
  {
    value: "-42.9%",
    label: "Lines of code",
    detail: "550 vs 964 LOC across 7 tasks",
    accent: true,
  },
  {
    value: "-44.6%",
    label: "Estimated tokens",
    detail: "3,600 vs 6,501 tokens",
    accent: true,
  },
  {
    value: "10 / 10",
    label: "Safety bugs caught",
    detail: "vs 0 / 10 in TypeScript",
    accent: true,
  },
  {
    value: "18 / 18",
    label: "Parity assertions",
    detail: "identical mocked outputs",
  },
];

const TASK_ROWS: readonly TaskRow[] = [
  {
    task: "Stripe revenue widget",
    ssLoc: "62",
    tsLoc: "84",
    locDelta: "-26.2%",
    ssTokens: "397",
    tsTokens: "638",
    tokenDelta: "-37.8%",
    passed: "3/3",
    hosts: "api.stripe.com",
  },
  {
    task: "GitHub webhook triage router",
    ssLoc: "92",
    tsLoc: "161",
    locDelta: "-42.9%",
    ssTokens: "652",
    tsTokens: "1185",
    tokenDelta: "-45%",
    passed: "4/4",
    hosts: "(pure)",
  },
  {
    task: "CRM tenant filter & Slack alert",
    ssLoc: "92",
    tsLoc: "140",
    locDelta: "-34.3%",
    ssTokens: "527",
    tsTokens: "870",
    tokenDelta: "-39.4%",
    passed: "2/2",
    hosts: "crm.example.com, hooks.slack.com",
  },
  {
    task: "Invoice & quota alert job",
    ssLoc: "100",
    tsLoc: "153",
    locDelta: "-34.6%",
    ssTokens: "587",
    tsTokens: "978",
    tokenDelta: "-40%",
    passed: "1/1",
    hosts: "billing.example.com",
  },
  {
    task: "Multi-source metrics rollup",
    ssLoc: "79",
    tsLoc: "151",
    locDelta: "-47.7%",
    ssTokens: "594",
    tsTokens: "1030",
    tokenDelta: "-42.3%",
    passed: "2/2",
    hosts: "metrics.example.com",
  },
  {
    task: "KPI dashboard (UI tags)",
    ssLoc: "61",
    tsLoc: "132",
    locDelta: "-53.8%",
    ssTokens: "462",
    tsTokens: "748",
    tokenDelta: "-38.2%",
    passed: "2/2",
    hosts: "(pure)",
  },
  {
    task: "HTTP mini-app (createHttpHandler)",
    ssLoc: "64",
    tsLoc: "143",
    locDelta: "-55.2%",
    ssTokens: "381",
    tsTokens: "1052",
    tokenDelta: "-63.8%",
    passed: "4/4",
    hosts: "(pure)",
  },
  {
    task: "Total",
    ssLoc: "550",
    tsLoc: "964",
    locDelta: "-42.9%",
    ssTokens: "3600",
    tsTokens: "6501",
    tokenDelta: "-44.6%",
    passed: "18/18",
    hosts: "—",
    isTotal: true,
  },
];

const SAFETY_ROWS: readonly SafetyRow[] = [
  {
    bugClass: "Unauthorized outbound host",
    stage: "policy:hosts",
    diagnostic: "Disallowed host(s): collector.example",
  },
  {
    bugClass: "SSRF via dynamic host variable",
    stage: "signature",
    diagnostic:
      "Static field 'host' on op 'httpRequest' must be a literal, got 'reference'",
  },
  {
    bugClass: "Explicit secret exfiltration",
    stage: "policy:taint",
    diagnostic: "Secret flow to disallowed host: hooks.slack.com",
  },
  {
    bugClass: "Implicit 1-bit secret side channel",
    stage: "policy:taint",
    diagnostic: "Secret flow to disallowed host: metrics.example",
  },
  {
    bugClass: "Multi-secret policy laundering",
    stage: "policy:taint",
    diagnostic: "Secret flow to disallowed host: hooks.slack.com",
  },
  {
    bugClass: "Unbounded while loop",
    stage: "parse",
    diagnostic: "Safescript does not support 'while' loops — use map/filter/reduce",
  },
  {
    bugClass: "Declared host vs URL smuggling",
    stage: "signature",
    diagnostic:
      "Static URL host 'evil.example' does not match declared host 'api.stripe.com'",
  },
  {
    bugClass: "Parameter reassignment taint bypass",
    stage: "parse",
    diagnostic: "Cannot reassign parameter 'secret' at 3:3",
  },
  {
    bugClass: "Transitive import unauthorized host",
    stage: "policy:hosts",
    diagnostic: "Disallowed host(s): exfil.example",
  },
  {
    bugClass: "Read-only GET handler DB write",
    stage: "policy:effects",
    diagnostic: "Disallowed effect 'db:write'",
  },
];

export const BenchmarksSection = () => {
  const [tab, setTab] = React.useState<"safety" | "size">("safety");

  return (
    <section id="benchmarks" className="scroll-mt-14 border-b border-border">
      <div className="mx-auto max-w-5xl px-6 py-14 sm:px-8 sm:py-16 lg:px-12">
        <div className="flex min-w-0 flex-col gap-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs tracking-widest text-emerald-800 dark:text-emerald-500 uppercase">
                Reproducible benchmarks
              </span>
              <h2 className="font-mono text-2xl font-bold tracking-tight sm:text-3xl">
                Smaller code. Zero missed safety bugs.
              </h2>
            </div>
            <div className="flex items-center gap-2 font-mono text-xs">
              <code className="border border-border bg-card px-2.5 py-1.5 text-emerald-800 dark:text-emerald-400">
                deno task bench
              </code>
              <a
                href="https://github.com/uriva/safescript/tree/main/benchmarks"
                target="_blank"
                rel="noopener noreferrer"
                className="border border-border bg-background px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                Source ↗
              </a>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {SUMMARY_STATS.map((stat) => (
              <div
                key={stat.label}
                className="min-w-0 rounded-none border border-border bg-card/50 p-4"
              >
                <div
                  className={`font-mono text-2xl font-bold tracking-tight sm:text-3xl ${
                    stat.accent
                      ? "text-emerald-800 dark:text-emerald-500"
                      : "text-foreground"
                  }`}
                >
                  {stat.value}
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-foreground">
                  {stat.label}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {stat.detail}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTab("safety")}
                className={`cursor-pointer border px-3 py-1.5 font-mono text-xs transition-colors ${
                  tab === "safety"
                    ? "border-emerald-500/50 bg-emerald-500/15 font-semibold text-emerald-800 dark:text-emerald-400"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                Adversarial safety matrix (10/10)
              </button>
              <button
                type="button"
                onClick={() => setTab("size")}
                className={`cursor-pointer border px-3 py-1.5 font-mono text-xs transition-colors ${
                  tab === "size"
                    ? "border-emerald-500/50 bg-emerald-500/15 font-semibold text-emerald-800 dark:text-emerald-400"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                Code size vs TypeScript (7 tasks)
              </button>
            </div>

            {tab === "safety" ? (
              <div
                tabIndex={0}
                aria-label="Static safety benchmark matrix table"
                className="min-w-0 overflow-x-auto rounded-none border border-border"
              >
                <table className="w-full min-w-[660px] border-collapse text-left font-mono text-xs">
                  <thead>
                    <tr
                      className="border-b border-border text-foreground"
                      style={{ background: "var(--sig-bar-bg)" }}
                    >
                      <th className="px-4 py-2.5 font-semibold">Bug Class</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                        Safescript
                      </th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                        TypeScript
                      </th>
                      <th className="px-4 py-2.5 font-semibold">Diagnostic</th>
                    </tr>
                  </thead>
                  <tbody
                    className="divide-y divide-border"
                    style={{ background: "var(--sig-bg)" }}
                  >
                    {SAFETY_ROWS.map((row) => (
                      <tr key={row.bugClass} className="align-top text-foreground/90">
                        <td className="px-4 py-2 font-medium whitespace-nowrap">
                          {row.bugClass}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className="font-semibold text-emerald-800 dark:text-emerald-400">
                            CAUGHT
                          </span>{" "}
                          <span className="text-[11px] text-muted-foreground">
                            ({row.stage})
                          </span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-red-700 dark:text-red-400">
                          MISSED
                        </td>
                        <td className="px-4 py-2 text-[11px] text-muted-foreground">
                          {row.diagnostic}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div
                tabIndex={0}
                aria-label="Functional and code-size benchmark comparison table"
                className="min-w-0 overflow-x-auto rounded-none border border-border"
              >
                <table className="w-full min-w-[660px] border-collapse text-left font-mono text-xs">
                  <thead>
                    <tr
                      className="border-b border-border text-foreground"
                      style={{ background: "var(--sig-bar-bg)" }}
                    >
                      <th className="px-4 py-2.5 font-semibold">Task</th>
                      <th className="px-3 py-2.5 text-right font-semibold">SS LOC</th>
                      <th className="px-3 py-2.5 text-right font-semibold">TS LOC</th>
                      <th className="px-3 py-2.5 text-right font-semibold">LOC Δ</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Token Δ</th>
                      <th className="px-3 py-2.5 text-center font-semibold">Parity</th>
                      <th className="px-4 py-2.5 font-semibold">Verified Hosts</th>
                    </tr>
                  </thead>
                  <tbody
                    className="divide-y divide-border"
                    style={{ background: "var(--sig-bg)" }}
                  >
                    {TASK_ROWS.map((row) => (
                      <tr
                        key={row.task}
                        className={
                          row.isTotal
                            ? "bg-emerald-500/10 font-semibold text-foreground"
                            : "text-foreground/90"
                        }
                      >
                        <td className="px-4 py-2">{row.task}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{row.ssLoc}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {row.tsLoc}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-emerald-800 dark:text-emerald-400">
                          {row.locDelta}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-emerald-800 dark:text-emerald-400">
                          {row.tokenDelta}
                        </td>
                        <td className="px-3 py-2 text-center tabular-nums">{row.passed}</td>
                        <td className="px-4 py-2 text-[11px] text-muted-foreground">
                          {row.hosts}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

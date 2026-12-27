# Safescript vs TypeScript Benchmark Suite

Reproducible comparison of **Safescript (`.ss`)** and idiomatic **TypeScript
(`.ts`)** across 7 realistic agent-automation, UI dashboard, and HTTP mini-app
tasks and 10 adversarial agent-introduced safety bugs.

All fixtures use synthetic data only (no real customer emails, usernames, or
Stripe IDs) and mocked `fetch` / in-memory storage adapters.

## Run

```bash
# Markdown summary report
deno task bench

# Machine-readable JSON output
deno task bench -- --json
```

`tests/benchmarks_test.ts` runs the full suite as part of
`deno test --allow-all`.

## Methodology

- **Functional parity:** Tasks 1–6 run `.ss` through Safescript's real `parse()`
  → `computeSignature()` → `interpret()` pipeline. Task 7 runs `.ss` through the
  real `createRuntime()` + `createHttpHandler()` host pipeline (including
  `verifyPolicies()` with `readOnly: true` on GET routes) and compares against
  its standalone `Request -> Response` TypeScript equivalent. Outputs are
  asserted deeply equal (`assertEquals`).
- **Code size:** Non-blank, non-comment LOC and character counts strip `//` and
  `/* ... */` comments while preserving string and template literals. Estimated
  tokens use `Math.ceil(chars / 4)`.
- **Static safety:** Adversarial `.ss` cases are evaluated through Safescript's
  real `parse()`, `bundleProgram()` (for multi-hop transitive imports),
  `computeSignature()`, `hostAllowed()`, `checkSignatureAgainstPolicy()`, and
  `createHttpHandler().verifyPolicies()` (for `readOnly: true` routes) before
  execution. Every equivalent `.ts` case is checked via `deno check` as a
  subprocess.
- **Fairness:** Both implementations follow the same functional style with
  explicit types, structured error handling, timeouts, and safe JSON parsing.

## Measured Results

### Functional & Code-Size Benchmark (Safescript vs TypeScript)

| Task                              |  SS LOC |  TS LOC |     LOC Δ | SS ~Tokens | TS ~Tokens |   Token Δ | Cases Passed | Verified Hosts                     |
| :-------------------------------- | ------: | ------: | --------: | ---------: | ---------: | --------: | :----------: | :--------------------------------- |
| Stripe revenue widget             |      62 |      84 |     26.2% |        397 |        638 |     37.8% |     3/3      | `api.stripe.com`                   |
| GitHub webhook triage router      |      92 |     161 |     42.9% |        652 |       1185 |       45% |     4/4      | `(pure)`                           |
| CRM tenant filter & Slack alert   |      92 |     140 |     34.3% |        527 |        870 |     39.4% |     2/2      | `crm.example.com, hooks.slack.com` |
| Invoice & quota alert job         |     100 |     153 |     34.6% |        587 |        978 |       40% |     1/1      | `billing.example.com`              |
| Multi-source metrics rollup       |      79 |     151 |     47.7% |        594 |       1030 |     42.3% |     2/2      | `metrics.example.com`              |
| KPI dashboard (UI tags)           |      61 |     132 |     53.8% |        462 |        748 |     38.2% |     2/2      | `(pure)`                           |
| HTTP mini-app (createHttpHandler) |      64 |     143 |     55.2% |        381 |       1052 |     63.8% |     4/4      | `(pure)`                           |
| **Total**                         | **550** | **964** | **42.9%** |   **3600** |   **6501** | **44.6%** |  **18/18**   | —                                  |

### Static Safety Benchmark (Adversarial Agent-Introduced Bugs)

| Bug Class                           | Safescript (static)       | TypeScript (`deno check`) | Safescript Diagnostic                                                                                                                                                                                                       |
| :---------------------------------- | :------------------------ | :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized outbound host          | CAUGHT (`policy:hosts`)   | MISSED (`deno check` ok)  | Disallowed host(s): collector.example                                                                                                                                                                                       |
| SSRF via dynamic host variable      | CAUGHT (`signature`)      | MISSED (`deno check` ok)  | Static field 'host' on op 'httpRequest' must be a literal, got 'reference'                                                                                                                                                  |
| Explicit secret exfiltration        | CAUGHT (`policy:taint`)   | MISSED (`deno check` ok)  | Secret flow to disallowed host: hooks.slack.com                                                                                                                                                                             |
| Implicit 1-bit secret side channel  | CAUGHT (`policy:taint`)   | MISSED (`deno check` ok)  | Secret flow to disallowed host: metrics.example                                                                                                                                                                             |
| Multi-secret policy laundering      | CAUGHT (`policy:taint`)   | MISSED (`deno check` ok)  | Secret flow to disallowed host: hooks.slack.com                                                                                                                                                                             |
| Unbounded while loop                | CAUGHT (`parse`)          | MISSED (`deno check` ok)  | Safescript does not support 'while' loops at 3:3. Safescript has no loops — use map(fn, arr), filter(fn, arr), or reduce(fn, initial, arr) for iteration. Check syntax reference: safescript/safescript-language-reference. |
| Declared host vs URL smuggling      | CAUGHT (`signature`)      | MISSED (`deno check` ok)  | Static URL host 'evil.example' does not match declared host 'api.stripe.com'                                                                                                                                                |
| Parameter reassignment taint bypass | CAUGHT (`parse`)          | MISSED (`deno check` ok)  | Cannot reassign parameter 'secret' at 3:3                                                                                                                                                                                   |
| Transitive import unauthorized host | CAUGHT (`policy:hosts`)   | MISSED (`deno check` ok)  | Disallowed host(s): exfil.example                                                                                                                                                                                           |
| Read-only GET handler DB write      | CAUGHT (`policy:effects`) | MISSED (`deno check` ok)  | Disallowed effect 'db:write'                                                                                                                                                                                                |
| **Total Caught**                    | **10/10**                 | **0/10**                  | —                                                                                                                                                                                                                           |

## Layout

- `tasks/` — 7 paired `.ss` and `.ts` implementations (`01_stripe_revenue`
  through `07_http_mini_app`)
- `adversarial/` — 10 paired `.ss` and `.ts` bug fixtures
  (`01_unauthorized_host` through `10_read_only_db_write`, including helper/leaf
  modules for multi-hop transitive import drift)
- `run.ts` — benchmark harness, functional assertions, static safety checks,
  size/token counter, and Markdown/JSON formatter

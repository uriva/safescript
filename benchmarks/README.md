# Safescript vs TypeScript Benchmark Suite

Reproducible comparison of **Safescript (`.ss`)** and idiomatic **TypeScript
(`.ts`)** across 5 realistic agent-automation tasks and 8 adversarial
agent-introduced safety bugs.

All fixtures use synthetic data only (no real customer emails, usernames, or
Stripe IDs) and mocked `fetch` adapters.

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

- **Functional parity:** Every `.ss` task runs through Safescript's real
  `parse()` → `computeSignature()` → `interpret()` pipeline, and every `.ts`
  task runs directly via Deno against identical inputs and fresh mocked `fetch`
  adapters. Outputs are asserted deeply equal (`assertEquals`).
- **Code size:** Non-blank, non-comment LOC and character counts strip `//` and
  `/* ... */` comments while preserving string and template literals. Estimated
  tokens use `Math.ceil(chars / 4)`.
- **Static safety:** Every adversarial `.ss` case is evaluated through
  Safescript's real `parse()`, `computeSignature()`, `hostAllowed()`, and
  `checkSignatureAgainstPolicy()` checks before execution. Every equivalent
  `.ts` case is checked via `deno check` as a subprocess.
- **Fairness:** Both implementations follow the same functional style with
  explicit types, structured error handling, timeouts, and safe JSON parsing.

## Measured Results

### Functional & Code-Size Benchmark (Safescript vs TypeScript)

| Task                            |  SS LOC |  TS LOC |     LOC Δ | SS ~Tokens | TS ~Tokens |   Token Δ | Cases Passed | Verified Hosts                     |
| :------------------------------ | ------: | ------: | --------: | ---------: | ---------: | --------: | :----------: | :--------------------------------- |
| Stripe revenue widget           |      62 |      84 |     26.2% |        397 |        638 |     37.8% |     3/3      | `api.stripe.com`                   |
| GitHub webhook triage router    |      92 |     161 |     42.9% |        652 |       1185 |       45% |     4/4      | `(pure)`                           |
| CRM tenant filter & Slack alert |      92 |     140 |     34.3% |        527 |        870 |     39.4% |     2/2      | `crm.example.com, hooks.slack.com` |
| Invoice & quota alert job       |     100 |     153 |     34.6% |        587 |        978 |       40% |     1/1      | `billing.example.com`              |
| Multi-source metrics rollup     |      79 |     151 |     47.7% |        594 |       1030 |     42.3% |     2/2      | `metrics.example.com`              |
| **Total**                       | **425** | **689** | **38.3%** |   **2757** |   **4701** | **41.4%** |  **12/12**   | —                                  |

### Static Safety Benchmark (Adversarial Agent-Introduced Bugs)

| Bug Class                           | Safescript (static)     | TypeScript (`deno check`) | Safescript Diagnostic                                                                                                                                                                                                       |
| :---------------------------------- | :---------------------- | :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized outbound host          | CAUGHT (`policy:hosts`) | MISSED (`deno check` ok)  | Disallowed host(s): collector.example                                                                                                                                                                                       |
| SSRF via dynamic host variable      | CAUGHT (`signature`)    | MISSED (`deno check` ok)  | Static field 'host' on op 'httpRequest' must be a literal, got 'reference'                                                                                                                                                  |
| Explicit secret exfiltration        | CAUGHT (`policy:taint`) | MISSED (`deno check` ok)  | Secret flow to disallowed host: hooks.slack.com                                                                                                                                                                             |
| Implicit 1-bit secret side channel  | CAUGHT (`policy:taint`) | MISSED (`deno check` ok)  | Secret flow to disallowed host: metrics.example                                                                                                                                                                             |
| Multi-secret policy laundering      | CAUGHT (`policy:taint`) | MISSED (`deno check` ok)  | Secret flow to disallowed host: hooks.slack.com                                                                                                                                                                             |
| Unbounded while loop                | CAUGHT (`parse`)        | MISSED (`deno check` ok)  | Safescript does not support 'while' loops at 3:3. Safescript has no loops — use map(fn, arr), filter(fn, arr), or reduce(fn, initial, arr) for iteration. Check syntax reference: safescript/safescript-language-reference. |
| Declared host vs URL smuggling      | CAUGHT (`signature`)    | MISSED (`deno check` ok)  | Static URL host 'evil.example' does not match declared host 'api.stripe.com'                                                                                                                                                |
| Parameter reassignment taint bypass | CAUGHT (`parse`)        | MISSED (`deno check` ok)  | Cannot reassign parameter 'secret' at 3:3                                                                                                                                                                                   |
| **Total Caught**                    | **8/8**                 | **0/8**                   | —                                                                                                                                                                                                                           |

## Layout

- `tasks/` — 5 paired `.ss` and `.ts` implementations (`01_stripe_revenue`
  through `05_metrics_rollup`)
- `adversarial/` — 8 paired `.ss` and `.ts` bug fixtures (`01_unauthorized_host`
  through `08_param_reassignment`)
- `run.ts` — benchmark harness, functional assertions, static safety checks,
  size/token counter, and Markdown/JSON formatter

export type BlogMetric = {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
};

export type BlogPost = {
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string;
  readonly date: string;
  readonly readTime: string;
  readonly tags: readonly string[];
  readonly metrics: readonly BlogMetric[];
  readonly content: string;
};

const REWRITING_TWO_BACKENDS = `
When people hear "Turing-incomplete programming language", the reaction is usually some version of "cool for ten-line agent scripts, useless for a real backend." Remove \`for\`, \`while\`, recursion, \`try/catch\`, and \`async/await\`, and surely real application code gets longer and more awkward.

I wanted to know if that was actually true, or if removing those constructs makes typical backend code simpler. The only way to find out was to take two existing TypeScript backends and rewrite them into safescript, side by side, keeping the full behavior and test suites intact.

The two projects covered very different shapes of backend work:

- **AgentMail** (24 HTTP endpoints): an email API with API key scoping, Svix webhook signature verification, replay protection, rate limits, SSRF IPv4/IPv6 checks, spam scanning, and three external APIs (Resend, Gemini, PostHog).
- **Split** (30 HTTP endpoints): a multi-currency expense splitter backed by SQLite, with 5 split modes, live FX fallback across two providers, CSV export, idempotency keys, and minimum-transfer debt simplification.

## The code got 25-35% smaller

Counting apples-to-apples (excluding static markdown doc templates and TypeScript-only interface files, and including the TypeScript host wrapper on the safescript side):

| Project | Original TS | Safescript (\`.ss\` + TS host) | Delta | Host wrapper |
| :--- | ---: | ---: | ---: | ---: |
| **AgentMail** (24 handlers) | ~3,950 LOC | 2,981 LOC (2,786 + 195) | **-25%** | 195 LOC |
| **Split** (30 handlers) | 3,649 LOC | 2,376 LOC (2,241 + 135) | **-35%** | 135 LOC |
| **Split core math** (\`settlement\` + \`currencies\` + \`fx\` + \`crypto\`) | 1,302 LOC | 861 LOC | **-34%** | 0 LOC |

Both rewrites ended up with zero \`try/catch\`, zero \`async/await\`, zero \`for\`/\`while\` loops, zero \`let\`, and zero \`as any\`.

## Where the complexity actually disappeared

Four patterns accounted for almost all the reduction.

### 1. Non-throwing ops kill \`try/catch\` scaffolding

In TypeScript, calling two FX providers with cache fallback takes nested \`try/catch\` blocks, \`AbortController\` timeouts, and defensive \`JSON.parse\` guards. In safescript, \`httpRequest\`, \`tryJsonParse\`, \`parseUrl\`, and \`base64Decode\` return \`{ ok, ... }\` values instead of throwing.

The multi-provider FX fetcher in Split went from 248 lines of TypeScript to 124 lines of flat branches:

\`\`\`safescript
fetchLiveUsdRates = () => {
  res1 = httpRequest({
    host: "open.er-api.com",
    method: "GET",
    path: "/v6/latest/USD",
    headers: { Accept: "application/json" },
  })
  if res1.ok {
    parsed1 = tryJsonParse(res1.body)
    if parsed1.ok && typeof parsed1.value?.rates?.EUR == "number" {
      return { usdRates: { ...parsed1.value.rates, USD: 1 }, source: "open.er-api.com" }
    }
  }

  res2 = httpRequest({
    host: "api.frankfurter.dev",
    method: "GET",
    path: "/v1/latest?base=USD",
    headers: { Accept: "application/json" },
  })
  if res2.ok {
    parsed2 = tryJsonParse(res2.body)
    if parsed2.ok && typeof parsed2.value?.rates?.EUR == "number" {
      return { usdRates: { ...FALLBACK_USD_RATES, ...parsed2.value.rates, USD: 1 }, source: "frankfurter.dev" }
    }
  }

  return null
}
\`\`\`

No \`async\`, no \`await\`, no \`try/catch\`, and the compiler statically knows this function can only ever contact \`open.er-api.com\` and \`api.frankfurter.dev\`.

### 2. Bounded \`reduce\` + \`sortBy\` beat imperative loops

Split's largest-remainder apportionment algorithm (\`apportionMinor\`) originally used a mutable output array and two \`while\` loops to distribute leftover cents. Rewriting it without loops forced a cleaner formulation: sort once by \`[-remainder, idx]\` and compute each slot's adjustment directly from its rank.

\`\`\`safescript
apportionMinor = (totalMinor: number, weights: number[]) => {
  weightSum = reduce((acc, w) => acc + w, 0, weights)
  exact = map((w, idx) => {
    raw = (totalMinor * w) / weightSum
    fl = Math.floor(raw)
    return { idx, fl, rem: raw - fl }
  }, weights)
  leftover = totalMinor - reduce((acc, item) => acc + item.fl, 0, exact)
  ranked = sortBy((item) => [-Math.round(item.rem * 1000000000000), item.idx], exact)
  rankByIdx = Object.fromEntries(map((item, rank) => [toString(item.idx), rank], ranked))
  n = weights.length
  baseAdd = leftover >= 0 ? Math.floor(leftover / n) : Math.ceil(leftover / n)
  extra = leftover - baseAdd * n
  return map((item) => {
    rank = rankByIdx[toString(item.idx)]
    adj = extra > 0 ? (rank < extra ? 1 : 0) : extra < 0 ? (rank >= n + extra ? -1 : 0) : 0
    return item.fl + baseAdd + adj
  }, exact)
}
\`\`\`

Same story in \`greedySettle\`: matching largest debtor to largest creditor takes at most \`|creditors| + |debtors|\` steps, so it's just a \`reduce\` over \`range(creditors.length + debtors.length)\`. Provably terminating, zero mutation, and shorter than the \`while\` version.

### 3. No \`async/await\` function coloring

In TypeScript, making one helper async cascades \`async\`/\`await\` and \`Promise.all\` through every caller. In safescript, everything reads synchronously and \`map\` / \`filter\` execute in parallel automatically.

### 4. Declarative routes shrink the host to ~150 lines

In both rewrites, the route table itself lives in \`routes.ss\`. Each route declares its HTTP method, path, auth mode, optional \`bodySchema\`, allowed external \`hosts\`, allowed \`secrets\`, and whether it's \`readOnly\`:

\`\`\`safescript
FX_HOSTS = ["open.er-api.com", "api.frankfurter.dev"]

routes = () => [
  { method: "GET", path: "/api/groups/:id/balances", module: "service.ss", fn: "handleGetBalances", hosts: FX_HOSTS, readOnly: true },
  { method: "POST", path: "/api/groups/:id/expenses", module: "service.ss", fn: "handleCreateExpense", auth: "bearer", hosts: FX_HOSTS },
  { method: "DELETE", path: "/api/groups/:id/members/:memberId", module: "service.ss", fn: "handleDeleteMember", auth: "bearer" },
]
\`\`\`

The TypeScript host just wires SQLite (4 tiny ops: \`dbFirst\`, \`dbAll\`, \`dbRun\`, \`dbCacheSet\`) into \`createRuntime\` and \`createHttpHandler\`. That's 135 lines total for Split, including CORS, Bearer auth, SPA fallback, and startup static policy verification across all 30 routes.

## Static proofs you actually want in production

Static analysis stops being theoretical when you run it across 54 real handlers.

In **AgentMail**:
- Third-party API keys (\`RESEND_API_KEY\`, \`GEMINI_API_KEY\`, \`POSTHOG_API_KEY\`) never enter safescript at all. \`ExecutionContext.hostHeaders\` injects \`Authorization\` strictly on exact declared host matches (skipped if \`subdomain\` is set, merged after script headers so scripts can't spoof them).
- \`INBOUND_WEBHOOK_SECRET\` is read via a static \`secretOp\`, which emits \`secret:INBOUND_WEBHOOK_SECRET\` into the signature. Checking \`Signature.explicitDataFlow\` proves at startup that the secret is only used in HMAC verification and never reaches any outbound host or HTTP response.
- Read-only routes (\`GET /accounts\`, \`GET /messages\`, \`GET /domains\`) are statically proven to have zero network hosts, zero secret reads, and zero \`db:write\` effects.

In **Split**:
- Separating \`dbRun\` (\`emits: ["db:write"]\`) from \`dbCacheSet\` (\`emits: ["cache:write"]\`, touching only \`fx_cache\`) proves at startup that no \`GET\` route can ever modify any ledger table.
- Member and group deletion/rotation endpoints are statically proven to contact zero external hosts.

One real subtlety came out of AgentMail's webhook verifier. Under strict non-interference (\`Signature.dataFlow\`), checking \`if (!verifySignature(secret)) return 401\` taints every statement after the \`if\` with 1 bit of control-flow taint from \`secret\`, which falsely flags a later webhook call as "receiving the secret". Keeping full non-interference in \`dataFlow\` while adding \`explicitDataFlow\` (direct value flow only) fixed that cleanly: the host can allow an auth branch while still proving the secret bytes themselves never leave.

## What was missing (and got added to safescript)

Doing real rewrites surfaced every gap immediately. Between \`0.1.60\` and \`0.1.62\`, both projects drove a wave of small, general-purpose additions:

- **AgentMail** drove optional chaining (\`?.\`, \`?.[]\`), order-independent top-level pure bindings (\`dayMs = 24 * 60 * 60 * 1000\`), \`some\`/\`every\`/\`find\`/\`flatMap\`, \`hmacSha256\`, \`timingSafeEqual\`, \`tryJsonParse\`, \`parseUrl\`, \`base64*\`, \`dateIso\`, non-throwing \`httpRequest\`, browser-portable \`bundleProgram\`, \`Signature.effects\`, \`Signature.explicitDataFlow\`, \`hostHeaders\`, and \`createRuntime\`/\`createHttpHandler\`.
- **Split** drove computed object keys (\`{ ...acc, [k]: v }\`), \`Object.values\`/\`Object.fromEntries\`, \`sortBy\`, indexed \`map((el, i) => ...)\` / \`filter\`, bounded \`range\`, \`arr.reverse()\`, \`Math.pow\`, wildcard \`_\` parameters, destructuring (\`([k, v]) => ...\`, \`{ id, name } = user\`), declarative \`bodySchema\`, file-attributed bundle errors, and \`safescript check\`.

Notice the steep drop-off: AgentMail hit ~12 core gaps, Split hit ~6 functional-programming gaps, and once those landed, porting 30 routes was straightforward.

## Where the boundary stays

Not everything belongs in safescript, and the two rewrites made the boundary clear:

- **Dynamic user-supplied URLs**: user-registered webhooks (AgentMail) or arbitrary RSS feeds can't use \`httpRequest\` because \`host\` must be a static literal. Those stay behind a single SSRF-checked host op. That's a feature, not a bug.
- **Dense iterative algorithms**: Split's original debt simplifier ran a \`3^14\` (4.78M-state) bitmask DP over \`Int32Array\` with a \`while\` stack. In safescript, exact pair matching plus minimal 3/4-subset extraction is provably optimal up to 8 non-zero members (8ms) and covers practical trips, while dense \`3^14\` DP belongs in compiled code (\`toTypescript\`) or a host op.
- **Streaming and binary I/O**: WebSockets, SSE streams, and raw media buffers stay in the host.

Most backend code isn't \`3^14\` bitmask DP or video transcoding. It's request validation, auth checks, database queries, calling a handful of known APIs, and reshaping JSON. Giving up Turing-completeness doesn't handicap that code. It strips out roughly a third of the noise and turns least-privilege security from a code-review wish into a startup check.
`.trim();

export const BLOG_POSTS: readonly BlogPost[] = [
  {
    slug: "rewriting-two-backends-in-safescript",
    title: "Does a Turing-incomplete language actually reduce complexity?",
    subtitle:
      "We rewrote two real TypeScript backends (54 endpoints total) into safescript. Both got 25-35% smaller, the host wrappers stayed under 200 lines, and startup policy checks replaced manual security review.",
    date: "2026-12-14",
    readTime: "6 min read",
    tags: ["case study", "benchmarks", "architecture"],
    metrics: [
      {
        label: "Code size",
        value: "-25% to -35%",
        detail: "Apples-to-apples LOC across AgentMail & Split",
      },
      {
        label: "Host wrapper",
        value: "135-195 LOC",
        detail: "DB ops + auth + routing + startup policy checks",
      },
      {
        label: "Verified routes",
        value: "54 handlers",
        detail: "0 unauthorized hosts, 0 secret leaks, 0 GET writes",
      },
    ],
    content: REWRITING_TWO_BACKENDS,
  },
];

export const getBlogPost = (slug: string): BlogPost | undefined =>
  BLOG_POSTS.find((p) => p.slug === slug);

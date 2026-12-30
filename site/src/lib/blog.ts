import { SAFEAPP_HANDOFF_URL, SAFEAPP_URL } from "@/lib/analytics";
import { TACTICS_BLOG_POST } from "./blog-tactics";
import {
  type BlogFeaturedSnippet,
  RATTLE_BLOOD_CRM_SNIPPET,
} from "./featured-snippets";

export { type BlogFeaturedSnippet, RATTLE_BLOOD_CRM_SNIPPET };

export type BlogMetric = {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
};

export type BlogContentBlock =
  | { readonly kind: "markdown"; readonly markdown: string }
  | { readonly kind: "featured_snippet"; readonly snippet: BlogFeaturedSnippet };

export type BlogPost = {
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string;
  readonly date: string;
  readonly readTime: string;
  readonly ogImage?: string;
  readonly tags: readonly string[];
  readonly metrics: readonly BlogMetric[];
  readonly featuredSnippet?: BlogFeaturedSnippet;
  readonly content: string;
  readonly blocks?: readonly BlogContentBlock[];
};

const RATTLE_BLOOD_FILELESS_BEFORE_CRM = `
Two new AI-first programming languages dropped in December 2026: **Rattle** from Anthropic and **Blood** from Anomaly (the team behind OpenCode). Both are serious engineering efforts built around the idea that agents will write most code going forward.

Seeing both land in the same month raises an obvious question: does safescript still need to exist?

Once you look past the "language for AI agents" headline, Rattle, Blood, and safescript are aiming at completely different layers of the stack.

## Three languages, two different paradigms

**Rattle** is a Rust-like systems language paired with a dependent-type proof assistant (AnTT). Functions carry \`requires\` and \`ensures\` contracts, and the compiler rejects a build unless the proof checks all the way down to x86-64 Linux machine code. It is built for functional correctness in low-level systems code like parsers, compression libraries, and kernels. Anthropic's own README notes that it is an unmaintained research preview, restricted to x86-64 Linux, and not security audited for verifying untrusted or malicious code.

**Blood** is a zero-GC systems language that compiles through LLVM to native binaries and WebAssembly. It gives you compile-time memory safety without Rust's lifetime annotations, typed effects (\`needs { .Net, .Fs, .Clock }\`), package capability manifests (\`package.blood\`), built-in property testing and model checking, and sub-second incremental checks across millions of lines of code. It competes with Rust, C, and Go for fast systems tooling, CLIs, and native GPU apps.

Notice what Rattle and Blood have in common. Both are general-purpose, Turing-complete systems languages, and both live squarely inside the traditional file-and-git workflow. Blood expects a \`package.blood\` workspace on disk and optimizes checking diffs across local files. Rattle runs a multi-hour Linux compiler bootstrap over a file tree.

Neither questions files, repositories, build pipelines, or human code review. They try to make the existing workflow faster or more correct.

## Where coarse effects stop protecting you

Blood's typed effect system is the closest overlap with safescript. Requiring a function to declare \`needs { .Net, .Fs }\` is a huge step up from TypeScript or Python, where any dependency can open a socket or read the filesystem silently.

The catch shows up the moment an agent script legitimately needs both sensitive data and network access. Almost every useful workflow does: read a Stripe key and call \`api.stripe.com\`, query a customer table and notify Slack, verify a webhook secret and forward an event.

Once a function has \`.Net\` in its effect signature, a coarse capability system cannot tell you *which host* it talks to, whether a prompt injection slipped in a second outbound request, or whether \`customers.email\` was serialized into a Slack payload that should only contain \`customers.company\`.

In the [safescript benchmark suite](https://github.com/uriva/safescript/tree/main/benchmarks), we test 8 adversarial agent-introduced bugs statically before any code runs. Here is how static type-checking, coarse effect systems, and safescript's DAG analysis compare when the function is already permitted to make HTTP calls:

| Adversarial Bug Class | TypeScript (\`deno check\`) | Coarse Effects (e.g. \`needs { .Net }\`) | Safescript (static signature) |
| :--- | :--- | :--- | :--- |
| Unauthorized outbound host | Missed | Missed (host is a runtime string) | Caught (\`policy:hosts\`) |
| SSRF via dynamic host variable | Missed | Missed | Caught (\`host\` must be a static literal) |
| Explicit secret exfiltration to another host | Missed | Missed | Caught (\`policy:taint\`) |
| Implicit 1-bit secret side channel (branch PC taint) | Missed | Missed | Caught (\`dataFlow\` non-interference) |
| Multi-secret policy laundering | Missed | Missed | Caught (\`policy:taint\`) |
| Unbounded \`while\` loop / DoS | Missed | Missed (Turing-complete) | Caught at parse time (no loops/recursion) |
| Declared host vs URL smuggling | Missed | Missed | Caught (static URL host mismatch) |
| Parameter reassignment taint bypass | Missed | Missed | Caught (immutable parameters) |

Coarse effects still catch plenty of real mistakes, like a pure parser package trying to use \`.Net\` or \`std.Unsafe\`. What they do not solve is fine-grained information flow and exfiltration once network access is on the table.

Because safescript is Turing-incomplete and compiles to a static DAG with literal host names, whole-program information-flow tracking comes out automatically with zero proof annotations. Across the 5 automation tasks in the same benchmark suite, safescript also comes out **38.3% smaller in LOC** and **41.4% smaller in tokens** than idiomatic TypeScript, and runs inline inside V8, Cloudflare Workers, or a browser tab in milliseconds with no LLVM build step and no VM cold start.

## Why GitHub and files are the wrong abstraction for apps

That brings up the bigger bet behind safescript. GitHub was designed around three assumptions from the human-coding era:

1. Code lives in text files so humans can navigate directories in an editor.
2. Trust comes from human PR review over line-by-line text diffs.
3. Software is distributed by cloning whole repositories and trusting maintainer identity.

When agents write and continuously modify software, all three turn into drag. Agents do not care about folder hierarchies, and files create artificial coupling and merge conflicts between unrelated functions. Asking a human to read a 1,500-line AI pull request every time an internal tool changes turns code review into theater. Spinning up a git repo, a CI workflow, and a Docker container just to deploy a 20-line CRM, webhook triage filter, or ops dashboard is absurd overhead.

Software is splitting in two:

- **The data plane**: compilers, databases, media pipelines, native GPU interfaces, and heavy compute. These stay in files and git repos. Rust, Blood, and Rattle belong here.
- **The control plane**: internal tools, CRUD apps, dashboards, webhooks, API glue, and agent skills. This is the majority of business software by volume and almost all of the secret-leakage attack surface. It does not need files, repos, or human PRs.

## What file-less programming looks like in practice

Here is a complete, live, multi-user CRM on [SafeApp](${SAFEAPP_URL("blog_inline", "rattle-blood-and-file-less-programming")}), which uses safescript as a file-less entity store of discrete functions:
`.trim();

const RATTLE_BLOOD_FILELESS_AFTER_CRM = `
That is 12 lines. No repo, no schema migration boilerplate, no REST router, no client/server split code, no Dockerfile.

It stays 12 lines because the static signature removes whole layers of glue:

- **Policy derives placement.** The compiler inspects \`add\`, sees \`dbTransact\`, places it on the server, and auto-wires the RPC boundary from \`<form onSubmit={add}>\`. Secrets and server-only DB tables physically cannot cross into client code.
- **Capability diffs replace PR reviews.** An agent creates a branch, edits a function, runs \`test*\` checks, and auto-merges straight to production with zero human review as long as tests pass and the capability signature did not widen (no new hosts, secrets, or DB column egress).
- **Normalized AST hashes replace git commits.** \`hashProgram\` strips whitespace, comments, and internal variable names before hashing. Functions are imported by content hash plus an explicit \`perms { hosts, envReads, dataFlow }\` assertion rather than by trusting a mutable repo tag.

To build that same CRM in a compiled systems language like Blood, even with \`@derive(http.Api)\` and \`pkg/ui.web\`, you still define structs, SQL queries, HTTP service contracts, a Wasm frontend build, and external hosting. And after all of that, you still cannot safely let an agent edit and auto-merge production code without a human reviewing the diff or wrapping the whole thing in a sandbox.

## Keeping the boundary clear

None of this means safescript replaces Blood or Rattle. If you are building a search tool to beat \`ripgrep\`, a GPU-rendered desktop editor, a video transcoder, or a verified OS kernel, a Turing-incomplete DAG is the wrong tool. Keep heavy compute, streaming, and arbitrary third-party native libraries in the data plane as external services or host ops, and let safescript govern the control plane and every secret moving between them.

Rattle and Blood are making file-based systems programming faster and safer for agents. The bigger shift for everyday apps is dropping files, git repos, and manual code review altogether.
`.trim();

const RATTLE_BLOOD_FILELESS = [
  RATTLE_BLOOD_FILELESS_BEFORE_CRM,
  `\`\`\`safescript\n${RATTLE_BLOOD_CRM_SNIPPET.code}\n\`\`\``,
  RATTLE_BLOOD_FILELESS_AFTER_CRM,
].join("\n\n");

const RATTLE_BLOOD_BLOCKS: readonly BlogContentBlock[] = [
  { kind: "markdown", markdown: RATTLE_BLOOD_FILELESS_BEFORE_CRM },
  { kind: "featured_snippet", snippet: RATTLE_BLOOD_CRM_SNIPPET },
  { kind: "markdown", markdown: RATTLE_BLOOD_FILELESS_AFTER_CRM },
];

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

Both rewrites ended up with zero \`try/catch\`, zero \`async/await\`, zero \`for\`/\`while\` loops, zero \`let\`, and zero \`as any\`. The same pattern shows up on smaller automation tasks in the [benchmark suite](/#benchmarks), and you can poke at the language and static verifier directly in the [live playground](/#playground).

## Where the complexity actually disappeared

Five patterns accounted for almost all the reduction.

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

### 4. Dependency injection without threading \`ctx\` everywhere

In TypeScript you usually pick between two annoying options. Split used explicit DI, threading a \`ServiceContext\` (\`{ db, fetcher, now }\`) and \`db\` handles down through dozens of service and helper functions just so tests could swap in SQLite, a mock \`fetch\`, and a frozen clock. AgentMail went the other way and reached into module singletons (\`process.env\`, \`globalThis.fetch\`, shared \`Map\` caches), keeping function signatures clean at the cost of global state in tests.

In safescript, external effects only exist as host-provided ops and execution context. \`fetchLiveUsdRates()\` takes zero arguments, \`listMemberRows(groupId)\` takes just \`groupId\`, and yet every test spins up an isolated runtime with its own in-memory DB, mock \`fetch\`, and frozen clock without touching globals. For pure unit tests inside \`.ss\`, \`override(fn, { httpRequest: mockHttp })\` swaps any op or helper transitively down the call graph with zero signature changes. It behaves like algebraic effects by default.

### 5. Declarative routes shrink the host to ~150 lines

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
- Third-party API keys (\`RESEND_API_KEY\`, \`GEMINI_API_KEY\`, \`POSTHOG_API_KEY\`) never enter application code at all. The host injects \`Authorization\` headers strictly on exact declared host matches (skipped if a subdomain is set, merged after script headers so scripts can't spoof them).
- \`INBOUND_WEBHOOK_SECRET\` is read through a static secret op, which tags the signature with \`secret:INBOUND_WEBHOOK_SECRET\`. Startup verification proves the secret is only used in HMAC verification and never reaches any outbound host or HTTP response.
- Read-only routes (\`GET /accounts\`, \`GET /messages\`, \`GET /domains\`) are statically proven to have zero network hosts, zero secret reads, and zero \`db:write\` effects.

In **Split**:
- Separating ledger writes (\`db:write\`) from FX cache updates (\`cache:write\`) proves at startup that no \`GET\` route can ever modify any ledger table.
- Member and group deletion/rotation endpoints are statically proven to contact zero external hosts.

One interesting subtlety shows up on webhook auth checks. Under strict non-interference (\`dataFlow\`), checking \`if (!verifySignature(secret)) return 401\` taints every statement after the \`if\` with 1 bit of control-flow taint from \`secret\`, which flags a later outbound call as receiving the secret. Separating full non-interference (\`dataFlow\`) from direct value flow (\`explicitDataFlow\`) resolves that cleanly: a policy can allow an auth guard while still proving the secret bytes themselves never leave.

## Where the boundary stays

Not everything belongs in safescript, and the two rewrites made the boundary clear:

- **Dynamic user-supplied URLs**: user-registered webhooks (AgentMail) or arbitrary RSS feeds can't use \`httpRequest\` because \`host\` must be a static literal. Those stay behind a single SSRF-checked host op. That's a feature, not a bug.
- **Dense iterative algorithms**: Split's original debt simplifier ran a \`3^14\` (4.78M-state) bitmask DP over \`Int32Array\` with a \`while\` stack. In safescript, exact pair matching plus minimal 3/4-subset extraction is provably optimal up to 8 non-zero members (8ms) and covers practical trips, while dense \`3^14\` DP belongs in compiled code (\`toTypescript\`) or a host op.
- **Streaming and binary I/O**: WebSockets, SSE streams, and raw media buffers stay in the host.

Most backend code isn't \`3^14\` bitmask DP or video transcoding. It's request validation, auth checks, database queries, calling a handful of known APIs, and reshaping JSON. Giving up Turing-completeness doesn't handicap that code. It strips out roughly a third of the noise and turns least-privilege security from a code-review wish into a startup check.

If you want to ship a small tool, dashboard, or webhook in safescript without wiring up your own host, [SafeApp](${SAFEAPP_URL("blog_inline", "rewriting-two-backends-in-safescript")}) runs it as a hosted file-less app with zero sign-in.
`.trim();

export const BLOG_POSTS: readonly BlogPost[] = [
  TACTICS_BLOG_POST,
  {
    slug: "rattle-blood-and-file-less-programming",
    title: "Rattle, Blood, and why the next app language has no files",
    subtitle:
      "Anthropic's Rattle and Anomaly's Blood optimize systems code inside git repos. Agent-built apps and glue code have a different bottleneck: killing files, containers, and manual PR review.",
    date: "2026-12-27",
    readTime: "6 min read",
    ogImage: "/og/rattle-blood-and-file-less-programming.png",
    tags: ["analysis", "architecture", "file-less"],
    metrics: [
      {
        label: "Adversarial bugs",
        value: "8/8 caught",
        detail: "Static host, taint, loop & SSRF checks before execution",
      },
      {
        label: "Code size vs TS",
        value: "-38.3% LOC",
        detail: "41.4% fewer tokens across 5 automation benchmarks",
      },
      {
        label: "Full-stack app",
        value: "12 lines",
        detail: "Live DB, UI, RPC split & policy checks with 0 files",
      },
    ],
    featuredSnippet: RATTLE_BLOOD_CRM_SNIPPET,
    content: RATTLE_BLOOD_FILELESS,
    blocks: RATTLE_BLOOD_BLOCKS,
  },
  {
    slug: "rewriting-two-backends-in-safescript",
    title: "Does a Turing-incomplete language actually reduce complexity?",
    subtitle:
      "We rewrote two real TypeScript backends (54 endpoints total) into safescript. Both got 25-35% smaller, the host wrappers stayed under 200 lines, and startup policy checks replaced manual security review.",
    date: "2026-12-14",
    readTime: "5 min read",
    ogImage: "/og/rewriting-two-backends-in-safescript.png",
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

export const getBlogBlocks = (post: BlogPost): readonly BlogContentBlock[] =>
  post.blocks ?? [{ kind: "markdown", markdown: post.content }];

export const getBlogSafeAppUrl = (post: BlogPost, medium = "blog"): string =>
  post.featuredSnippet
    ? SAFEAPP_HANDOFF_URL(
        medium,
        post.slug,
        post.featuredSnippet.code,
        post.featuredSnippet.preset,
      )
    : SAFEAPP_URL(medium, post.slug);

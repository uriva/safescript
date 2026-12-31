---
name: safeapp
description: Build, deploy, and manage agent-native applications, dashboards, and internal tools on SafeApp (https://app.safescript.cc). File-free, git-free architecture where policy derives placement, with auto-provisioned relational database, zero-latency KV, task queues, and live SSR previews.
---

# SafeApp Platform Skill

SafeApp (`https://app.safescript.cc`) is an agent-native, file-free, and git-free application platform where **policy derives placement**. Applications are collections of discrete Safescript functions stored in an entity store and manipulated via REST API (`/api/v1/apps`).

In SafeApp, the database IS the state — there is no double mechanism.

Canonical platform spec: `https://app.safescript.cc/llms.txt`. Safescript language spec: `https://safescript.cc/llms.txt` (load the `safescript` skill / `references/safescript-language-reference.md` for full language syntax).

---

## Quickstart for Agents (1-Call Zero-Auth Deploy)

### Option A: Single-Call Zero-Auth Deploy (Raw Safescript — Fastest)
No account or token needed to spin up a live app. POST raw Safescript directly:
```http
POST https://app.safescript.cc/api/v1/apps?title=Leads+CRM
Content-Type: text/plain

add = (lead) => dbTransact({ namespace: "leads", patch: lead })

render = () => (
  <Card title="Leads CRM">
    <Table rows={dbQuery("leads").items} />
    <form onSubmit={add}>
      <input name="company" placeholder="Company" />
      <input name="contact" placeholder="Contact" />
      <input name="status" placeholder="Status" />
      <button type="submit">Add</button>
    </form>
  </Card>
)
```
*Returns `{ "ok": true, "liveUrl": "https://app.safescript.cc/preview/leads-crm-x7k2/main", "claimUrl": "https://app.safescript.cc/claim/...", "expiresAt": "...", "adminToken": "sa_..." }`. Always share both `liveUrl` and `claimUrl` with the user so they can permanently claim or lock their app.*

### Option B: Single-Call JSON with Pre-Seeded SQLite Data
```http
POST https://app.safescript.cc/api/v1/apps
Content-Type: application/json

{
  "title": "Leads CRM",
  "data": {
    "leads": [
      { "company": "Northwind", "contact": "Dana", "status": "Qualified" },
      { "company": "Meridian", "contact": "Yael", "status": "Won" }
    ]
  },
  "code": "render = () => (<Card title='Leads CRM'><Table rows={dbQuery('leads').items} /></Card>)"
}
```
*Use the returned `adminToken` (`Authorization: Bearer <adminToken>`) for subsequent updates (`POST /api/v1/apps/:appId/functions` or `POST /api/v1/apps/:appId/data/:namespace`). If an endpoint returns HTTP `402` (`code: "UPGRADE_REQUIRED"`), surface `upgradeUrl` (and `claimUrl`) directly to the user.*

### Option C: Built-in Starter Templates (`template` param)
Pass `"template": "default" | "dashboard" | "crud"` to `POST /api/v1/apps` when creating an app without custom `code` (returns HTTP `400` with `errorCode: "VALIDATION_ERROR"` on unknown template names):
- `"default"` (also `"todo"`): Classic Todo starter template.
- `"dashboard"`: Interactive KPI dashboard (`<Page>`, `<Grid>`, `<Stat>`, `<Table>`, `<Badge>`, `<select onChange>` region filter).
- `"crud"`: Persistent SQLite CRUD mini-app (`dbQuery`, `dbTransact`, `dbDelete`, add form, status toggle, delete actions).

```http
POST https://app.safescript.cc/api/v1/apps
Content-Type: application/json

{ "title": "Q4 KPI Dashboard", "template": "dashboard" }
```
*(Legacy explicit empty templates `"empty"` and `"custom"` are also accepted for no-seed apps.)*

---

## 1. Authentication & App Access

- **Base URL:** `https://app.safescript.cc`
- **Headers:** `Authorization: Bearer <TOKEN>` or `x-safeapp-token: <TOKEN>`
- **Instant Guest Admin Session (Zero Email):** `POST /api/v1/auth/guest` with `{}` → `{ ok: true, token: "sa_guest_..." }`
- **Private App Gate & Email Allowlists:** Pass `"isPrivate": true` and/or `"allowedEmails": ["alice@example.com"]` on `POST /api/v1/apps` (or `PATCH /api/v1/apps/:appId`). A non-empty `allowedEmails` defaults `isPrivate: true` and strictly restricts access to listed emails on `/preview`, `/rpc`, `/auth/magic-code`, `/auth/verify`, `/auth/token`, and `/auth/login-link`.
- **Direct-Access Login Links:** On `POST /api/v1/apps`, pass `"loginEmail"` (or a single-email `allowedEmails` array with `createLoginLink !== false`) to receive an inline `loginUrl` and `loginUrlExpiresAt` (optional `loginLinkTtlSeconds`, default 24h, capped to `deleteAt`). Mint additional links via `POST /api/v1/apps/:appId/auth/login-link` (`Authorization: Bearer <adminToken>`, `{ "email": "alice@example.com", "ttlSeconds": 86400 }`). Opening `?login_token=...` sets an `HttpOnly; SameSite=Lax` cookie and `302`-redirects to the clean URL; unfurler bots and `HEAD` requests get `200` with no cookie.
- **Auto-Delete TTL (`ttlSeconds` / `deleteAt`):** Pass `"ttlSeconds"` (60s–365d) or `"deleteAt"` (ISO timestamp) on `POST /api/v1/apps` or `PATCH /api/v1/apps/:appId` (`null` clears it). Independent of unclaimed sandbox `expiresAt` (never cleared on claim). Expired apps return HTTP `410 Gone` and are permanently deleted by the scheduled sweep.
- **Headless User Token Minting (For Browser Testing):**
  `POST /api/v1/apps/:appId/auth/token` with `{ "email": "admin@example.com" }` → open `/preview/:appId/:branch?auth_token=<userToken>`.

---

## 2. Application Contract & Publishing Functions

1. `render()` (or `render(state)`): **Required.** Returns a View ADT tree (`{ tag, attrs, on, text, children }`). Can query `dbQuery("namespace").items` directly; both SSR and interactive client re-renders bridge `dbQuery` automatically.
2. `update(state, action, payload)` (or standalone action functions): **Optional.** Handles UI events and mutates data via `dbTransact({ namespace, id, patch })` or `dbDelete({ namespace, id })`.
3. `initialState()`: **Optional.** Transient client UI state (tabs, search filter). Defaults to `{}`.
4. `handleQueueTask(taskName, payload)`: **Optional.** Background queue worker entrypoint.
5. **Separate server functions for secrets/crons:** Define standalone functions (e.g. `dailyDigest = () => ...` and `test* = () => ...`) alongside `render` rather than mixing `readSecret(...)` into a unified `app(event)` switch — unified branches share return-source analysis so secrets read in another branch can taint `render()` output.

### Publishing, Testing & Policy-Gated Merge
- **Raw Safescript (`Content-Type: text/plain` or `application/safescript`):**
  `POST /api/v1/apps/:appId/functions?summary=...` (or `/branches/:branch/functions`; add `?replace=true` to replace all functions).
- **JSON (`Content-Type: application/json`):**
  `POST /api/v1/apps/:appId/functions` with `{ "updates": { "render": "...", "oldFn": null }, "deleteFunctions": ["oldFn"], "summary": "..." }` (or `{ "code": "render = () => { ... }" }`).
- **Built-in Sandboxed Testing (`/test` & `runTests`):**
  - `POST /api/v1/apps/:appId/test` (or `/branches/:branch/test`) runs all `test*` / `*Test` functions and `app(event)` `event.type == "test"` triggers (or an explicit `tests: ["testAddLead"]` list) using `assert(cond)` / `assert({ condition, message })` and `override`.
  - **Copy-on-write sandbox by default (`useData: true`):** Tests read the app's real SQLite & KV data, while every `dbTransact` / `dbDelete` / `kvSet` / `kvDelete` stays in memory and is discarded after each test — zero production mutations.
  - Pass `{ "code": "testRender = () => assert(len(dbQuery('leads').items) > 0)" }` (or `Content-Type: text/plain`) for ad-hoc or pre-deploy tests.
  - Pass `{ "useData": false, "seedData": { "leads": [{ "id": "1", "company": "Acme" }] } }` for isolated fixture-only unit tests.
  - Gate deploys automatically by passing `runTests: true` (or `?runTests=true`) on `POST /api/v1/apps` or `POST /api/v1/apps/:appId/functions` — failing tests reject the deploy with HTTP `422` (`errorCode: "TESTS_FAILED"`). Use `dryRun: true` (or `?dryRun=true`) to validate policy, bundle build, SSR, and tests without persisting changes.
- **No-Git Merkle Call-DAG, Querying, Branching, 3-Way Merge & Rollback:**
  - Query call tree like a DB: `GET /api/v1/apps/:appId/tree?ref=main&depth=2&touchesDb=leads&tier=server` and `GET /api/v1/apps/:appId/nodes/:hash?ref=main`.
  - Draft node edits (returns `candidateRootHash` + non-destructive `/preview/:appId/@<hash>` without touching `main`): `POST /api/v1/apps/:appId/edits` with `{ "baseRef": "main", "edits": [{ "target": "fnName", "code": "...", "scope": "all" | "path" }] }`.
  - Advance/create/rollback ref (with CAS + automatic disjoint-subtree 3-way merge): `POST /api/v1/apps/:appId/refs/:ref` with `{ "rootHash": "sha256:...", "expectedRootHash": "sha256:..." }` (or `{ "rollbackTo": "sha256:..." }`).
  - History, diff & branch cleanup: `GET /api/v1/apps/:appId/refs/:ref/history`, `GET /api/v1/apps/:appId/diff?from=main&to=feat-x`, `DELETE /api/v1/apps/:appId/refs/:ref`.
  - Create branch: `POST /api/v1/apps/:appId/branches` with `{ "name": "feat-x", "fromBranch": "main" }` (non-`main` branch previews run in a non-destructive sandbox over live data)
  - Run tests on branch: `POST /api/v1/apps/:appId/branches/:branch/test`
  - 3-way policy-gated auto-merge (auto-merges disjoint subtrees, returns `409` on same-node conflicts, succeeds without human review when tests pass and no new secrets/hosts/egress edges were added): `POST /api/v1/apps/:appId/branches/:branch/merge` with `{ "targetBranch": "main" }`
  - Read deployed functions on a branch: `GET /api/v1/apps/:appId/branches/:branch/functions`
  - Public RPC invocation (auto-wraps single payload into first param, enforces secret-return policy): `POST /api/v1/apps/:appId/branches/:branch/rpc` with `{ "functionName": "listItems", "args": {} }`
  - Admin ad-hoc server invocation (requires `adminToken` with `can_update_functions`; accepts named `{ "<paramName>": ... }` or single-param payload): `POST /api/v1/apps/:appId/branches/:branch/run` with `{ "functionName": "seedData", "args": {} }`

---

## 3. Built-in Capability Ops

- **Database:** `dbQuery("leads")` or `dbQuery({ namespace: "leads", where: { status: "Active" } }).items`, `dbTransact({ namespace: "leads", id: leadId, patch: { status: "Won" } })`, `dbDelete({ namespace: "leads", id: leadId })`.
- **Key-Value Store:** `kvGet("counter").value`, `kvSet({ key: "counter", value: 1, expireInSeconds: 3600 })`, `kvDelete("counter")`.
- **Task Queue:** `queueEnqueue({ queue: "default", taskName: "sync", payload: { id: "1" }, delaySeconds: 60 })`.
- **Scheduled Cron Jobs:** Configure via `POST /api/v1/apps/:appId/crons` (`{ "schedule": "0 9 * * *", "functionName": "dailyDigest", "runNow": true }`), `GET /api/v1/apps/:appId/crons`, or inline on `POST /api/v1/apps` (`"crons": [...]` or `?cron=0+9+*+*+*:dailyDigest`). Supports 5-field UTC cron (`*/5 * * * *`) and macros (`@hourly`, `@daily`, `@weekly`, `@every_5m`).
- **Vaulted Secrets (Server-Only):** Configure via `POST /api/v1/apps/:appId/secrets` (`{ "name": "STRIPE_KEY", "allowedHosts": ["api.stripe.com"], "value": "..." }`), read in server functions via `readSecret("STRIPE_KEY")`.
- **Namespace & Column-Level DB Egress Policy:** Configure inline at creation via `?egress=customers.company:hooks.slack.com;customers:api.stripe.com` (or JSON `"egress": { "customers.company": ["hooks.slack.com"], "customers": ["api.stripe.com"] }`), or via `POST /api/v1/apps/:appId/resources/database/rules`. SafeApp proves column-level `(source -> host)` edges at compile time, allowing `c.company` to reach Slack while blocking `c.email` or whole-row dumps (`db:ns.*` — note that unprojected rows or `len(dbQuery("ns").items)` also carry `db:ns.*`).

---

## 4. UI Primitives & Event Bindings

Use built-in UI tag syntax (desugars statically to `{ tag, attrs, on, children }`):
- **Page & Grid:** `<Page title="Pipeline" subtitle="Q4"><Grid cols={3}>...</Grid></Page>`
- **Card:** `<Card title="Pipeline" subtitle="Q4 Deals">{children}</Card>`
- **Table:** `<Table rows={leads} />` (auto-infers clean columns) or `<Table columns={["company", "status"]} rows={leads} />`
- **Badge:** `<Badge variant="success">Active</Badge>` (`success | warning | danger | info | neutral`)
- **Stat:** `<Stat label="MRR" value="$45,200" />`
- **Raw HTML:** `<RawHtml html="<div>...</div>" />`
- **Events (`onClick`, `onChange`, `onInput`, `onSubmit`):**
  - `onClick={fn}`: `<button onClick={toggleLead} data-payload={jsonStringify({ id: lead.id })}>Toggle</button>` invokes `toggleLead(payload)` (client or server RPC; `payload` comes from `data-payload` JSON or `{}`) and re-renders while preserving input focus.
  - `onChange={fn}` / `onInput={fn}`: `<select onChange={setRegion}>...</select>` calls `setRegion(state, selectedValue)` directly on the client for instant filtering.
  - `onSubmit={fn}`: `<form onSubmit={addLead}><input name="company" /><button type="submit">Add</button></form>` serializes `<input name="...">` fields into a single object passed to `addLead(formData)` and resets the form.

### Copy-Pasteable Dashboard Recipe
```safescript
initialState = () => ({ region: "All" })
setRegion = (state, region) => ({ region: region })
sumRev = (acc, r) => acc + r.revenue

render = (state) => {
  all = [
    { account: "Northwind", region: "NA", revenue: 42000, status: "Healthy" },
    { account: "Meridian", region: "EU", revenue: 35000, status: "Watch" },
    { account: "Koto", region: "APAC", revenue: 31000, status: "Healthy" }
  ]
  rows = state.region == "All" ? all : filter((r) => r.region == state.region, all)
  total = reduce(sumRev, 0, rows)
  tableRows = map((r) => ({
    account: r.account,
    region: r.region,
    revenue: `$${r.revenue}`,
    status: <Badge variant={r.status == "Healthy" ? "success" : "warning"}>{r.status}</Badge>
  }), rows)
  return (
    <Page title="Revenue Dashboard" subtitle="Filter live KPIs by region">
      <select id="region" onChange={setRegion}>
        <option value="All" selected={state.region == "All"}>All Regions</option>
        <option value="NA" selected={state.region == "NA"}>NA</option>
        <option value="EU" selected={state.region == "EU"}>EU</option>
        <option value="APAC" selected={state.region == "APAC"}>APAC</option>
      </select>
      <Grid cols={2}>
        <Stat label="Revenue" value={`$${total}`} />
        <Stat label="Accounts" value={`${len(rows)}`} />
      </Grid>
      <Card title="Accounts">
        <Table columns={["account", "region", "revenue", "status"]} rows={tableRows} />
      </Card>
    </Page>
  )
}
```

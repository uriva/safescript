# Safescript Language Reference

Safescript is a Turing-incomplete, statically verified functional programming
language. Programs compile to static Directed Acyclic Graphs (DAGs) with exact
host, data-flow, resource, and complexity signatures—no VM or container sandbox
required.

## Deploy Live Mini Apps with SafeApp

AI agents can deploy live Safescript mini apps, dashboards, and webhooks with
zero auth and zero GitHub repos via **SafeApp** (`https://app.safescript.cc`).

- **Full HTTP API & starter templates:** `https://app.safescript.cc/llms.txt`
- **Hosted runtime:** `https://app.safescript.cc`

## 1. Critical Differences from JavaScript / TypeScript

| Concept              | JS / TS (Rejected)              | Safescript (Valid)                                                                           |
| :------------------- | :------------------------------ | :------------------------------------------------------------------------------------------- |
| Variable assignment  | `const x = 1` / `let y = 2`     | `x = 1` (no `const`/`let`/`var`; semicolons optional)                                        |
| Function declaration | `export async function f(x) {}` | `f = (x: number): number => { return x * 2 }` (no `async`/`await`/`export`)                  |
| HTTP requests        | `await fetch("https://...")`    | `httpRequest("https://api.com/path")` or `httpRequest({ host: "api.com", path: "/path" })`   |
| Loops                | `for (...)`, `while (...)`      | `map`, `filter`, `reduce`, `some`, `every`, `find`, `flatMap`                                |
| Array methods        | `arr.map(x => x * 2)`           | `map((x) => x * 2, arr)` (top-level `map`/`filter`/`reduce`/`some`/`every`/`find`/`flatMap`) |
| Dynamic host         | `httpRequest({ host: dynVar })` | `host` (or `url` in unary/object `httpRequest`) **must** be a string literal                 |
| Error handling       | `try { ... } catch (e) {}`      | Check `res.ok` / `res.status == 200` with `if` / `else if` / ternary                         |

**Forbidden constructs:** `const`/`let`/`var`, `async`/`await`/`export`,
`for`/`while`, recursion (direct or mutual), classes, `new`,
`try`/`catch`/`throw`.

## 2. Program Structure, Types & Functions

A file contains optional `import` declarations, optional `type` aliases,
optional top-level pure value bindings, optional `doc(...)` annotations, and
named functions in any order:

```safescript
domain = "example.com"
limits = { sendsPerDay: 20, sendsPerMonth: 100 }

type Lead = { id: string, company: string, active: boolean }

formatLead = (lead: Lead, prefix: string = "Lead"): string => {
  return `${prefix}: ${lead.company}`
}

activeSummaries = (leads: Lead[], tag: string): string[] => {
  active = filter((l) => l.active, leads)
  return map((l) => formatLead({ lead: l, prefix: tag }), active)
}
```

- **Top-level value bindings (order-independent, pure):** `maxRetries = 3`,
  `dayMs = 24 * 60 * 60 * 1000`, `monthMs = 30 * dayMs`. Can reference other
  top-level bindings (cycles rejected) and be imported across local `.ss`
  modules via `bundleProgram`.
- **Optional chaining & nullish coalescing:** `obj?.user?.email ?? "none"`,
  `arr?.[0]`.
- **Higher-order iteration:** `map(fn, arr)` and `filter(fn, arr)` (1-arg
  `(el) => ...` or 2-arg indexed `(el, idx) => ...`), `reduce(fn, init, arr)`,
  `some(fn, arr)`, `every(fn, arr)`, `find(fn, arr)`, `flatMap(fn, arr)`,
  `sortBy(fn, arr)` (stable multi-key tuple sort), and bounded `range(n)` /
  `range(start, end)`.
- **Standard globals:** `JSON.parse`, `JSON.stringify`, `Object.keys`,
  `Object.values`, `Object.entries`, `Object.fromEntries`, `Array.isArray`,
  `Math.floor`, `Math.ceil`, `Math.round`, `Math.abs`, `Math.min`, `Math.max`,
  `Math.pow`.
- **Contextual keywords, wildcard `_` & trailing commas:** `from`, `as`,
  `perms`, and `hash` are only keywords inside `import` headers and can be used
  freely as variable, parameter, or function names; `_` is permitted as an
  unused parameter wildcard (`(_, idx) => ...`). Trailing commas are accepted in
  imports, parameter lists, function/HOF calls, objects, and arrays.

- **Types (optional — inferred when omitted):**
  - Primitives: `string`, `number`, `boolean` (`any` / `unknown` also accepted
    as inferred)
  - Arrays & Objects: `string[]`, `{ name: string, scores: number[] }[]`
  - Type aliases: `type User = { id: number, name: string }`
  - Note: bare `: object` is not a type — omit the annotation or specify fields
    `{ key: string }`.
- **Calling user functions:**
  - Positional: `myFn(arg1, arg2)`
  - Named object: `myFn({ param1: arg1, param2: arg2 })` (required when the
    function declares default parameter values like `prefix: string = "Lead"`).
- **Control flow & early returns:**
  ```safescript
  classify = (n: number): string => {
    if n > 0 {
      return "positive"
    } else if n == 0 {
      return "zero"
    } else {
      return "negative"
    }
  }
  ```
  Parentheses around `if` conditions are optional (`if (x == 1) { ... }` works
  too). Variables assigned before a `return` must precede their use.

## 3. Expressions, Strings, Spread & Iteration

- **Literals:** `"double"`, `'single'`, `` `template ${expr}` ``, `42`, `3.14`,
  `true`, `false`, `null`, `undefined`, `[1, 2]`,
  `{ a: 1, "$users": {}, $users: {}, shorthand }`. (Special object keys like
  `"$users"` or `"Content-Type"` can be quoted or use `$name` in object literals
  and `obj.$users` / `obj["$users"]` for access.)
- **String interpolation & `+`:**
  - Template literals `` `/users/${userId}?page=${page}` `` safely coerce
    strings, numbers, booleans, and nullish values (and throw `TypeError` on
    objects/arrays—use `jsonStringify(obj)` for JSON).
  - `+` adds numbers or concatenates strings with primitives (`"Order #" + 42`).
- **Object & Array spread, computed keys & nested/rest destructuring:**
  - Object spread & computed keys:
    `nextState = { ...state, [key]: val, count: state.count + 1 }`
  - Array spread: `nextItems = [...state.items, newItem]`
  - Destructuring in assignments & params (including nested patterns & `...rest`):
    `[k, v] = pair`, `[first, ...rest] = items`,
    `{ id, name: label, roles: [primary, ...others] } = user`,
    `{ parts: [_, ...chunks] } = split(str, "@")`,
    `map(([k, v]) => [k, v * 2], Object.entries(obj))`,
    `map(({ id, name }) => ..., users)`
- **Pipelines (`pipe`) & point-free composition (preferred for multi-step transforms):**
  - **Value-first:** `pipe(val, trim, toLowerCase, split(","))`
  - **Point-free reverse composition** (valid as top-level fn definition, inside `map(...)`, or immediately called):
    ```safescript
    extractMentions = pipe(
      ternary(isString, identity, ""),
      replaceAll("<<MS>>", " "),
      replaceAll("<<ME>>", " "),
      regexReplace("@([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})", "<<MS>>$1<<ME>>"),
      split("<<MS>>"),
      tail,
      map(pipe(split("<<ME>>"), head, toLowerCase)),
      reduce((acc, x) => acc.includes(x) ? acc : [...acc, x], []),
    )
    ```
  - **Curried point-free HOFs** (omit the final array arg): `map(fn)`,
    `filter(fn)`, `reduce(fn, init)`, `flatMap(fn)`, `sortBy(fn)`, `some(fn)`,
    `every(fn)`, `find(fn)`.
  - **Point-free combinators:**
    - Unary: `identity`, `not`, `isString`, `isNumber`, `isBoolean`, `isArray`,
      `isObject`, `isNull`, `head`/`first`, `tail`, `last`,
      `toLowerCase`/`lower`, `toUpperCase`/`upper`, plus any unary op (`trim`,
      `len`, `keys`, `values`, `reverse`, `jsonStringify`, `toString`, ...).
    - Parameterized: `ternary(cond, onTrue, onFalse)` (each slot accepts a
      combinator/fn OR a plain value), `replace(needle, repl)`,
      `replaceAll(needle, repl)`, `regexReplace(pattern, repl, flags?)`,
      curried 1-arg `split(delim)`, `join(delim)`, `slice(start, end?)`,
      `includes(sub)`, `startsWith(p)`, `endsWith(s)`, `prop(key)`, `at(idx)`,
      `equals(v)`/`eq(v)`, `defaultTo(fallback)`.
  - Single-expression combinator stages inside `pipe(...)` are beta-reduced at
    parse time (zero extra call-frame overhead).
- **UI tag expressions (desugars statically to
  `{ tag, attrs, on, children }`):**
  - Supports HTML tags (`<form onSubmit={add}>`,
    `<input name="company" required />`), built-in UI primitives
    (`<Card title="CRM">`, `<Table rows={items} />`,
    `<Stat label="MRR" value="$12k" />`,
    `<Badge variant="success">Won</Badge>`), fragments (`<>...</>`),
    `{/* comments */}`, `{...spread}`, and non-recursive user-defined
    Capitalized components.
  - Functions support both block bodies (`f = (x) => { return x }`) and
    expression bodies (`f = (x) => (<Card>{x}</Card>)`).
- **Operators (low → high precedence):** `cond ? a : b`, `??`, `||`, `&&`,
  `== != < > <= >=`, `+ -`, `* / %`, `-x !x typeof x`, `obj.field` /
  `obj?.field` / `arr[i]` / `arr?.[i]`.
- **String & Array dot helpers:**
  - `.length` on arrays and strings
  - String methods: `s.slice(start, end?)` / `s.substring(...)`,
    `s.split(delim)`, `s.includes(sub)`, `s.toLowerCase()`, `s.toUpperCase()`,
    `s.trim()`, `s.startsWith(p)`, `s.endsWith(s)`, `s.replace(a, b)`,
    `s.replaceAll(a, b)`
  - Array methods: `arr.slice(start, end?)`, `arr.join(delim?)`,
    `arr.includes(item)`, `arr.reverse()` (non-mutating)
  - Standard globals: `JSON.parse(s)`, `JSON.stringify(v)`, `Object.keys(o)`,
    `Object.values(o)`, `Object.entries(o)`, `Object.fromEntries(pairs)`,
    `Array.isArray(x)`, `Math.floor/ceil/round/abs/min/max/pow`
- **Iteration (`map`, `filter`, `reduce`, `some`, `every`, `find`, `flatMap`,
  `sortBy`):**
  - `map(fn, array)` — parallel transform (`(el) => ...` or `(el, idx) => ...`);
    also valid as a void statement (`map((x) => sendHook(x), items)`)
  - `filter(fn, array)` — parallel predicate (`(el) => ...` or
    `(el, idx) => ...`)
  - `reduce(fn, initial, array)` — sequential 2-arg fold (`(acc, el) => ...`)
  - `some(fn, array)`, `every(fn, array)`, `find(fn, array)`,
    `flatMap(fn, array)`, `sortBy(fn, array)` — desugared at parse time onto
    `map`/`filter`/`reduce`/`arraySortBy`
  - Inline arrow functions inside `map`/`filter`/`reduce` **can read outer
    variables/parameters**:
    ```safescript
    toggleTodo = (todos: { id: number, done: boolean }[], targetId: number) => {
      return map((t) => t.id == targetId ? { ...t, done: !t.done } : t, todos)
    }
    ```

## 4. Built-in Operations Reference

Ops accept named arguments `op({ key: val })`; ops marked **(unary)** also
accept `op(val)`, and ops marked **(pos)** accept positional args.

### I/O & Meta

- `httpRequest` **(unary `url`)**:
  `httpRequest("https://api.example.com/items")` or
  `httpRequest({ host: "api.example.com", method: "POST", path: "/items", headers: { Authorization:`Bearer
  ${token}`}, body: jsonStringify(payload), timeout: 60000, subdomain: "eu" })`
  → `{ status: number, body: string, ok: boolean, error: string }`. (`host` or
  `url` must be a static string literal; `timeout` is in ms, default `60000`.)
  On timeout, `ok` is `false`, `error` is `"REQUEST_TIMEOUT"`, and `status` is
  `0`. Other transport failures (DNS, TLS, connection reset) return `ok: false`
  with the network error message instead of throwing. Always check
  `if (!res.ok) { return { error: res.status, body: res.body } }` before calling
  `jsonParse(res.body)` so timeouts and 5xx pages return structured diagnostics.
  Hosts may also configure `ExecutionContext.hostHeaders` to inject per-host
  auth headers strictly on exact declared `host` matches (skipped on `subdomain`
  and merged after caller headers). **Multi-host scripts with different
  secrets:** an `if (resA.status != 200) { return ... }` branch
  control-flow-taints all later statements in `dataFlow` with `resA`'s secret,
  blocking subsequent `httpRequest` calls to a different host under full
  non-interference policies. Either issue independent `httpRequest` calls to all
  hosts _before_ branching on status codes and join the parsed results in
  memory, guard with
  `assert({ condition: resA.status == 200, message: "..." })`, or inspect
  `Signature.explicitDataFlow` when checking direct value flow.
- `assert` **(unary `condition`)**: `assert(x == 42)` or
  `assert({ condition: x == 42, message: "bad x" })` → `{ ok: true }`.
- `doc`: `doc({ text: "Module docs" })` or
  `doc({ target: myFn, text: "Fn docs" })`.

### JSON, Type & Object Ops

- `jsonParse` / `parseJson` **(unary `text`)**: `jsonParse(str)` → parsed value
  directly (`.value` also supported for legacy compatibility). Auto-repairs
  invalid backslash escapes. Throws on invalid JSON.
- `tryJsonParse` **(unary `text`)**: `tryJsonParse(str)` →
  `{ ok: boolean, value: any, error: string }`. Never throws; use for untrusted
  input.
- `jsonStringify` **(unary `value`)**: `jsonStringify(val)` → `string`.
  (`stringStringify` returns `{ text: string }`.)
- `typeOf` / `typeof` **(unary `value`)**: returns
  `"string" | "number" | "boolean" | "array" | "object" | "null" | "undefined"`.
- `toString` **(unary `value`)**: converts primitive/nullish value to `string`
  (throws on object/array).
- `len` / `length` **(unary `value`)**: `len(arrOrStr)` or `length(arrOrStr)` →
  `number` (or `x.length`).
- `objectKeys` / `keys` **(unary `obj`)**: `keys(obj)` → `string[]`.
- `objectValues` / `values` **(unary `obj`)**: `values(obj)` /
  `Object.values(obj)` → `any[]`.
- `objectEntries` / `entries` **(unary `obj`)**: `entries(obj)` /
  `Object.entries(obj)` → `[string, any][]`.
- `objectFromEntries` / `fromEntries` **(unary `entries`)**:
  `fromEntries(pairs)` / `Object.fromEntries(pairs)` → `object` (also powers
  computed keys `{ [k]: v }`).
- `merge`: `merge({ a: obj1, b: obj2 })` → `{ result: object }` (prefer
  `{ ...obj1, ...obj2 }`).
- `pick` **(pos `obj, keys`)**: `pick(obj, ["id", "name"])` or
  `pick({ obj, keys: ["id"] })` → `{ result: object, obj: object }`.

### String & Array Ops

- `stringConcat` **(unary `parts`)**: `stringConcat(["a", "b"])` →
  `{ result: string }` (prefer `` `${a}${b}` ``).
- `stringSplit` / `split` **(pos `text, delimiter`)**: `split(str, ",")` →
  `{ parts: string[] }`.
- `stringSlice` / `slice` **(pos `text, start, end?`)**: `slice(strOrArr, 0, 5)`
  → sliced string or array directly.
- `stringIncludes` **(pos `haystack, needle`)**: `stringIncludes(str, "sub")` →
  `{ result: boolean }` (or `str.includes("sub")` → `boolean`).
- `stringStartsWith` **(pos `text, prefix`)**: `stringStartsWith(str, "pre")` or
  `str.startsWith("pre")` → `boolean`.
- `stringEndsWith` **(pos `text, suffix`)**: `stringEndsWith(str, "suf")` or
  `str.endsWith("suf")` → `boolean`.
- `stringLower` **(unary `text`)**: `stringLower(str)` → `{ result: string }`
  (or `str.toLowerCase()` → `string`).
- `stringUpper` **(unary `text`)**: `stringUpper(str)` or `str.toUpperCase()` →
  `string`.
- `stringTrim` / `trim` **(unary `text`)**: `trim(str)` or `str.trim()` →
  `string`.
- `stringReplace` **(pos `haystack, needle, replacement, all?`)**:
  `stringReplace({ haystack, needle, replacement, all: true })` →
  `{ result: string, count: number }`.
- `stringRegex` **(pos `text, pattern, flags?`)**:
  `stringRegex(str, "id=(\\d+)", "i")` → `{ match: boolean, groups: string[] }`
  (passing `"g"` in `flags` also includes `matches: string[]` with all matches).
- `stringRegexReplace` **(pos `text, pattern, replacement, flags?`)**:
  `stringRegexReplace(str, "[^a-z0-9]", "_")` → `{ result: string }`
  (ReDoS-guarded; `flags` defaults to `"g"`).
- `parseUrl` **(unary `url`)**: `parseUrl(url)` →
  `{ ok, protocol, hostname, port, username, password, pathname, search, href, error }`.
- `parseNumber` **(pos `text, radix?`)**: `parseNumber("42")` /
  `parseNumber("ff", 16)` → `{ ok: boolean, value: number }`.
- **Math (pure):** `mathFloor` (`Math.floor`), `mathCeil` (`Math.ceil`),
  `mathRound` (`Math.round`), `mathAbs` (`Math.abs`), `mathMin` (`Math.min`),
  `mathMax` (`Math.max`), `mathPow` (`Math.pow`).
- `urlEncode` **(unary `text`)**: `urlEncode(str)` → `{ encoded: string }`.
- `base64urlEncode` **(unary `text`)**: `base64urlEncode(str)` →
  `{ encoded: string }`.
- `base64urlDecode` **(unary `encoded`)**: `base64urlDecode(b64)` →
  `{ text: string }` (UTF-8; lossy for arbitrary bytes).
- `base64Encode` **(unary `text`)**: `base64Encode(str)` → `{ encoded: string }`
  (standard base64).
- `base64Decode` **(unary `encoded`)**: `base64Decode(b64)` →
  `{ ok: boolean, text: string, error: string }` (standard or URL-safe alphabet;
  non-throwing, fails on invalid UTF-8).
- `base64DecodedSize` **(unary `encoded`)**: `base64DecodedSize(b64)` →
  `{ ok: boolean, bytes: number, error: string }` (decoded byte length without
  UTF-8 decoding; use for binary size checks).
- `buildMultipartBody`:
  `buildMultipartBody({ fields: { k: "v" }, files: [{ name, filename, content, contentType }] })`
  → `{ body: string, boundary: string }`.
- `arrayAppend` **(pos `array, element`)**: `arrayAppend(arr, item)` →
  `{ array: any[] }` (prefer `[...arr, item]`).
- `arrayIncludes` **(pos `array, item`)**: `arrayIncludes(arr, item)` or
  `arr.includes(item)` → `boolean`.
- `indexBy` **(pos `array, key`)**: `indexBy(rows, "id")` → `{ [id]: row }`
  (builds an O(1) lookup map in one step — use this instead of nested
  `map`/`filter` loops to join two arrays without hitting the step budget).
- `arrayConcat` **(unary `parts`)**: `arrayConcat([arr1, arr2])` → `any[]`
  (prefer `[...arr1, ...arr2]`).
- `arrayReverse` / `reverse` **(unary `array`)**: `reverse(arr)` /
  `arr.reverse()` → non-mutating reversed copy.
- `arraySortBy` **(pos `items, keys`)**: stable deterministic sort by parallel
  keys (prefer `sortBy((x) => [-x.score, x.name], arr)`).
- `range` **(pos `start, end?`)**: `range(n)` → `[0..n-1]`, `range(start, end)`
  → `[start..end-1]` (bounded).
- `arrayJoin` / `join` **(unary `array`, pos `array, delimiter?`)**:
  `join(arr, ", ")` or `arr.join(", ")` → `string`.

### Crypto & Source Ops

- `sha256` **(unary `data`)**: `sha256(str)` or
  `sha256({ data: str, encoding: "hex" })` → `{ hash: string }` (`"base64url"`
  default or `"hex"`).
- `hmacSha256`: `hmacSha256({ key, data, encoding?, keyEncoding? })` →
  `{ signature: string }`. `encoding` is `"hex"` (default), `"base64"`, or
  `"base64url"`. `keyEncoding` is `"utf8"` (default) or `"base64"` (for secrets
  encoded as base64, e.g. Svix).
- `timingSafeEqual`: `timingSafeEqual({ a, b })` → `{ equal: boolean }`
  (constant-time comparison; hashes both inputs before comparing).
- **Hybrid Post-Quantum (recommended):**
  - `generateHybridKemKeyPair()` → `{ publicKey: string, privateKey: string }`
    (`X25519 + ML-KEM-768`, marks `env:randomBytes`).
  - `hybridKemPublicFromPrivate` **(unary `privateKey`)** →
    `{ publicKey: string }`.
  - `hybridKemEncapsulate` **(unary `publicKey`)**:
    `hybridKemEncapsulate({ publicKey, salt?, info? })` →
    `{ ciphertext: string, sharedKey: string }` (HKDF-SHA-256 256-bit AES-GCM
    key; marks `env:randomBytes`).
  - `hybridKemDecapsulate({ ciphertext, privateKey, salt?, info? })` →
    `{ sharedKey: string }` (HKDF-SHA-256 256-bit AES-GCM key).
  - `generateHybridSignKeyPair()` → `{ publicKey: string, privateKey: string }`
    (`Ed25519 + ML-DSA-65`, marks `env:randomBytes`).
  - `hybridSignPublicFromPrivate` **(unary `privateKey`)** →
    `{ publicKey: string }`.
  - `hybridSign({ data, privateKey })` → `{ signature: string }`.
  - `hybridVerify({ data, signature, publicKey })` → `{ valid: boolean }`
    (non-throwing; requires both Ed25519 and ML-DSA-65 verification to succeed).
- **Symmetric AES-GCM:**
  - `aesGenerateKey()` → `{ key: string }`.
  - `aesEncrypt({ plaintext, key })` → `{ ciphertext: string, iv: string }`.
  - `aesDecrypt({ ciphertext, iv, key })` → `{ plaintext: string }`.
  - `tryAesDecrypt({ ciphertext, iv, key })` →
    `{ ok: boolean, plaintext: string, error: string }` (non-throwing AES-GCM
    decrypt).
- **Classical (backward compatibility):**
  - `generateEd25519KeyPair()` → `{ publicKey: string, privateKey: string }`.
  - `ed25519PublicFromPrivate` **(unary `privateKey`)** →
    `{ publicKey: string }`.
  - `ed25519Sign({ data, privateKey })` → `{ signature: string }`.
  - `generateX25519KeyPair()` → `{ publicKey: string, privateKey: string }`.
  - `x25519PublicFromPrivate` **(unary `privateKey`)** →
    `{ publicKey: string }`.
  - `x25519DeriveKey({ myPrivateKey, theirPublicKey, salt, info })` →
    `{ derivedKey: string }`.
- **Sources:**
  - `timestamp()` → `{ timestamp: number }` (ms; marks `env:timestamp`).
  - `randomBytes` **(unary `length`)**: `randomBytes(32)` or
    `randomBytes({ length: 32, encoding: "hex" })` → `{ bytes: string }`
    (`"base64url"` default or `"hex"`; marks `env:randomBytes`).
- **Dates (UTC, pure):**
  - `dateIso` **(unary `ms`)**: `dateIso(ms)` →
    `{ ok: boolean, iso: string, error: string }` (ISO 8601 string).

## 5. UI Tags (Declarative Mini-Apps & Dashboards)

UI tag expressions desugar statically at parse time into plain objects
(`{ tag, ...topFields, attrs?, on?, children? }`) with lowercased `tag` names,
full static taint tracking, and clean JS/TS transpilation:

```safescript
HealthBadge = (props: { ok: boolean }) => (
  props.ok
    ? <Badge variant="success">Healthy</Badge>
    : <Badge variant="warning">Attention</Badge>
)

render = (orders: { id: string, amount: number }[], save: string) => (
  <Page title="Revenue" subtitle="Last 24h">
    <Grid columns={2}>
      <Stat label="Orders" value={orders.length} />
      <HealthBadge ok={orders.length > 0} />
    </Grid>
    <Card title="Recent Orders">
      <Table columns={["id", "amount"]} rows={orders} />
    </Card>
  </Page>
)
```

- **Promoted top-level fields:** `columns`, `rows`, `props`, and `rawHtml` on
  any tag; `title` and `subtitle` on `<Page>` / `<Card>`; `label` and `value` on
  `<Stat>`; `html` and `content` on `<raw_html>` / `<rawHtml>` / `<html>`. Other
  attrs live under `attrs` (`className` → `attrs.class`, `htmlFor` →
  `attrs.for`, bare boolean attrs like `required` → `true`).
- **Events (`on`):** Attributes matching `on[A-Z]*` or `on-*` map to
  `on: { submit: "add" }`. Passing a bare top-level identifier
  (`onSubmit={add}`) emits its string name; inline arrow functions
  (`onSubmit={() => ...}`) are rejected at parse time.
- **Fragments, spread & comments:** `<>...</>` / `<Fragment>...</Fragment>`
  desugar to arrays of children. `{/* comment */}` and `{...sharedAttrs}` are
  supported.
- **Custom components:** Capitalized user-defined functions (e.g.
  `<HealthBadge ok={true} />`) are expanded statically (recursive cycles are
  rejected at parse time). Single-parameter components receive packed attrs
  (plus `children` when present) as that parameter when not passed directly or
  when using spread.
- **Expression bodies:** UI components often omit braces:
  `CardView = (title) => (<Card title={title} />)`.

## 6. Host Runtime (`createRuntime` & `createHttpHandler`)

Embed `.ss` modules in Deno, Node, or browser hosts with static policy
verification before serving traffic:

```ts
import {
  createGuardOps,
  createHttpHandler,
  createRuntime,
  hostOp,
  secretOp,
} from "@uri/safescript";

const guards = createGuardOps();
const runtime = createRuntime({
  loadSource: async (spec, fromPath) => ({
    path: fromPath
      ? new URL(spec, `file://${fromPath}`).pathname
      : `/app/${spec}`,
    source: await Deno.readTextFile(`./app/${spec}`),
  }),
  ops: {
    ...guards.ops,
    getSecret: secretOp(["SIGNING_KEY"], (k) => Deno.env.get(k)),
    saveNote: hostOp({
      emits: ["db:write"],
      run: async ({ note }) => ({ ok: true }),
    }),
  },
});

const { handleRequest, verifyPolicies } = createHttpHandler({
  runtime,
  routesModule: { module: "routes.ss" }, // exports routes = () => [...]
  authModule: { module: "auth.ss" }, // exports authorize = (headers) => ...
  withLock: guards.withKeyedLock,
  healthPath: "/health",
  cors: true,
});

const violations = (await verifyPolicies()).flatMap((r) => r.violations);
if (violations.length > 0) throw new Error(violations.join("\n"));
```

- **`createRuntime(config)`:** Takes
  `{ loadSource, ops?, getFetch?, getHostHeaders?, maxSteps? }`. Returns
  `{ registry, unaryFields, load, clearCache, run, signature, verifyPolicies }`.
  `load` bundles local unpinned imports (`./shared.ss`) via `bundleProgram`.
- **`hostOp(spec)` / `secretOp(allowlist, readSecret)`:** Wrap host capabilities
  with static `hosts` and `emits` labels (`secret:<NAME>`, `db:write`, etc.).
  `secretOp` requires a static string secret name.
- **`createGuardOps()`:** Provides concurrency-safe `ops.markReplay`,
  `ops.checkRateLimit`, `withKeyedLock(key, fn)`, and `reset()`.
- **`createHttpHandler(config)`:** Takes
  `{ runtime, routes?, routesModule?, authModule?, authenticate?, withLock?, healthPath?, cors?, defaultHeaders?, notFound?, formatValidationError?, extraPolicies?, secretHostAllowlist? }`.
  - **Route fields:**
    `{ method, path, module, fn, auth?, rawBody?, bodySchema?, lock?, lockKey?, hosts?, secrets?, readOnly? }`.
  - **Declarative `bodySchema`:** Per-field rules supporting `type`
    (`"string" | "number" | "boolean" | "array" | "object"`), `required`,
    `nullable`, `trim`, `min`, `max`, `positive`, `nonnegative`, `enum`, and
    `pattern`. Returns `400` with `{ error: { code, message } }` on failure.
  - **Handler inputs:** `.ss` route handlers receive
    `{ params, query, headers, body, jsonError, origin, pathname, ...authContext }`
    and return `{ status, body?, text?, headers? }`.
  - **Static `verifyPolicies()`:** Checks every route's `hosts`, `secrets`,
    `explicitDataFlow` (secret→host allowlist), and enforces
    `disallowedEffects: ["db:write"]` when `readOnly: true` — including across
    transitive local imports.

## 7. Testing (`override`), Imports, Signatures & CLI

- **Mocking ops or functions with `override` & cached test runs:**
  `override(targetFn, { httpRequest: mockHttp })` returns a rewritten DAG where
  `httpRequest` (even inside transitive callees) is replaced by `mockHttp`. Run
  zero-arg test functions with `safescript test [file.ss]` (`--no-cache`,
  `--cache-file <path>`). Passing deterministic tests (zero hosts, zero
  `envReads`, zero effects) are cached per-test in `.safescript/test-cache.json`
  by normalized transitive closure hash.
- **Local multi-file imports (`bundleProgram`):**
  `import { helper, defaultLimit } from "./shared.ss"` bundles local `.ss`
  modules with collision-safe module isolation and imported top-level bindings.
- **Content-addressed imports (CLI / library):**
  `import helper from "https://example.com/mod.ss" perms { hosts: ["api.example.com"] } hash "sha256:..."`
  (Note: host environments that expose skill functions directly as tools disable
  `import` inside inline `run_safescript` calls.)
- **Static signatures & policy verification:** `computeSignature` returns
  `hosts`, `envReads`, `effects` (all `emits` labels, including void calls like
  `db:write` or `secret:KEY`), `dataFlow` (full non-interference including 1-bit
  `if`-branch control-flow taint), and `explicitDataFlow` (direct value flow
  only).
- **CLI check:** Use `safescript check [--syntax-only] <file.ss>...` to
  type-check and verify modules from the CLI (with file-attributed errors across
  bundled imports).

## 8. Top Agent Mistakes to Avoid

1. **Calling `fetch(...)` instead of `httpRequest(...)`** — `fetch` is rejected
   at parse time. Use `httpRequest("https://...")` or
   `httpRequest({ host, path })`.
2. **Writing JS keywords or loops** — `const`, `let`, `var`, `async`, `await`,
   `export`, `for`, `while`, `try`/`catch`, `throw`, `new`, `class`, and
   recursion are all rejected. Use bare assignments (`x = 1`) and
   `map`/`filter`/`reduce`/`some`/`every`/`find`/`flatMap`/`sortBy`.
3. **Using array methods instead of top-level HOFs** — write
   `map((x) => x * 2, arr)`, not `arr.map((x) => x * 2)`.
4. **Reassigning parameters or outer variables** — `param = ...` or mutating an
   outer binding inside a lambda fails parse-time taint integrity checks. Bind a
   new variable name instead.
5. **Passing dynamic hosts or mismatched `host`/`url`** — `host` and `url` on
   `httpRequest` must be string literals, and their hostnames must match.
6. **Passing inline arrow functions in UI tag events** — `onSubmit={() => ...}`
   is rejected. Define a named handler and pass `onSubmit={handleSubmit}`.
7. **Interpolating objects/arrays in template literals** — `` `${obj}` `` throws
   `TypeError`. Use `jsonStringify(obj)`.
8. **Skipping `res.ok` / `tryJsonParse` checks** — check
   `if (!res.ok || res.status != 200)` before parsing `res.body`, and use
   `tryJsonParse(raw)` for untrusted JSON.
9. **Branching on host A's response before calling host B** — under full
   non-interference (`dataFlow`), an `if (resA.status != 200)` branch taints
   later calls to other hosts. Issue independent `httpRequest` calls before
   branching, or inspect `explicitDataFlow` when appropriate.
10. **Calling ops with `db:write` inside `readOnly: true` routes** —
    `verifyPolicies()` statically rejects `GET` routes marked `readOnly: true`
    if any direct or transitive call emits `db:write`.
11. **Forgetting `return` in block bodies or named args for defaults** — block
    functions (`{ ... }`) must include `return`, and functions with default
    parameter values must be called with named object args
    (`formatLead({ lead: l })`).

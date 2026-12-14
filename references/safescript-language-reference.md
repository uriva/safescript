# Safescript Language Reference

Safescript is a Turing-incomplete, statically verified functional programming
language. Programs compile to static Directed Acyclic Graphs (DAGs) with exact
host, data-flow, resource, and complexity signatures—no VM or container sandbox
required.

## 1. Critical Differences from JavaScript / TypeScript

| Concept              | JS / TS (Rejected)              | Safescript (Valid)                                                                         |
| :------------------- | :------------------------------ | :----------------------------------------------------------------------------------------- |
| Variable assignment  | `const x = 1` / `let y = 2`     | `x = 1` (no `const`/`let`/`var`; semicolons optional)                                      |
| Function declaration | `export async function f(x) {}` | `f = (x: number): number => { return x * 2 }` (no `async`/`await`/`export`)                |
| HTTP requests        | `await fetch("https://...")`    | `httpRequest("https://api.com/path")` or `httpRequest({ host: "api.com", path: "/path" })` |
| Loops                | `for (...)`, `while (...)`      | `map`, `filter`, `reduce`, `some`, `every`, `find`, `flatMap`                              |
| Array methods        | `arr.map(x => x * 2)`           | `map((x) => x * 2, arr)` (top-level `map`/`filter`/`reduce`/`some`/`every`/`find`/`flatMap`) |
| Dynamic host         | `httpRequest({ host: dynVar })` | `host` (or `url` in unary/object `httpRequest`) **must** be a string literal               |
| Error handling       | `try { ... } catch (e) {}`      | Check `res.ok` / `res.status == 200` with `if` / `else if` / ternary                       |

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

- **Top-level value bindings (order-independent, pure):**
  `maxRetries = 3`, `dayMs = 24 * 60 * 60 * 1000`, `monthMs = 30 * dayMs`.
  Can reference other top-level bindings (cycles rejected) and be imported
  across local `.ss` modules via `bundleProgram`.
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
  `true`, `false`, `null`, `undefined`, `[1, 2]`, `{ a: 1, "$users": {}, $users: {}, shorthand }`.
  (Special object keys like `"$users"` or `"Content-Type"` can be quoted or use
  `$name` in object literals and `obj.$users` / `obj["$users"]` for access.)
- **String interpolation & `+`:**
  - Template literals `` `/users/${userId}?page=${page}` `` safely coerce
    strings, numbers, booleans, and nullish values (and throw `TypeError` on
    objects/arrays—use `jsonStringify(obj)` for JSON).
  - `+` adds numbers or concatenates strings with primitives (`"Order #" + 42`).
- **Object & Array spread, computed keys & destructuring:**
  - Object spread & computed keys: `nextState = { ...state, [key]: val, count: state.count + 1 }`
  - Array spread: `nextItems = [...state.items, newItem]`
  - Destructuring in assignments & params: `[k, v] = pair`, `{ id, name: label } = user`,
    `map(([k, v]) => [k, v * 2], Object.entries(obj))`, `map(({ id, name }) => ..., users)`
- **UI tag expressions (desugars statically to `{ tag, attrs, on, children }`):**
  - Supports HTML tags (`<form onSubmit={add}>`, `<input name="company" required />`), built-in UI primitives (`<Card title="CRM">`, `<Table rows={items} />`, `<Stat label="MRR" value="$12k" />`, `<Badge variant="success">Won</Badge>`), fragments (`<>...</>`), `{/* comments */}`, `{...spread}`, and non-recursive user-defined Capitalized components.
  - Functions support both block bodies (`f = (x) => { return x }`) and expression bodies (`f = (x) => (<Card>{x}</Card>)`).
- **Operators (low → high precedence):** `cond ? a : b`, `??`, `||`, `&&`,
  `== != < > <= >=`, `+ -`, `* / %`, `-x !x typeof x`, `obj.field` / `obj?.field` /
  `arr[i]` / `arr?.[i]`.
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
- **Iteration (`map`, `filter`, `reduce`, `some`, `every`, `find`, `flatMap`, `sortBy`):**
  - `map(fn, array)` — parallel transform (`(el) => ...` or `(el, idx) => ...`);
    also valid as a void statement (`map((x) => sendHook(x), items)`)
  - `filter(fn, array)` — parallel predicate (`(el) => ...` or `(el, idx) => ...`)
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
  `jsonParse(res.body)` so timeouts and 5xx pages return structured
  diagnostics. Hosts may also configure `ExecutionContext.hostHeaders` to inject
  per-host auth headers strictly on exact declared `host` matches (skipped on
  `subdomain` and merged after caller headers). **Multi-host scripts with
  different secrets:** an `if (resA.status != 200) { return ... }` branch
  control-flow-taints all later statements in `dataFlow` with `resA`'s secret,
  blocking subsequent `httpRequest` calls to a different host under full
  non-interference policies. Either issue independent `httpRequest` calls to all
  hosts *before* branching on status codes and join the parsed results in
  memory, guard with `assert({ condition: resA.status == 200, message: "..." })`,
  or inspect `Signature.explicitDataFlow` when checking direct value flow.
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
- `len` / `length` **(unary `value`)**: `len(arrOrStr)` or `length(arrOrStr)` → `number` (or `x.length`).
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
  `stringRegex(str, "id=(\\d+)", "i")` → `{ match: boolean, groups: string[] }`.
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
- `base64Encode` **(unary `text`)**: `base64Encode(str)` →
  `{ encoded: string }` (standard base64).
- `base64Decode` **(unary `encoded`)**: `base64Decode(b64)` →
  `{ ok: boolean, text: string, error: string }` (standard or URL-safe
  alphabet; non-throwing, fails on invalid UTF-8).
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
- `range` **(pos `start, end?`)**: `range(n)` → `[0..n-1]`,
  `range(start, end)` → `[start..end-1]` (bounded).
- `arrayJoin` / `join` **(unary `array`, pos `array, delimiter?`)**:
  `join(arr, ", ")` or `arr.join(", ")` → `string`.

### Crypto & Source Ops

- `sha256` **(unary `data`)**: `sha256(str)` or
  `sha256({ data: str, encoding: "hex" })` → `{ hash: string }` (`"base64url"`
  default or `"hex"`).
- `hmacSha256`: `hmacSha256({ key, data, encoding?, keyEncoding? })` →
  `{ signature: string }`. `encoding` is `"hex"` (default), `"base64"`, or
  `"base64url"`. `keyEncoding` is `"utf8"` (default) or `"base64"` (for
  secrets encoded as base64, e.g. Svix).
- `timingSafeEqual`: `timingSafeEqual({ a, b })` → `{ equal: boolean }`
  (constant-time comparison; hashes both inputs before comparing).
- **Hybrid Post-Quantum (recommended):**
  - `generateHybridKemKeyPair()` → `{ publicKey: string, privateKey: string }` (`X25519 + ML-KEM-768`, marks `env:randomBytes`).
  - `hybridKemPublicFromPrivate` **(unary `privateKey`)** → `{ publicKey: string }`.
  - `hybridKemEncapsulate` **(unary `publicKey`)**: `hybridKemEncapsulate({ publicKey, salt?, info? })` → `{ ciphertext: string, sharedKey: string }` (HKDF-SHA-256 256-bit AES-GCM key; marks `env:randomBytes`).
  - `hybridKemDecapsulate({ ciphertext, privateKey, salt?, info? })` → `{ sharedKey: string }` (HKDF-SHA-256 256-bit AES-GCM key).
  - `generateHybridSignKeyPair()` → `{ publicKey: string, privateKey: string }` (`Ed25519 + ML-DSA-65`, marks `env:randomBytes`).
  - `hybridSignPublicFromPrivate` **(unary `privateKey`)** → `{ publicKey: string }`.
  - `hybridSign({ data, privateKey })` → `{ signature: string }`.
  - `hybridVerify({ data, signature, publicKey })` → `{ valid: boolean }` (non-throwing; requires both Ed25519 and ML-DSA-65 verification to succeed).
- **Symmetric AES-GCM:**
  - `aesGenerateKey()` → `{ key: string }`.
  - `aesEncrypt({ plaintext, key })` → `{ ciphertext: string, iv: string }`.
  - `aesDecrypt({ ciphertext, iv, key })` → `{ plaintext: string }`.
  - `tryAesDecrypt({ ciphertext, iv, key })` → `{ ok: boolean, plaintext: string, error: string }` (non-throwing AES-GCM decrypt).
- **Classical (backward compatibility):**
  - `generateEd25519KeyPair()` → `{ publicKey: string, privateKey: string }`.
  - `ed25519PublicFromPrivate` **(unary `privateKey`)** → `{ publicKey: string }`.
  - `ed25519Sign({ data, privateKey })` → `{ signature: string }`.
  - `generateX25519KeyPair()` → `{ publicKey: string, privateKey: string }`.
  - `x25519PublicFromPrivate` **(unary `privateKey`)** → `{ publicKey: string }`.
  - `x25519DeriveKey({ myPrivateKey, theirPublicKey, salt, info })` → `{ derivedKey: string }`.
- **Sources:**
  - `timestamp()` → `{ timestamp: number }` (ms; marks `env:timestamp`).
  - `randomBytes` **(unary `length`)**: `randomBytes(32)` or
    `randomBytes({ length: 32, encoding: "hex" })` → `{ bytes: string }`
    (`"base64url"` default or `"hex"`; marks `env:randomBytes`).
- **Dates (UTC, pure):**
  - `dateIso` **(unary `ms`)**: `dateIso(ms)` →
    `{ ok: boolean, iso: string, error: string }` (ISO 8601 string).

## 5. Testing (`override`), Imports, Signatures & Hosting

- **Mocking ops or functions with `override` & cached test runs:**
  `override(targetFn, { httpRequest: mockHttp })` returns a rewritten DAG where
  `httpRequest` (even inside transitive callees) is replaced by `mockHttp`. Run
  zero-arg test functions with `safescript test [file.ss]` (`--no-cache`,
  `--cache-file <path>`). Passing deterministic tests (zero hosts, zero
  `envReads`, zero effects) are cached per-test in
  `.safescript/test-cache.json` by normalized transitive closure hash.
- **Local multi-file imports (`bundleProgram`):**
  `import { helper, defaultLimit } from "./shared.ss"` bundles local `.ss`
  modules with collision-safe module isolation and imported top-level bindings.
- **Content-addressed imports (CLI / library):**
  `import helper from "https://example.com/mod.ss" perms { hosts: ["api.example.com"] } hash "sha256:..."`
  (Note: host environments that expose skill functions directly as tools disable
  `import` inside inline `run_safescript` calls.)
- **Static signatures & policy verification:**
  `computeSignature` returns `hosts`, `envReads`, `effects` (all `emits` labels,
  including void calls like `db:write` or `secret:KEY`), `dataFlow` (full
  non-interference including 1-bit `if`-branch control-flow taint), and
  `explicitDataFlow` (direct value flow only).
- **Host runtime helpers & CLI check:**
  `hostOp`, `secretOp`, `createGuardOps`, `createRuntime`, and
  `createHttpHandler` (with declarative `bodySchema` validation, `text`
  responses, `cors`, `defaultHeaders`, and startup static policy checks) let
  TypeScript/Deno/browser hosts embed `.ss` modules cleanly. Use
  `safescript check [--syntax-only] <file.ss>...` to type-check and verify
  modules from the CLI (with file-attributed errors across bundled imports).

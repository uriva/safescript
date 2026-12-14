import {
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { tokenize } from "../src/lang/lexer.ts";
import { parse } from "../src/lang/parser.ts";
import { interpret } from "../src/lang/interpreter.ts";
import { toTypescript } from "../src/lang/toTypescript.ts";
import { toPython } from "../src/lang/toPython.ts";
import { builtinUnaryFields } from "../src/lang/registry.ts";
import type { Program } from "../src/lang/ast.ts";

const parseSource = (source: string): Program =>
  parse(tokenize(source), builtinUnaryFields);

// ============================
// toTypescript tests
// ============================

Deno.test("toTypescript - simple identity function", () => {
  const prog = parseSource(`f = (x: string) => { return x }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "const f = async");
  assertStringIncludes(code, "_ctx: ExecutionContext");
  assertStringIncludes(code, "return x;");
});

Deno.test("toTypescript - arithmetic expression", () => {
  const prog = parseSource(`add = (a: number, b: number) => { return a + b }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "return (a + b);");
});

Deno.test("toTypescript - string literal", () => {
  const prog = parseSource(`f = () => { return "hello" }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, 'return "hello";');
});

Deno.test("toTypescript - number literal", () => {
  const prog = parseSource(`f = (x: number) => { return 42 }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "return 42;");
});

Deno.test("toTypescript - boolean literal", () => {
  const prog = parseSource(`f = () => { return true }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "return true;");
});

Deno.test("toTypescript - assignment statement", () => {
  const prog = parseSource(`f = (x: number) => { y = x + 1 return y }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "const y = (x + 1);");
  assertStringIncludes(code, "return y;");
});

Deno.test("toTypescript - op call (pure)", () => {
  const prog = parseSource(
    `f = (data: string) => { h = sha256({ data }) return h }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, 'await _ops["sha256"]');
  assertStringIncludes(code, '"data": data');
});

Deno.test("toTypescript - httpRequest op call passes ctx", () => {
  const prog = parseSource(
    `f = () => { r = httpRequest({ host: "example.com", method: "GET", path: "/" }) return r }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, 'await _ops["httpRequest"]');
  assertStringIncludes(code, ", _ctx)");
});

Deno.test("toTypescript - httpRequest passes ctx", () => {
  const prog = parseSource(
    `f = () => { r = httpRequest({ host: "example.com", method: "GET", path: "/" }) return r }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, 'await _ops["httpRequest"]');
  assertStringIncludes(code, ", _ctx)");
});

Deno.test("toTypescript - dot access", () => {
  const prog = parseSource(`f = (x: { a: string }) => { return x.a }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, '_getField(x, "a")');
});

Deno.test("toTypescript - array literal", () => {
  const prog = parseSource(`f = () => { return ["a", "b"] }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, '["a", "b"]');
});

Deno.test("toTypescript - object literal", () => {
  const prog = parseSource(`f = (x: number) => { return { a: x, b: 2 } }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, '"a": x');
  assertStringIncludes(code, '"b": 2');
});

Deno.test("toTypescript - ternary expression", () => {
  const prog = parseSource(`f = (x: boolean) => { return x ? 1 : 0 }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "? 1 : 0");
});

Deno.test("toTypescript - if/else statement", () => {
  const prog = parseSource(
    `f = (x: boolean) => { if x { y = 1 } else { y = 2 } return y }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, "if (x)");
  assertStringIncludes(code, "} else {");
});

Deno.test("toTypescript - if without else", () => {
  const prog = parseSource(
    `f = (x: boolean) => { y = 0 if x { y = 1 } return y }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, "if (x)");
});

Deno.test("toTypescript - comparison operators", () => {
  const prog = parseSource(`f = (a: number, b: number) => { return a == b }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "===");
});

Deno.test("toTypescript - not-equal operator", () => {
  const prog = parseSource(`f = (a: number, b: number) => { return a != b }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "!==");
});

Deno.test("toTypescript - unary negation", () => {
  const prog = parseSource(`f = (x: number) => { return -x }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "(-x)");
});

Deno.test("toTypescript - multiple functions", () => {
  const prog = parseSource(`
    add = (a: number, b: number) => { return a + b }
    sub = (a: number, b: number) => { return a - b }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "const add = async");
  assertStringIncludes(code, "const sub = async");
});

Deno.test("toTypescript - filter by function name", () => {
  const prog = parseSource(`
    add = (a: number, b: number) => { return a + b }
    sub = (a: number, b: number) => { return a - b }
  `);
  const code = toTypescript(prog, "add");
  assertStringIncludes(code, "const add = async");
  assertEquals(code.includes("const sub"), false);
});

Deno.test("toTypescript - function not found throws", () => {
  const prog = parseSource(`f = (x: number) => { return x }`);
  let threw = false;
  try {
    toTypescript(prog, "nonexistent");
  } catch (e) {
    threw = true;
    assertStringIncludes((e as Error).message, "nonexistent");
  }
  assertEquals(threw, true);
});

Deno.test("toTypescript - includes preamble with ExecutionContext", () => {
  const prog = parseSource(`f = () => { return 1 }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "type ExecutionContext");
  assertStringIncludes(code, "_ops");
  assertStringIncludes(code, "_b64url");
});

Deno.test("toTypescript - void call (httpRequest)", () => {
  const prog = parseSource(
    `f = () => { httpRequest({ host: "example.com", method: "GET", path: "/" }) return true }`,
  );
  const code = toTypescript(prog);
  // The void call should appear as a standalone statement
  assertStringIncludes(code, 'await _ops["httpRequest"]');
  assertStringIncludes(code, "return true;");
});

Deno.test("toTypescript - stringConcat op", () => {
  const prog = parseSource(
    `f = (a: string, b: string) => { r = stringConcat({ parts: [a, b] }) return r }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, 'await _ops["stringConcat"]');
});

// ============================
// toPython tests
// ============================

Deno.test("toPython - simple identity function", () => {
  const prog = parseSource(`f = (x: string) => { return x }`);
  const code = toPython(prog);
  assertStringIncludes(code, "async def f(");
  assertStringIncludes(code, "_ctx: ExecutionContext");
  assertStringIncludes(code, "return x");
});

Deno.test("toPython - arithmetic expression", () => {
  const prog = parseSource(`add = (a: number, b: number) => { return a + b }`);
  const code = toPython(prog);
  assertStringIncludes(code, "return (a + b)");
});

Deno.test("toPython - string literal", () => {
  const prog = parseSource(`f = () => { return "hello" }`);
  const code = toPython(prog);
  assertStringIncludes(code, 'return "hello"');
});

Deno.test("toPython - boolean uses Python True/False", () => {
  const prog = parseSource(`f = () => { return true }`);
  const code = toPython(prog);
  assertStringIncludes(code, "return True");
});

Deno.test("toPython - boolean false", () => {
  const prog = parseSource(`f = () => { return false }`);
  const code = toPython(prog);
  assertStringIncludes(code, "return False");
});

Deno.test("toPython - assignment statement", () => {
  const prog = parseSource(`f = (x: number) => { y = x + 1 return y }`);
  const code = toPython(prog);
  assertStringIncludes(code, "y = (x + 1)");
  assertStringIncludes(code, "return y");
});

Deno.test("toPython - op call (pure)", () => {
  const prog = parseSource(
    `f = (data: string) => { h = sha256({ data }) return h }`,
  );
  const code = toPython(prog);
  assertStringIncludes(code, 'await _OPS["sha256"]');
  assertStringIncludes(code, '"data": data');
});

Deno.test("toPython - httpRequest op call passes ctx", () => {
  const prog = parseSource(
    `f = () => { r = httpRequest({ host: "example.com", method: "GET", path: "/" }) return r }`,
  );
  const code = toPython(prog);
  assertStringIncludes(code, 'await _OPS["httpRequest"]');
  assertStringIncludes(code, ", _ctx)");
});

Deno.test("toPython - httpRequest passes ctx", () => {
  const prog = parseSource(
    `f = () => { r = httpRequest({ host: "example.com", method: "GET", path: "/" }) return r }`,
  );
  const code = toPython(prog);
  assertStringIncludes(code, 'await _OPS["httpRequest"]');
  assertStringIncludes(code, ", _ctx)");
});

Deno.test("toPython - dot access uses bracket notation", () => {
  const prog = parseSource(`f = (x: { a: string }) => { return x.a }`);
  const code = toPython(prog);
  assertStringIncludes(code, '_get_field(x, "a")');
});

Deno.test("toPython - array literal", () => {
  const prog = parseSource(`f = () => { return ["a", "b"] }`);
  const code = toPython(prog);
  assertStringIncludes(code, '["a", "b"]');
});

Deno.test("toPython - object emits as dict", () => {
  const prog = parseSource(`f = (x: number) => { return { a: x, b: 2 } }`);
  const code = toPython(prog);
  assertStringIncludes(code, '"a": x');
  assertStringIncludes(code, '"b": 2');
});

Deno.test("toPython - ternary uses Python if/else expression", () => {
  const prog = parseSource(`f = (x: boolean) => { return x ? 1 : 0 }`);
  const code = toPython(prog);
  // Python ternary: (then if condition else else)
  assertStringIncludes(code, "1 if x else 0");
});

Deno.test("toPython - if/else statement", () => {
  const prog = parseSource(
    `f = (x: boolean) => { if x { y = 1 } else { y = 2 } return y }`,
  );
  const code = toPython(prog);
  assertStringIncludes(code, "if x:");
  assertStringIncludes(code, "else:");
});

Deno.test("toPython - if without else", () => {
  const prog = parseSource(
    `f = (x: boolean) => { y = 0 if x { y = 1 } return y }`,
  );
  const code = toPython(prog);
  assertStringIncludes(code, "if x:");
});

Deno.test("toPython - comparison operators", () => {
  const prog = parseSource(`f = (a: number, b: number) => { return a == b }`);
  const code = toPython(prog);
  assertStringIncludes(code, "==");
});

Deno.test("toPython - unary negation", () => {
  const prog = parseSource(`f = (x: number) => { return -x }`);
  const code = toPython(prog);
  assertStringIncludes(code, "(-x)");
});

Deno.test("toPython - multiple functions", () => {
  const prog = parseSource(`
    add = (a: number, b: number) => { return a + b }
    sub = (a: number, b: number) => { return a - b }
  `);
  const code = toPython(prog);
  assertStringIncludes(code, "async def add(");
  assertStringIncludes(code, "async def sub(");
});

Deno.test("toPython - filter by function name", () => {
  const prog = parseSource(`
    add = (a: number, b: number) => { return a + b }
    sub = (a: number, b: number) => { return a - b }
  `);
  const code = toPython(prog, "add");
  assertStringIncludes(code, "async def add(");
  assertEquals(code.includes("async def sub"), false);
});

Deno.test("toPython - function not found throws", () => {
  const prog = parseSource(`f = (x: number) => { return x }`);
  let threw = false;
  try {
    toPython(prog, "nonexistent");
  } catch (e) {
    threw = true;
    assertStringIncludes((e as Error).message, "nonexistent");
  }
  assertEquals(threw, true);
});

Deno.test("toPython - includes preamble", () => {
  const prog = parseSource(`f = () => { return 1 }`);
  const code = toPython(prog);
  assertStringIncludes(code, "import json");
  assertStringIncludes(code, "ExecutionContext");
  assertStringIncludes(code, "_OPS");
  assertStringIncludes(code, "_b64url_encode");
});

Deno.test("toPython - keyword-only params with *", () => {
  const prog = parseSource(`f = (x: number, y: number) => { return x + y }`);
  const code = toPython(prog);
  assertStringIncludes(code, "*, x, y");
});

Deno.test("toPython - no params still has ctx", () => {
  const prog = parseSource(`f = () => { return 1 }`);
  const code = toPython(prog);
  assertStringIncludes(code, "_ctx: ExecutionContext");
});

Deno.test("toPython - void call (httpRequest)", () => {
  const prog = parseSource(
    `f = () => { httpRequest({ host: "example.com", method: "GET", path: "/" }) return true }`,
  );
  const code = toPython(prog);
  assertStringIncludes(code, 'await _OPS["httpRequest"]');
  assertStringIncludes(code, "return True");
});

Deno.test("toPython - uses 4-space indentation", () => {
  const prog = parseSource(`f = (x: number) => { y = x return y }`);
  const code = toPython(prog);
  // Body should be indented 4 spaces
  const lines = code.split("\n");
  const bodyLines = lines.filter((l) =>
    l.includes("y = x") || l.includes("return y")
  );
  for (const line of bodyLines) {
    assertEquals(
      line.startsWith("    "),
      true,
      `Expected 4-space indent: "${line}"`,
    );
  }
});

// ============================
// Cross-transpiler consistency
// ============================

Deno.test("both transpilers handle all pure ops without error", () => {
  const ops = [
    `f = (t: string) => { r = jsonParse({ text: t }) return r }`,
    `f = (v: string) => { r = jsonStringify({ value: v }) return r }`,
    `f = (a: string, b: string) => { r = stringConcat({ parts: [a, b] }) return r }`,
    `f = (t: string) => { r = urlEncode({ text: t }) return r }`,
    `f = (t: string) => { r = base64urlEncode({ text: t }) return r }`,
    `f = (e: string) => { r = base64urlDecode({ encoded: e }) return r }`,
    `f = (d: string) => { r = sha256({ data: d }) return r }`,
    `f = () => { r = timestamp() return r }`,
    `f = () => { r = randomBytes({ length: 16 }) return r }`,
    `f = () => { r = generateEd25519KeyPair() return r }`,
    `f = () => { r = generateX25519KeyPair() return r }`,
    `f = () => { r = aesGenerateKey() return r }`,
  ];
  for (const source of ops) {
    const prog = parseSource(source);
    // Should not throw
    const ts = toTypescript(prog);
    const py = toPython(prog);
    assertEquals(ts.length > 0, true);
    assertEquals(py.length > 0, true);
  }
});

Deno.test("both transpilers handle complex nested expressions", () => {
  const source = `
    f = (x: { a: number, b: number }) => {
      sum = x.a + x.b
      doubled = sum * 2
      result = doubled > 10 ? "big" : "small"
      return result
    }
  `;
  const prog = parseSource(source);
  const ts = toTypescript(prog);
  const py = toPython(prog);
  assertStringIncludes(ts, '_getField(x, "a")');
  assertStringIncludes(ts, '_getField(x, "b")');
  assertStringIncludes(py, '_get_field(x, "a")');
  assertStringIncludes(py, '_get_field(x, "b")');
});

// ============================
// map/filter/reduce transpiler tests
// ============================

Deno.test("toTypescript - map emits _mapAsync with function call", () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "_mapAsync");
  assertStringIncludes(code, "double(");
  assertStringIncludes(code, "async (x)");
});

Deno.test("toTypescript - filter emits _filterAsync with function call", () => {
  const prog = parseSource(`
    isPositive = (x: number) => { return x > 0 }
    main = (nums: number[]) => { return filter(isPositive, nums) }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "_filterAsync");
  assertStringIncludes(code, "isPositive(");
  assertStringIncludes(code, "async (x)");
});

Deno.test("toTypescript - reduce emits _reduceAsync with two params", () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 0, nums) }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "_reduceAsync");
  assertStringIncludes(code, "add(");
  assertStringIncludes(code, "async (acc, x)");
  assertStringIncludes(code, ", 0)");
});

Deno.test("toTypescript - map preamble includes _mapAsync helper", () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "const _mapAsync");
  assertStringIncludes(code, "Promise.all");
});

Deno.test("toTypescript - filter preamble includes _filterAsync helper", () => {
  const prog = parseSource(`
    keep = (x: number) => { return x > 0 }
    main = (nums: number[]) => { return filter(keep, nums) }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "const _filterAsync");
});

Deno.test("toTypescript - reduce preamble includes _reduceAsync helper", () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 0, nums) }
  `);
  const code = toTypescript(prog);
  assertStringIncludes(code, "const _reduceAsync");
});

Deno.test("toPython - map emits _map_async with lambda", () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const code = toPython(prog);
  assertStringIncludes(code, "_map_async");
  assertStringIncludes(code, "lambda x:");
  assertStringIncludes(code, "double(x=x, _ctx=_ctx)");
});

Deno.test("toPython - filter emits _filter_async with lambda", () => {
  const prog = parseSource(`
    isPositive = (x: number) => { return x > 0 }
    main = (nums: number[]) => { return filter(isPositive, nums) }
  `);
  const code = toPython(prog);
  assertStringIncludes(code, "_filter_async");
  assertStringIncludes(code, "lambda x:");
  assertStringIncludes(code, "isPositive(x=x, _ctx=_ctx)");
});

Deno.test("toPython - reduce emits _reduce_async with two-param lambda", () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 0, nums) }
  `);
  const code = toPython(prog);
  assertStringIncludes(code, "_reduce_async");
  assertStringIncludes(code, "lambda acc, x:");
  assertStringIncludes(code, "add(acc=acc, x=x, _ctx=_ctx)");
  assertStringIncludes(code, ", 0)");
});

Deno.test("toPython - map preamble includes _map_async helper", () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const code = toPython(prog);
  assertStringIncludes(code, "async def _map_async");
  assertStringIncludes(code, "asyncio.gather");
});

Deno.test("toPython - reduce preamble includes _reduce_async helper", () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 0, nums) }
  `);
  const code = toPython(prog);
  assertStringIncludes(code, "async def _reduce_async");
});

Deno.test("both transpilers - map/filter/reduce all produce valid output", () => {
  const source = `
    double = (x: number) => { return x * 2 }
    isPositive = (x: number) => { return x > 0 }
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => {
      mapped = map(double, nums)
      filtered = filter(isPositive, mapped)
      total = reduce(add, 0, filtered)
      return total
    }
  `;
  const prog = parseSource(source);
  const ts = toTypescript(prog);
  const py = toPython(prog);
  assertStringIncludes(ts, "_mapAsync");
  assertStringIncludes(ts, "_filterAsync");
  assertStringIncludes(ts, "_reduceAsync");
  assertStringIncludes(py, "_map_async");
  assertStringIncludes(py, "_filter_async");
  assertStringIncludes(py, "_reduce_async");
});

// ============================
// user_call tests
// ============================

Deno.test("toTypescript - user_call emits await with named args", () => {
  const prog = parseSource(`
    add = (a: number, b: number): number => { return a + b }
    main = (): number => { return add(3, 4) }
  `);
  const code = toTypescript(prog, "main");
  assertStringIncludes(code, `await add({ "a": 3, "b": 4 }, _ctx)`);
});

Deno.test("toTypescript - user_call includes transitive dependencies", () => {
  const prog = parseSource(`
    double = (x: number): number => { return x * 2 }
    quad = (x: number): number => { return double(double(x)) }
    main = (): number => { return quad(5) }
  `);
  const code = toTypescript(prog, "main");
  assertStringIncludes(code, "const double = async");
  assertStringIncludes(code, "const quad = async");
  assertStringIncludes(code, "const main = async");
});

Deno.test("toPython - user_call emits await with kwargs", () => {
  const prog = parseSource(`
    add = (a: number, b: number): number => { return a + b }
    main = (): number => { return add(3, 4) }
  `);
  const code = toPython(prog, "main");
  assertStringIncludes(code, "await add(a=3, b=4, _ctx=_ctx)");
});

Deno.test("toPython - zero-arg user function has no stray comma", () => {
  const prog = parseSource(`
    fortyTwo = (): number => { return 42 }
    main = (): number => { return fortyTwo() }
  `);
  const code = toPython(prog, "main");
  assertStringIncludes(code, "async def main(_ctx: ExecutionContext):");
  assertStringIncludes(code, "async def fortyTwo(_ctx: ExecutionContext):");
});

// ============================
// Regression tests — bugs found via SafeApp SDLC loop
// ============================

// Execute transpiled TypeScript by importing it as a data URL (Deno strips
// types). Returns the result of calling the named function. This catches
// runtime correctness that string-matching alone would miss.
const runTranspiled = async (
  source: string,
  fnName: string,
  // deno-lint-ignore no-explicit-any
  args: Record<string, any>,
): Promise<unknown> => {
  const prog = parseSource(source);
  const ts = toTypescript(prog);
  const mod = await import(
    "data:application/typescript," +
      encodeURIComponent(`${ts}\nexport { ${fnName} };`)
  );
  return await mod[fnName](args, { fetch: globalThis.fetch });
};

// Bug 1: `await op()[field]` was emitted without parens, parsing as
// `await (op()[field])` — reading a property off the pending Promise (undefined)
// instead of the resolved value. Member access on an await-producing base must
// be parenthesized.
Deno.test("toTypescript - member access on op-call result is parenthesized", () => {
  const prog = parseSource(
    `f = (arr: number[], x: number) => { return arrayAppend({ array: arr, element: x }).array }`,
  );
  const code = toTypescript(prog);
  assertStringIncludes(code, '_getField(await _ops["arrayAppend"]');
  assertStringIncludes(code, '), "array")');
});

Deno.test("toTypescript exec - arrayAppend(...).array resolves value not Promise prop", async () => {
  const out = await runTranspiled(
    `f = (arr: number[], x: number): { items: number[] } => { return { items: arrayAppend({ array: arr, element: x }).array } }`,
    "f",
    { arr: [1, 2], x: 3 },
  );
  assertEquals(out, { items: [1, 2, 3] });
});

Deno.test("toTypescript exec - member access on user-call result", async () => {
  const out = await runTranspiled(
    `
    wrap = (x: number): { value: number } => { return { value: x } }
    f = (x: number): number => { return wrap(x).value }
    `,
    "f",
    { x: 7 },
  );
  assertEquals(out, 7);
});

Deno.test("toTypescript exec - member access on ternary result", async () => {
  const out = await runTranspiled(
    `f = (b: boolean): number => { return (b ? { n: 1 } : { n: 2 }).n }`,
    "f",
    { b: false },
  );
  assertEquals(out, 2);
});

// Bug 2: arrayAppend and assert existed in the interpreter registry but were
// missing from the transpiler's runtime preamble, so transpiled programs using
// them threw "_ops.arrayAppend is not a function" at runtime.
Deno.test("toTypescript - preamble defines arrayAppend and assert", () => {
  const prog = parseSource(`f = (x: number) => { return x }`);
  const code = toTypescript(prog);
  assertStringIncludes(code, "arrayAppend:");
  assertStringIncludes(code, "assert:");
});

Deno.test("toTypescript exec - assert passes on true condition", async () => {
  const out = await runTranspiled(
    `f = (): { ok: boolean } => { return assert({ condition: true }) }`,
    "f",
    {},
  );
  assertEquals(out, { ok: true });
});

Deno.test("toTypescript exec - assert throws on false condition", async () => {
  let threw = false;
  try {
    await runTranspiled(
      `f = (): { ok: boolean } => { return assert({ condition: false, message: "boom" }) }`,
      "f",
      {},
    );
  } catch (e) {
    threw = true;
    assertStringIncludes(String(e), "boom");
  }
  assertEquals(threw, true);
});

Deno.test("toTypescript exec - returns inside if/else blocks (no ReferenceError: __ret)", async () => {
  const source = `
    update = (state: { title: string, user: string }, action: string, payload: string) => {
      if (action == "login") {
        email = payload
        if (email == "uri.valevski@gmail.com") {
          return { title: state.title, user: email }
        } else {
          return { title: state.title, user: "guest" }
        }
      } else {
        return state
      }
    }
  `;
  const prog = parseSource(source);
  const code = toTypescript(prog);
  // Must NOT emit block-scoped "const __ret = ..."
  assertEquals(code.includes("const __ret ="), false);

  const res1 = await runTranspiled(source, "update", {
    state: { title: "CRM", user: "nobody" },
    action: "login",
    payload: "uri.valevski@gmail.com",
  });
  assertEquals(res1, { title: "CRM", user: "uri.valevski@gmail.com" });

  const res2 = await runTranspiled(source, "update", {
    state: { title: "CRM", user: "nobody" },
    action: "login",
    payload: "random@example.com",
  });
  assertEquals(res2, { title: "CRM", user: "guest" });

  const res3 = await runTranspiled(source, "update", {
    state: { title: "CRM", user: "nobody" },
    action: "other",
    payload: "",
  });
  assertEquals(res3, { title: "CRM", user: "nobody" });
});

Deno.test("toTypescript exec - sequential early returns inside if/else blocks", async () => {
  const source = `
    categorize = (score: number): string => {
      if (score >= 90) {
        return "A"
      }
      if (score >= 80) {
        return "B"
      }
      if (score >= 70) {
        return "C"
      }
      return "F"
    }
  `;
  assertEquals(await runTranspiled(source, "categorize", { score: 95 }), "A");
  assertEquals(await runTranspiled(source, "categorize", { score: 85 }), "B");
  assertEquals(await runTranspiled(source, "categorize", { score: 75 }), "C");
  assertEquals(await runTranspiled(source, "categorize", { score: 40 }), "F");
});

Deno.test("toTypescript exec - variables assigned in branches visible after block", async () => {
  const source = `
    f = (x: number): string => {
      if (x > 0) {
        y = "positive"
      } else {
        y = "non-positive"
      }
      return y
    }
  `;
  assertEquals(await runTranspiled(source, "f", { x: 10 }), "positive");
  assertEquals(await runTranspiled(source, "f", { x: -5 }), "non-positive");
});

Deno.test("toTypescript exec - stringConcat rejects non-string parts with clear TypeError", async () => {
  const source = `
    f = (part1: string, part2) => {
      return stringConcat({ parts: [part1, part2] })
    }
  `;
  let threw = false;
  try {
    await runTranspiled(source, "f", { part1: "hello", part2: { tag: "div" } });
  } catch (e) {
    threw = true;
    assertStringIncludes(
      String(e),
      "stringConcat expects string parts, got object at index 1",
    );
  }
  assertEquals(threw, true);
});

Deno.test("toTypescript exec - arrow function in map executes correctly", async () => {
  const source = `
    main = (leads: { id: string, name: string }[]) => {
      return map((lead) => {
        return {
          id: lead.id,
          name: lead.name
        }
      }, leads)
    }
  `;
  const input = [
    { id: "1", name: "Alice" },
    { id: "2", name: "Bob" },
  ];
  assertEquals(await runTranspiled(source, "main", { leads: input }), input);
});

Deno.test("toTypescript exec - concise arrow function in filter and reduce", async () => {
  const source = `
    main = (nums: number[]) => {
      pos = filter(x => x > 0, nums)
      sum = reduce((acc, x) => acc + x, 0, pos)
      return sum
    }
  `;
  assertEquals(
    await runTranspiled(source, "main", { nums: [-2, 1, 3, -1, 4] }),
    8,
  );
});

Deno.test("toTypescript exec - stripTypes, treeShakeOps, template literals, spread, and outer variable capture", async () => {
  const source = `
    type Item = { id: number, label: string, done: boolean }
    main = (items: Item[], targetId: number, prefix: string) => {
      extra = [...items, { id: 99, label: "extra", done: false }]
      updated = map((it) => it.id == targetId ? { ...it, done: !it.done } : it, extra)
      formatted = map((it) => \`\${prefix}:\${it.id}:\${it.done}\`, updated)
      return formatted.join(",")
    }
  `;
  const prog = parseSource(source);
  const jsCode = toTypescript(prog, { stripTypes: true, treeShakeOps: true });
  assertEquals(jsCode.includes("Record<string, any>"), false);
  assertEquals(jsCode.includes("type ExecutionContext"), false);
  assertEquals(jsCode.includes("generateEd25519KeyPair"), false);

  const modUrl = "data:text/javascript," +
    encodeURIComponent(jsCode + "\nexport { main };");
  const mod = await import(modUrl);
  const out = await mod.main(
    {
      items: [{ id: 1, label: "first", done: false }],
      targetId: 1,
      prefix: "item",
    },
    { fetch: globalThis.fetch },
  );
  assertEquals(out, "item:1:true,item:99:false");
});

Deno.test("toTypescript & interpret - toString(x), .split()/split(), x != null on undefined, and string >= comparisons", async () => {
  const source = `
    main = (num: number, text: string, maybeMissing: unknown, dateA: string, dateB: string) => {
      asStr = toString(num)
      chars = text.split("")
      joined = text.split(",").join("-")
      posSplit = split(text, ",")
      compatParts = text.split(",").parts
      present = maybeMissing != null
      isNullish = maybeMissing == null
      dateGte = dateA >= dateB
      dateLt = dateA < dateB
      digitCheck = "5" >= "0" && "5" <= "9"
      return { asStr, chars, joined, posSplit, compatParts, present, isNullish, dateGte, dateLt, digitCheck }
    }
  `;
  const args = {
    num: 42,
    text: "a,b,c",
    maybeMissing: undefined,
    dateA: "2026-11-24",
    dateB: "2026-11-01",
  };
  const expected = {
    asStr: "42",
    chars: ["a", ",", "b", ",", "c"],
    joined: "a-b-c",
    posSplit: ["a", "b", "c"],
    compatParts: ["a", "b", "c"],
    present: false,
    isNullish: true,
    dateGte: true,
    dateLt: false,
    digitCheck: true,
  };
  const prog = parseSource(source);
  assertEquals(
    await interpret(prog, "main", args, { fetch: globalThis.fetch }),
    expected,
  );
  assertEquals(await runTranspiled(source, "main", args), expected);
});

Deno.test("toTypescript exec - stringRegex allows (?:abc)+ and (?<word>abc)+ while still rejecting (?:a+)+", async () => {
  const source = `
    main = (s: string, pat: string) => stringRegex(s, pat)
  `;
  assertEquals(
    await runTranspiled(source, "main", { s: "abcabc", pat: "(?:abc)+" }),
    { match: true, groups: [] },
  );
  assertEquals(
    await runTranspiled(source, "main", { s: "abcabc", pat: "(?<word>abc)+" }),
    { match: true, groups: ["abc"] },
  );
  const rejected = await runTranspiled(source, "main", {
    s: "aaaa!",
    pat: "(?:a+)+",
  }).then(
    () => false,
    (err: Error) => err.message.includes("nested quantifiers"),
  );
  assertEquals(rejected, true);
});

Deno.test("toTypescript & toPython - length(), $-keys, arr.includes(), arrayIncludes(), indexBy()", async () => {
  const source = `
    main = (data) => {
      q = { $users: {} }
      users = data.$users
      byId = indexBy(users, "id")
      ids = map((u) => u.id, users)
      return {
        n: length(users),
        hasU1: ids.includes("u1"),
        hasU2: arrayIncludes(ids, "u2"),
        hasU9: ids.includes("u9"),
        hasQKey: keys(q).includes("$users"),
        name: byId["u2"].name
      }
    }
  `;
  const input = {
    data: {
      $users: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
      ],
    },
  };
  const expected = {
    n: 2,
    hasU1: true,
    hasU2: true,
    hasU9: false,
    hasQKey: true,
    name: "Bob",
  };
  assertEquals(await runTranspiled(source, "main", input), expected);

  const prog = parseSource(source);
  const py = toPython(prog);
  assertStringIncludes(py, "_op_index_by");
  assertStringIncludes(py, "_op_array_includes");
  assertStringIncludes(py, '"length": _op_len');
});

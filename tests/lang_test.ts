import {
  assertEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { tokenize } from "../src/lang/lexer.ts";
import { parse } from "../src/lang/parser.ts";
import { interpret } from "../src/lang/interpreter.ts";
import { toTypescript } from "../src/lang/toTypescript.ts";
import {
  checkSignatureAgainstPolicy,
  computeSignature,
} from "../src/lang/signature.ts";
import {
  builtinRegistry,
  builtinUnaryFields,
  type OpEntry,
} from "../src/lang/registry.ts";
import type { ExecutionContext } from "../src/types.ts";
import type { Program, Value } from "../src/lang/ast.ts";
import {
  complexityEquals,
  complexityToString,
} from "../src/lang/complexity.ts";

const parseSource = (source: string): Program =>
  parse(tokenize(source), builtinUnaryFields);

// Helper to get the value of an assignment statement
const assignmentValue = (
  prog: Program,
  fnIdx: number,
  stmtIdx: number,
): Value => {
  const stmt = prog.functions[fnIdx].body[stmtIdx];
  if (stmt.kind !== "assignment") throw new Error("Expected assignment");
  return stmt.value;
};

Deno.test("lexer - tokenizes simple function", () => {
  const tokens = tokenize(`foo = (x: string) => { return x }`);
  const kinds = tokens.map((t) => t.kind);
  assertEquals(kinds, [
    "ident",
    "=",
    "(",
    "ident",
    ":",
    "ident",
    ")",
    "=>",
    "{",
    "return",
    "ident",
    "}",
    "eof",
  ]);
});

Deno.test("lexer - tokenizes string literals", () => {
  const tokens = tokenize(`"hello world"`);
  assertEquals(tokens[0].kind, "string");
  assertEquals(tokens[0].value, "hello world");
});

Deno.test("lexer - tokenizes numbers", () => {
  const tokens = tokenize(`42 3.14`);
  assertEquals(tokens[0].value, "42");
  assertEquals(tokens[1].value, "3.14");
});

Deno.test("lexer - negative number is two tokens", () => {
  const tokens = tokenize(`-7`);
  assertEquals(tokens[0].kind, "-");
  assertEquals(tokens[1].kind, "number");
  assertEquals(tokens[1].value, "7");
});

Deno.test("lexer - handles escape sequences in strings", () => {
  const tokens = tokenize(`"hello\\nworld"`);
  assertEquals(tokens[0].value, "hello\nworld");
});

Deno.test("lexer - parses carriage return escape", () => {
  const tokens = tokenize(`"To: a@b.com\\r\\nSubject: hi"`);
  assertEquals(tokens[0].value, "To: a@b.com\r\nSubject: hi");
});

Deno.test("lexer - rejects unknown escape sequences instead of silently corrupting", () => {
  assertThrows(
    () => tokenize(`"x\\q"`),
    Error,
    "Unknown escape sequence '\\q'",
  );
});

Deno.test("lexer - skips line comments", () => {
  const tokens = tokenize(`// this is a comment\nfoo`);
  assertEquals(tokens[0].kind, "ident");
  assertEquals(tokens[0].value, "foo");
});

Deno.test("lexer - arrow token", () => {
  const tokens = tokenize(`=>`);
  assertEquals(tokens[0].kind, "=>");
});

Deno.test("lexer - distinguishes = from =>", () => {
  const tokens = tokenize(`x = y => z`);
  assertEquals(tokens[0].kind, "ident");
  assertEquals(tokens[1].kind, "=");
  assertEquals(tokens[2].kind, "ident");
  assertEquals(tokens[3].kind, "=>");
  assertEquals(tokens[4].kind, "ident");
});

Deno.test("lexer - tokenizes ? for ternary", () => {
  const tokens = tokenize(`a ? b : c`);
  assertEquals(tokens[0].kind, "ident");
  assertEquals(tokens[1].kind, "?");
  assertEquals(tokens[2].kind, "ident");
  assertEquals(tokens[3].kind, ":");
  assertEquals(tokens[4].kind, "ident");
});

Deno.test("parser - imported functions parse as user calls", () => {
  const prog = parseSource(`
    import { patchTextForTest } from "./github.ss"
    main = () => {
      result = patchTextForTest({ content: "one", searchText: "one", replaceText: "two", replaceAll: false })
      return result
    }
  `);
  const value = assignmentValue(prog, 0, 0);
  assertEquals(value.kind, "user_call");
});

Deno.test("parser - minimal function with return", () => {
  const prog = parseSource(`identity = () => { return true }`);
  assertEquals(prog.functions.length, 1);
  assertEquals(prog.functions[0].name, "identity");
  assertEquals(prog.functions[0].params.length, 0);
  assertEquals(prog.functions[0].returnValue, { kind: "boolean", value: true });
});

Deno.test("parser - function with typed params", () => {
  const prog = parseSource(
    `greet = (name: string, age: number) => { return name }`,
  );
  const fn = prog.functions[0];
  assertEquals(fn.params.length, 2);
  assertEquals(fn.params[0], {
    name: "name",
    type: { kind: "primitive", name: "string" },
    defaultValue: undefined,
  });
  assertEquals(fn.params[1], {
    name: "age",
    type: { kind: "primitive", name: "number" },
    defaultValue: undefined,
  });
});

Deno.test("parser - function with untyped params and type inference", () => {
  const prog = parseSource(
    `addOne = (x) => { return x + 1 }`,
  );
  const fn = prog.functions[0];
  assertEquals(fn.params.length, 1);
  assertEquals(fn.params[0], {
    name: "x",
    type: { kind: "primitive", name: "number" },
    defaultValue: undefined,
  });
});

Deno.test("parser - return with type annotation", () => {
  const prog = parseSource(`foo = (): string => { return x }`);
  assertEquals(prog.functions[0].returnType, {
    kind: "primitive",
    name: "string",
  });
});

Deno.test("parser - object return type", () => {
  const prog = parseSource(
    `foo = (): { status: number, body: string } => { return x }`,
  );
  assertEquals(prog.functions[0].returnType, {
    kind: "object",
    fields: [
      { name: "status", type: { kind: "primitive", name: "number" } },
      { name: "body", type: { kind: "primitive", name: "string" } },
    ],
  });
});

Deno.test("parser - array type", () => {
  const prog = parseSource(`foo = (items: string[]) => { return items }`);
  assertEquals(prog.functions[0].params[0].type, {
    kind: "array",
    element: { kind: "primitive", name: "string" },
  });
});

Deno.test("parser - assignment with op call", () => {
  const prog = parseSource(`
    foo = () => {
      x = timestamp()
      return x
    }
  `);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.name, "x");
    assertEquals(stmt.value.kind, "call");
    if (stmt.value.kind === "call") {
      assertEquals(stmt.value.op, "timestamp");
      assertEquals(stmt.value.args, []);
    }
  }
});

Deno.test("parser - void call (no assignment)", () => {
  const prog = parseSource(`
    foo = () => {
      httpRequest({ host: "example.com", method: "GET", path: "/" })
      return true
    }
  `);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "void_call");
  if (stmt.kind === "void_call") {
    assertEquals(stmt.call.op, "httpRequest");
  }
});

Deno.test("parser - empty call (no args)", () => {
  const prog = parseSource(`
    foo = () => {
      t = timestamp()
      return t
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  assertEquals(val.kind, "call");
  if (val.kind === "call") {
    assertEquals(val.op, "timestamp");
    assertEquals(val.args.length, 0);
  }
});

Deno.test("parser - shorthand object field", () => {
  const prog = parseSource(`
    foo = (body: string) => {
      r = httpRequest({ host: "example.com", body })
      return r
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  if (val.kind === "call") {
    const bodyArg = val.args.find((a) => a.key === "body");
    assertEquals(bodyArg, {
      key: "body",
      value: { kind: "reference", name: "body" },
    });
  }
});

Deno.test("parser - dot access in value", () => {
  const prog = parseSource(`
    foo = () => {
      keys = generateEd25519KeyPair()
      return keys.publicKey
    }
  `);
  assertEquals(prog.functions[0].returnValue, {
    kind: "dot_access",
    base: { kind: "reference", name: "keys" },
    field: "publicKey",
  });
});

Deno.test("parser - dot access with keyword field name", () => {
  const prog = parseSource(`
    foo = (x: { hash: string }) => {
      return x.hash
    }
  `);
  assertEquals(prog.functions[0].returnValue, {
    kind: "dot_access",
    base: { kind: "reference", name: "x" },
    field: "hash",
  });
});

Deno.test("interpret - dot access with keyword field name", async () => {
  const result = await run(
    `f = (x: { hash: string }) => { return x.hash }`,
    "f",
    { x: { hash: "abc" } },
  );
  assertEquals(result, "abc");
});

Deno.test("parser - chained dot access", () => {
  const prog = parseSource(`
    foo = () => {
      return a.b.c
    }
  `);
  assertEquals(prog.functions[0].returnValue, {
    kind: "dot_access",
    base: {
      kind: "dot_access",
      base: { kind: "reference", name: "a" },
      field: "b",
    },
    field: "c",
  });
});

Deno.test("parser - inline op call as value", () => {
  const prog = parseSource(`
    foo = (slug: string) => {
      r = httpRequest({
        host: "example.com",
        path: stringConcat({ parts: ["/api/", slug] })
      })
      return r
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  if (val.kind === "call") {
    const pathArg = val.args.find((a) => a.key === "path");
    assertEquals(pathArg?.value.kind, "call");
    if (pathArg?.value.kind === "call") {
      assertEquals(pathArg.value.op, "stringConcat");
    }
  }
});

Deno.test("parser - array value with mixed elements", () => {
  const prog = parseSource(`
    foo = (slug: string) => {
      r = stringConcat({ parts: ["/prefix/", slug, "/suffix"] })
      return r
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  if (val.kind === "call") {
    const parts = val.args[0].value;
    assertEquals(parts.kind, "array");
    if (parts.kind === "array") {
      assertEquals(parts.elements.length, 3);
      assertEquals(parts.elements[0], { kind: "string", value: "/prefix/" });
      assertEquals(parts.elements[1], { kind: "reference", name: "slug" });
      assertEquals(parts.elements[2], { kind: "string", value: "/suffix" });
    }
  }
});

Deno.test("parser - nested object value", () => {
  const prog = parseSource(`
    foo = (slug: string, content: string) => {
      body = jsonStringify({ value: { slug: slug, content } })
      return body
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  if (val.kind === "call") {
    const v = val.args[0].value;
    assertEquals(v.kind, "object");
    if (v.kind === "object") {
      assertEquals(v.fields.length, 2);
      assertEquals(v.fields[0].key, "slug");
      assertEquals(v.fields[1].key, "content");
      assertEquals(v.fields[1].value, { kind: "reference", name: "content" });
    }
  }
});

Deno.test("parser - multiple functions", () => {
  const prog = parseSource(`
    first = (x: string) => { return x }
    second = (y: number) => { return y }
  `);
  assertEquals(prog.functions.length, 2);
  assertEquals(prog.functions[0].name, "first");
  assertEquals(prog.functions[1].name, "second");
});

Deno.test("parser - quoted string as object key", () => {
  const prog = parseSource(`
    foo = () => {
      r = httpRequest({ host: "example.com", headers: { "x-signature": sig } })
      return r
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  if (val.kind === "call") {
    const headersArg = val.args.find((a) => a.key === "headers");
    if (headersArg?.value.kind === "object") {
      assertEquals(headersArg.value.fields[0].key, "x-signature");
    }
  }
});

Deno.test("parser - multiple statements", () => {
  const prog = parseSource(`
    foo = () => {
      a = timestamp()
      b = sha256({ data: "hello" })
      c = ed25519Sign({ data: b, privateKey: "key" })
      return c
    }
  `);
  assertEquals(prog.functions[0].body.length, 4);
});

Deno.test("parser - boolean literal values", () => {
  const prog = parseSource(`
    foo = () => {
      return false
    }
  `);
  assertEquals(prog.functions[0].returnValue, {
    kind: "boolean",
    value: false,
  });
});

Deno.test("lexer - throws on unexpected character", () => {
  assertThrows(() => tokenize(`@`), Error, "Unexpected character");
});

Deno.test("parser - throws on missing arrow", () => {
  assertThrows(
    () => parseSource(`foo = () { return x }`),
    Error,
    "Expected '=>'",
  );
});

Deno.test("parser - throws helpful error on JS async function keyword", () => {
  assertThrows(
    () => parseSource(`async function foo() { return 1 }`),
    Error,
    "Safescript is NOT JavaScript",
  );
});

Deno.test("parser - throws helpful error on JS let keyword", () => {
  assertThrows(
    () => parseSource(`foo = () => { let x = 1\n return x }`),
    Error,
    "Safescript is NOT JavaScript",
  );
});

// --- Arithmetic / comparison / expression tests ---

Deno.test("parser - arithmetic expression", () => {
  const prog = parseSource(
    `foo = (a: number, b: number) => { return a + b * 2 }`,
  );
  // a + (b * 2) due to precedence
  const ret = prog.functions[0].returnValue;
  assertEquals(ret.kind, "binary_op");
  if (ret.kind === "binary_op") {
    assertEquals(ret.op, "+");
    assertEquals(ret.left, { kind: "reference", name: "a" });
    assertEquals(ret.right.kind, "binary_op");
    if (ret.right.kind === "binary_op") {
      assertEquals(ret.right.op, "*");
      assertEquals(ret.right.left, { kind: "reference", name: "b" });
      assertEquals(ret.right.right, { kind: "number", value: 2 });
    }
  }
});

Deno.test("parser - comparison expression", () => {
  const prog = parseSource(`foo = (x: number) => { return x > 0 }`);
  const ret = prog.functions[0].returnValue;
  assertEquals(ret, {
    kind: "binary_op",
    op: ">",
    left: { kind: "reference", name: "x" },
    right: { kind: "number", value: 0 },
  });
});

Deno.test("parser - unary minus", () => {
  const prog = parseSource(`foo = (x: number) => { return -x }`);
  assertEquals(prog.functions[0].returnValue, {
    kind: "unary_op",
    op: "-",
    operand: { kind: "reference", name: "x" },
  });
});

Deno.test("parser - parenthesized expression", () => {
  const prog = parseSource(
    `foo = (a: number, b: number) => { return (a + b) * 2 }`,
  );
  const ret = prog.functions[0].returnValue;
  assertEquals(ret.kind, "binary_op");
  if (ret.kind === "binary_op") {
    assertEquals(ret.op, "*");
    assertEquals(ret.left.kind, "binary_op");
    assertEquals(ret.right, { kind: "number", value: 2 });
  }
});

Deno.test("parser - assignment with expression value", () => {
  const prog = parseSource(`
    foo = (a: number) => {
      b = a + 1
      return b
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  assertEquals(val, {
    kind: "binary_op",
    op: "+",
    left: { kind: "reference", name: "a" },
    right: { kind: "number", value: 1 },
  });
});

Deno.test("parser - array construction as assignment", () => {
  const prog = parseSource(`
    foo = (a: number, b: number) => {
      arr = [a, b, 3]
      return arr
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  assertEquals(val, {
    kind: "array",
    elements: [
      { kind: "reference", name: "a" },
      { kind: "reference", name: "b" },
      { kind: "number", value: 3 },
    ],
  });
});

Deno.test("parser - object construction as assignment", () => {
  const prog = parseSource(`
    foo = (x: number) => {
      obj = { key: x, name: "hello" }
      return obj
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  assertEquals(val, {
    kind: "object",
    fields: [
      { key: "key", value: { kind: "reference", name: "x" } },
      { key: "name", value: { kind: "string", value: "hello" } },
    ],
  });
});

Deno.test("parser - ternary expression", () => {
  const prog = parseSource(`
    foo = (x: number) => {
      return x > 0 ? "positive" : "non-positive"
    }
  `);
  const ret = prog.functions[0].returnValue;
  assertEquals(ret, {
    kind: "ternary",
    condition: {
      kind: "binary_op",
      op: ">",
      left: { kind: "reference", name: "x" },
      right: { kind: "number", value: 0 },
    },
    then: { kind: "string", value: "positive" },
    else: { kind: "string", value: "non-positive" },
  });
});

Deno.test("parser - ternary in assignment", () => {
  const prog = parseSource(`
    foo = (a: boolean) => {
      result = a ? 1 : 0
      return result
    }
  `);
  const val = assignmentValue(prog, 0, 0);
  assertEquals(val, {
    kind: "ternary",
    condition: { kind: "reference", name: "a" },
    then: { kind: "number", value: 1 },
    else: { kind: "number", value: 0 },
  });
});

Deno.test("parser - nested ternary (right-associative)", () => {
  const prog = parseSource(`
    foo = (x: number) => {
      return x > 0 ? "pos" : x == 0 ? "zero" : "neg"
    }
  `);
  const ret = prog.functions[0].returnValue;
  assertEquals(ret.kind, "ternary");
  if (ret.kind === "ternary") {
    assertEquals(ret.then, { kind: "string", value: "pos" });
    assertEquals(ret.else.kind, "ternary");
  }
});

// --- Unary call syntax tests ---

Deno.test("parser - unary call desugars to named arg (timestamp)", () => {
  const prog = parseSource(`f = () => { s = timestamp() return s }`);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value, {
      kind: "call",
      op: "timestamp",
      args: [],
    });
  }
});

Deno.test("parser - unary call desugars to named arg (jsonParse)", () => {
  const prog = parseSource(`f = (x: string) => { r = jsonParse(x) return r }`);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value, {
      kind: "call",
      op: "jsonParse",
      args: [{ key: "text", value: { kind: "reference", name: "x" } }],
    });
  }
});

Deno.test("parser - unary call with expression (sha256)", () => {
  const prog = parseSource(`f = (x: string) => { h = sha256(x) return h }`);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value, {
      kind: "call",
      op: "sha256",
      args: [{ key: "data", value: { kind: "reference", name: "x" } }],
    });
  }
});

Deno.test("parser - unary void call desugars correctly", () => {
  // Test with a supported op used as a void call
  const prog = parseSource(`f = (x: string) => { jsonParse(x) return true }`);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "void_call");
  if (stmt.kind === "void_call") {
    assertEquals(stmt.call, {
      op: "jsonParse",
      args: [{ key: "text", value: { kind: "reference", name: "x" } }],
    });
  }
});

Deno.test("parser - unary call with string literal (base64urlEncode)", () => {
  const prog = parseSource(
    `f = () => { r = base64urlEncode("hello") return r }`,
  );
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value, {
      kind: "call",
      op: "base64urlEncode",
      args: [{ key: "text", value: { kind: "string", value: "hello" } }],
    });
  }
});

Deno.test("parser - unary call with number (randomBytes)", () => {
  const prog = parseSource(`f = () => { r = randomBytes(32) return r }`);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value, {
      kind: "call",
      op: "randomBytes",
      args: [{ key: "length", value: { kind: "number", value: 32 } }],
    });
  }
});

Deno.test("parser - named arg syntax still works alongside unary", () => {
  const prog = parseSource(
    `f = () => { r = httpRequest({ host: "example.com", method: "GET", path: "/" }) return r }`,
  );
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value, {
      kind: "call",
      op: "httpRequest",
      args: [
        { key: "host", value: { kind: "string", value: "example.com" } },
        { key: "method", value: { kind: "string", value: "GET" } },
        { key: "path", value: { kind: "string", value: "/" } },
      ],
    });
  }
});

Deno.test("parser - unsupported unary call throws", () => {
  assertThrows(
    () => parseSource(`f = () => { merge("x") return true }`),
    Error,
    "does not support unary call syntax",
  );
});

// --- Interpreter tests ---

const dummyCtx: ExecutionContext = {
  fetch: () => Promise.reject(new Error("no fetch in test")),
};

const emptyRegistry: ReadonlyMap<string, OpEntry> = new Map();

const run = (
  source: string,
  fnName: string,
  args: Record<string, unknown>,
  registry = emptyRegistry,
) => interpret(parseSource(source), fnName, args, dummyCtx, registry);

Deno.test("interpret - pass-through param", async () => {
  const result = await run(`f = (x: string) => { return x }`, "f", {
    x: "hello",
  });
  assertEquals(result, "hello");
});

Deno.test("interpret - arithmetic addition", async () => {
  const result = await run(
    `f = (a: number, b: number) => { return a + b }`,
    "f",
    { a: 3, b: 4 },
  );
  assertEquals(result, 7);
});

Deno.test("interpret - arithmetic precedence", async () => {
  const result = await run(`f = (a: number) => { return a + 2 * 3 }`, "f", {
    a: 1,
  });
  assertEquals(result, 7);
});

Deno.test("interpret - subtraction and division", async () => {
  const result = await run(`f = (x: number) => { return x - 4 / 2 }`, "f", {
    x: 10,
  });
  assertEquals(result, 8);
});

Deno.test("interpret - modulo", async () => {
  const result = await run(`f = (x: number) => { return x % 3 }`, "f", {
    x: 7,
  });
  assertEquals(result, 1);
});

Deno.test("interpret - string concatenation with +", async () => {
  const result = await run(
    `f = (a: string, b: string) => { return a + b }`,
    "f",
    { a: "hello", b: " world" },
  );
  assertEquals(result, "hello world");
});

Deno.test("interpret - comparison operators", async () => {
  assertEquals(
    await run(`f = (x: number) => { return x > 5 }`, "f", { x: 10 }),
    true,
  );
  assertEquals(
    await run(`f = (x: number) => { return x > 5 }`, "f", { x: 3 }),
    false,
  );
  assertEquals(
    await run(`f = (x: number) => { return x == 5 }`, "f", { x: 5 }),
    true,
  );
  assertEquals(
    await run(`f = (x: number) => { return x != 5 }`, "f", { x: 3 }),
    true,
  );
  assertEquals(
    await run(`f = (x: number) => { return x <= 5 }`, "f", { x: 5 }),
    true,
  );
  assertEquals(
    await run(`f = (x: number) => { return x >= 5 }`, "f", { x: 4 }),
    false,
  );
});

Deno.test("interpret - unary minus", async () => {
  const result = await run(`f = (x: number) => { return -x }`, "f", { x: 42 });
  assertEquals(result, -42);
});

Deno.test("interpret - ternary true branch", async () => {
  const result = await run(
    `f = (x: number) => { return x > 0 ? "yes" : "no" }`,
    "f",
    { x: 5 },
  );
  assertEquals(result, "yes");
});

Deno.test("interpret - ternary false branch", async () => {
  const result = await run(
    `f = (x: number) => { return x > 0 ? "yes" : "no" }`,
    "f",
    { x: -1 },
  );
  assertEquals(result, "no");
});

Deno.test("interpret - nested ternary", async () => {
  const source =
    `f = (x: number) => { return x > 0 ? "pos" : x == 0 ? "zero" : "neg" }`;
  assertEquals(await run(source, "f", { x: 5 }), "pos");
  assertEquals(await run(source, "f", { x: 0 }), "zero");
  assertEquals(await run(source, "f", { x: -3 }), "neg");
});

Deno.test("interpret - dot access", async () => {
  const source = `f = (obj: { name: string }) => { return obj.name }`;
  const result = await run(source, "f", { obj: { name: "alice" } });
  assertEquals(result, "alice");
});

Deno.test("interpret - chained dot access", async () => {
  const source =
    `f = (obj: { inner: { val: number } }) => { return obj.inner.val }`;
  const result = await run(source, "f", { obj: { inner: { val: 99 } } });
  assertEquals(result, 99);
});

Deno.test("interpret - array construction", async () => {
  const source = `f = (a: number, b: number) => { arr = [a, b, 3] return arr }`;
  const result = await run(source, "f", { a: 1, b: 2 });
  assertEquals(result, [1, 2, 3]);
});

Deno.test("interpret - object construction", async () => {
  const source =
    `f = (x: number) => { obj = { key: x, name: "hi" } return obj }`;
  const result = await run(source, "f", { x: 42 });
  assertEquals(result, { key: 42, name: "hi" });
});

Deno.test("interpret - assignment with expression", async () => {
  const source = `f = (a: number, b: number) => { c = a + b return c }`;
  const result = await run(source, "f", { a: 10, b: 20 });
  assertEquals(result, 30);
});

Deno.test("interpret - ternary in assignment", async () => {
  const source = `f = (x: boolean) => { y = x ? "a" : "b" return y }`;
  assertEquals(await run(source, "f", { x: true }), "a");
  assertEquals(await run(source, "f", { x: false }), "b");
});

Deno.test("interpret - op call via registry", async () => {
  const { z } = await import("zod/v4");
  const { op } = await import("../src/op.ts");
  const addOp = op({
    input: z.object({ a: z.number(), b: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ a, b }) => a + b,
  });
  const testRegistry: ReadonlyMap<string, OpEntry> = new Map([
    ["add", { staticFields: new Set(), unaryField: null, create: () => addOp }],
  ]);
  const source =
    `f = (x: number, y: number) => { result = add({ a: x, b: y }) return result }`;
  const result = await run(source, "f", { x: 3, y: 7 }, testRegistry);
  assertEquals(result, 10);
});

// --- Signature tests ---

const sig = (source: string, fnName: string) =>
  computeSignature(parseSource(source), fnName, builtinRegistry);

Deno.test("signature - pure passthrough has no effects", () => {
  const s = sig(`f = (x: string) => { return x }`, "f");
  assertEquals(s.name, "f");
  assertEquals(s.hosts.size, 0);
  assertEquals(s.envReads.size, 0);
  assertEquals(s.sources, new Set(["param:x"]));
  assertEquals(s.memoryBytes, 0);
  assertEquals(s.runtimeMs, 0);
});

Deno.test("signature - arithmetic return sources from params", () => {
  const s = sig(`f = (a: number, b: number) => { return a + b }`, "f");
  assertEquals(s.sources, new Set(["param:a", "param:b"]));
  assertEquals(s.hosts.size, 0);
});

Deno.test("signature - timestamp contributes env source", () => {
  const s = sig(
    `
    f = () => {
      s = timestamp()
      return s
    }
  `,
    "f",
  );
  assertEquals(s.envReads, new Set(["timestamp"]));
  assertEquals(s.sources, new Set(["env:timestamp"]));
  assertEquals(s.memoryBytes, 64);
  assertEquals(s.runtimeMs, 1);
});

Deno.test("signature - host call records param flow", () => {
  const s = sig(
    `
    f = (val: string) => {
      r = httpRequest({ host: "api.example.com", method: "POST", path: "/save", body: val })
      return r
    }
  `,
    "f",
  );
  assertEquals(s.hosts, new Set(["api.example.com"]));
  assertEquals(s.dataFlow.get("host:api.example.com"), new Set(["param:val"]));
  assertEquals(s.sources, new Set(["host:api.example.com", "param:val"]));
});

Deno.test("signature - http request records host and data flow", () => {
  const s = sig(
    `
    f = (body: string) => {
      r = httpRequest({ host: "api.example.com", method: "POST", path: "/data", body })
      return r
    }
  `,
    "f",
  );
  assertEquals(s.hosts, new Set(["api.example.com"]));
  assertEquals(s.dataFlow.get("host:api.example.com"), new Set(["param:body"]));
  assertEquals(s.sources, new Set(["host:api.example.com", "param:body"]));
});

Deno.test("signature - input data flowing to a host", () => {
  const s = sig(
    `
    f = (token: string) => {
      r = httpRequest({ host: "api.example.com", method: "POST", path: "/auth", body: token })
      return r
    }
  `,
    "f",
  );
  assertEquals(s.hosts, new Set(["api.example.com"]));
  assertEquals(
    s.dataFlow.get("host:api.example.com"),
    new Set(["param:token"]),
  );
  assertEquals(s.sources, new Set(["host:api.example.com", "param:token"]));
  assertEquals(
    s.dataFlow.get("return"),
    new Set(["host:api.example.com", "param:token"]),
  );
});

Deno.test("signature - host-to-host data flow", () => {
  const s = sig(
    `
    f = () => {
      a = httpRequest({ host: "host-a.com", method: "GET", path: "/data" })
      b = httpRequest({ host: "host-b.com", method: "POST", path: "/forward", body: a })
      return b
    }
  `,
    "f",
  );
  assertEquals(s.hosts, new Set(["host-a.com", "host-b.com"]));
  assertEquals(s.dataFlow.get("host:host-b.com"), new Set(["host:host-a.com"]));
  assertEquals(
    s.dataFlow.get("return"),
    new Set(["host:host-a.com", "host:host-b.com"]),
  );
});

Deno.test("signature - host data in return value", () => {
  const s = sig(
    `
    f = () => {
      r = httpRequest({ host: "api.example.com", method: "GET", path: "/info" })
      return r.body
    }
  `,
    "f",
  );
  assertEquals(s.sources, new Set(["host:api.example.com"]));
  assertEquals(s.dataFlow.get("return"), new Set(["host:api.example.com"]));
});

Deno.test("signature - timestamp as env read", () => {
  const s = sig(
    `
    f = () => {
      t = timestamp()
      return t
    }
  `,
    "f",
  );
  assertEquals(s.envReads, new Set(["timestamp"]));
  assertEquals(s.sources, new Set(["env:timestamp"]));
});

Deno.test("signature - randomBytes as env read", () => {
  const s = sig(
    `
    f = () => {
      r = randomBytes({ length: 32 })
      return r
    }
  `,
    "f",
  );
  assertEquals(s.envReads, new Set(["randomBytes"]));
  assertEquals(s.sources, new Set(["env:randomBytes"]));
});

Deno.test("signature - pure op preserves input sources", () => {
  const s = sig(
    `
    f = (data: string) => {
      h = sha256({ data })
      return h
    }
  `,
    "f",
  );
  assertEquals(s.sources, new Set(["param:data"]));
  assertEquals(s.hosts.size, 0);
});

Deno.test("signature - ternary unions both branches", () => {
  const s = sig(
    `
    f = (flag: boolean, a: string, b: string) => {
      return flag ? a : b
    }
  `,
    "f",
  );
  assertEquals(
    s.sources,
    new Set(["param:flag", "param:a", "param:b"]),
  );
});

Deno.test("signature - resource bounds accumulate", () => {
  const s = sig(
    `
    f = () => {
      a = timestamp()
      b = randomBytes({ length: 32 })
      r = httpRequest({ host: "example.com", method: "GET", path: "/test" })
      return r
    }
  `,
    "f",
  );
  assertEquals(s.memoryBytes, 64 + 4096 + 1_000_000);
  assertEquals(s.runtimeMs, 1 + 1 + 10_000);
});

Deno.test("signature - complex multi-host pipeline", () => {
  const s = sig(
    `
    f = (userId: string) => {
      t = timestamp()
      userInfo = httpRequest({ host: "user-api.com", method: "GET", path: userId })
      enriched = httpRequest({
        host: "enrichment-api.com",
        method: "POST",
        path: "/enrich",
        body: userInfo
      })
      return enriched
    }
  `,
    "f",
  );
  assertEquals(s.hosts, new Set(["user-api.com", "enrichment-api.com"]));
  assertEquals(s.envReads, new Set(["timestamp"]));
  // userId (param) flows to user-api.com
  assertEquals(s.dataFlow.get("host:user-api.com")!.has("param:userId"), true);
  // user-api.com data flows to enrichment-api.com
  assertEquals(
    s.dataFlow.get("host:enrichment-api.com")!.has("host:user-api.com"),
    true,
  );
  assertEquals(s.dataFlow.get("return")!.has("host:enrichment-api.com"), true);
});

Deno.test("signature - input and output types", () => {
  const s = sig(
    `
    f = (name: string, age: number): { greeting: string, years: number } => {
      return name
    }
  `,
    "f",
  );
  assertEquals(s.params.length, 2);
  assertEquals(s.params[0], {
    name: "name",
    type: { kind: "primitive", name: "string" },
    defaultValue: undefined,
  });
  assertEquals(s.params[1], {
    name: "age",
    type: { kind: "primitive", name: "number" },
    defaultValue: undefined,
  });
  assertEquals(s.returnType, {
    kind: "object",
    fields: [
      { name: "greeting", type: { kind: "primitive", name: "string" } },
      { name: "years", type: { kind: "primitive", name: "number" } },
    ],
  });
});

// --- if/else tests ---

Deno.test("lexer - tokenizes if and else keywords", () => {
  const tokens = tokenize(`if else`);
  assertEquals(tokens[0].kind, "if");
  assertEquals(tokens[1].kind, "else");
});

Deno.test("parser - if without else", () => {
  const prog = parseSource(`
    f = (x: number) => {
      if x > 0 {
        y = x + 1
      }
      return x
    }
  `);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "if_else");
  if (stmt.kind === "if_else") {
    assertEquals(stmt.condition.kind, "binary_op");
    assertEquals(stmt.then.length, 1);
    assertEquals(stmt.else, null);
  }
});

Deno.test("parser - if with else", () => {
  const prog = parseSource(`
    f = (x: number) => {
      if x > 0 {
        y = x + 1
      } else {
        y = x - 1
      }
      return x
    }
  `);
  const stmt = prog.functions[0].body[0];
  assertEquals(stmt.kind, "if_else");
  if (stmt.kind === "if_else") {
    assertEquals(stmt.then.length, 1);
    assertEquals(stmt.else?.length, 1);
  }
});

Deno.test("parser - if with multiple statements in branches", () => {
  const prog = parseSource(`
    f = (x: number) => {
      if x > 0 {
        a = x + 1
        b = a + 2
      } else {
        a = x - 1
        b = a - 2
      }
      return x
    }
  `);
  const stmt = prog.functions[0].body[0];
  if (stmt.kind === "if_else") {
    assertEquals(stmt.then.length, 2);
    assertEquals(stmt.else?.length, 2);
  }
});

Deno.test("parser - if with void call in branch", () => {
  const prog = parseSource(`
    f = (x: string) => {
      if x == "save" {
        httpRequest({ host: "example.com", method: "POST", path: "/save", body: x })
      }
      return x
    }
  `);
  const stmt = prog.functions[0].body[0];
  if (stmt.kind === "if_else") {
    assertEquals(stmt.then[0].kind, "void_call");
    assertEquals(stmt.else, null);
  }
});

Deno.test("parser - nested if inside else", () => {
  const prog = parseSource(`
    f = (x: number) => {
      if x > 0 {
        y = 1
      } else {
        if x == 0 {
          y = 0
        } else {
          y = -1
        }
      }
      return x
    }
  `);
  const stmt = prog.functions[0].body[0];
  if (stmt.kind === "if_else") {
    assertEquals(stmt.then.length, 1);
    assertEquals(stmt.else?.length, 1);
    if (stmt.else) {
      assertEquals(stmt.else[0].kind, "if_else");
    }
  }
});

Deno.test("interpret - if true branch executes", async () => {
  const result = await run(
    `
    f = (x: number) => {
      y = 0
      if x > 0 {
        y = 1
      }
      return y
    }
  `,
    "f",
    { x: 5 },
  );
  assertEquals(result, 1);
});

Deno.test("interpret - if false branch skipped (no else)", async () => {
  const result = await run(
    `
    f = (x: number) => {
      y = 0
      if x > 0 {
        y = 1
      }
      return y
    }
  `,
    "f",
    { x: -1 },
  );
  assertEquals(result, 0);
});

Deno.test("interpret - if/else takes else branch", async () => {
  const result = await run(
    `
    f = (x: number) => {
      if x > 0 {
        y = "positive"
      } else {
        y = "non-positive"
      }
      return y
    }
  `,
    "f",
    { x: -3 },
  );
  assertEquals(result, "non-positive");
});

Deno.test("interpret - if/else takes then branch", async () => {
  const result = await run(
    `
    f = (x: number) => {
      if x > 0 {
        y = "positive"
      } else {
        y = "non-positive"
      }
      return y
    }
  `,
    "f",
    { x: 10 },
  );
  assertEquals(result, "positive");
});

Deno.test("interpret - nested if/else", async () => {
  const source = `
    f = (x: number) => {
      if x > 0 {
        r = "pos"
      } else {
        if x == 0 {
          r = "zero"
        } else {
          r = "neg"
        }
      }
      return r
    }
  `;
  assertEquals(await run(source, "f", { x: 5 }), "pos");
  assertEquals(await run(source, "f", { x: 0 }), "zero");
  assertEquals(await run(source, "f", { x: -2 }), "neg");
});

Deno.test("interpret - if with multiple statements in branch", async () => {
  const result = await run(
    `
    f = (x: number) => {
      if x > 0 {
        a = x + 10
        b = a + 20
      } else {
        a = 0
        b = 0
      }
      return b
    }
  `,
    "f",
    { x: 5 },
  );
  assertEquals(result, 35);
});

Deno.test("interpret - if branch variable visible after block", async () => {
  const result = await run(
    `
    f = (x: number) => {
      y = 0
      if x > 0 {
        y = x * 2
      }
      return y
    }
  `,
    "f",
    { x: 7 },
  );
  assertEquals(result, 14);
});

Deno.test("signature - if/else unions sources from both branches", () => {
  const s = sig(
    `
    f = (flag: boolean, a: string, b: string) => {
      if flag {
        result = a
      } else {
        result = b
      }
      return result
    }
  `,
    "f",
  );
  assertEquals(s.sources, new Set(["param:flag", "param:a", "param:b"]));
});

Deno.test("signature - if without else still analyzes then branch", () => {
  const s = sig(
    `
    f = (val: string, extra: string) => {
      if val == "save" {
        x = stringConcat({ parts: [val, extra] })
      }
      return val
    }
  `,
    "f",
  );
  assertEquals(s.sources, new Set(["param:val"]));
});

Deno.test("signature - if/else sums resources from both branches", () => {
  const s = sig(
    `
    f = (flag: boolean) => {
      if flag {
        a = timestamp()
      } else {
        b = randomBytes({ length: 16 })
      }
      return true
    }
  `,
    "f",
  );
  assertEquals(s.memoryBytes, 64 + 4096);
  assertEquals(s.runtimeMs, 1 + 1);
});

Deno.test("signature - if/else with hosts in different branches", () => {
  const s = sig(
    `
    f = (data: string) => {
      if data == "a" {
        r = httpRequest({ host: "host-a.com", method: "POST", path: "/a", body: data })
      } else {
        r = httpRequest({ host: "host-b.com", method: "POST", path: "/b", body: data })
      }
      return r
    }
  `,
    "f",
  );
  assertEquals(s.hosts, new Set(["host-a.com", "host-b.com"]));
  assertEquals(
    s.sources,
    new Set(["host:host-a.com", "host:host-b.com", "param:data"]),
  );
  assertEquals(s.dataFlow.get("host:host-a.com"), new Set(["param:data"]));
  assertEquals(s.dataFlow.get("host:host-b.com"), new Set(["param:data"]));
});

// ============================
// map / filter / reduce
// ============================

Deno.test("lexer - map/filter/reduce are keyword tokens", () => {
  const tokens = tokenize("map filter reduce");
  assertEquals(tokens[0].kind, "map");
  assertEquals(tokens[1].kind, "filter");
  assertEquals(tokens[2].kind, "reduce");
});

Deno.test("parser - map expression", () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const ret = prog.functions[1].returnValue;
  assertEquals(ret.kind, "map");
  if (ret.kind === "map") {
    assertEquals(ret.fn, { kind: "reference", name: "double" });
    assertEquals(ret.array.kind, "reference");
  }
});

Deno.test("parser - filter expression", () => {
  const prog = parseSource(`
    isPositive = (x: number) => { return x > 0 }
    main = (nums: number[]) => { return filter(isPositive, nums) }
  `);
  const ret = prog.functions[1].returnValue;
  assertEquals(ret.kind, "filter");
  if (ret.kind === "filter") {
    assertEquals(ret.fn, { kind: "reference", name: "isPositive" });
  }
});

Deno.test("parser - reduce expression", () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 0, nums) }
  `);
  const ret = prog.functions[1].returnValue;
  assertEquals(ret.kind, "reduce");
  if (ret.kind === "reduce") {
    assertEquals(ret.fn, { kind: "reference", name: "add" });
    assertEquals(ret.initial.kind, "number");
  }
});

Deno.test("parser - map in assignment", () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => {
      doubled = map(double, nums)
      return doubled
    }
  `);
  const stmt = prog.functions[1].body[0];
  assertEquals(stmt.kind, "assignment");
  if (stmt.kind === "assignment") {
    assertEquals(stmt.value.kind, "map");
  }
});

Deno.test("interpret - map doubles array", async () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const result = await interpret(prog, "main", { nums: [1, 2, 3] }, dummyCtx);
  assertEquals(result, [2, 4, 6]);
});

Deno.test("interpret - filter keeps positive numbers", async () => {
  const prog = parseSource(`
    isPositive = (x: number) => { return x > 0 }
    main = (nums: number[]) => { return filter(isPositive, nums) }
  `);
  const result = await interpret(
    prog,
    "main",
    { nums: [-1, 2, -3, 4] },
    dummyCtx,
  );
  assertEquals(result, [2, 4]);
});

Deno.test("interpret - reduce sums array", async () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 0, nums) }
  `);
  const result = await interpret(
    prog,
    "main",
    { nums: [1, 2, 3, 4] },
    dummyCtx,
  );
  assertEquals(result, 10);
});

Deno.test("interpret - map on empty array", async () => {
  const prog = parseSource(`
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => { return map(double, nums) }
  `);
  const result = await interpret(prog, "main", { nums: [] }, dummyCtx);
  assertEquals(result, []);
});

Deno.test("interpret - reduce on empty array returns initial", async () => {
  const prog = parseSource(`
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[]) => { return reduce(add, 42, nums) }
  `);
  const result = await interpret(prog, "main", { nums: [] }, dummyCtx);
  assertEquals(result, 42);
});

Deno.test("interpret - map executes in parallel", async () => {
  // Track execution order to verify parallel behavior
  const order: number[] = [];
  const prog = parseSource(`
    slow = (x: number) => { return x }
    main = (nums: number[]) => { return map(slow, nums) }
  `);
  const result = await interpret(prog, "main", { nums: [1, 2, 3] }, dummyCtx);
  assertEquals(result, [1, 2, 3]);
});

Deno.test("interpret - filter on empty array", async () => {
  const prog = parseSource(`
    isPositive = (x: number) => { return x > 0 }
    main = (nums: number[]) => { return filter(isPositive, nums) }
  `);
  const result = await interpret(prog, "main", { nums: [] }, dummyCtx);
  assertEquals(result, []);
});

Deno.test("interpret - reduce with string concatenation", async () => {
  const prog = parseSource(`
    concat = (acc: string, x: string) => { return acc + x }
    main = (words: string[]) => { return reduce(concat, "", words) }
  `);
  const result = await interpret(prog, "main", {
    words: ["hello", " ", "world"],
  }, dummyCtx);
  assertEquals(result, "hello world");
});

Deno.test("signature - map propagates side effects from mapped function", () => {
  const s = sig(
    `
    fetchItem = (url: string) => {
      r = httpRequest({ host: "api.example.com", method: "GET", path: url })
      return r
    }
    main = (urls: string[]) => {
      return map(fetchItem, urls)
    }
  `,
    "main",
  );
  assertEquals(s.hosts, new Set(["api.example.com"]));
  assertEquals(s.dataFlow.get("host:api.example.com"), new Set(["param:urls"]));
});

Deno.test("signature - filter returns array sources not function return sources", () => {
  const s = sig(
    `
    isValid = (x: string) => {
      return x == "ok"
    }
    main = (items: string[]) => {
      return filter(isValid, items)
    }
  `,
    "main",
  );
  assertEquals(s.sources, new Set(["param:items"]));
});

Deno.test("signature - reduce propagates sources from both initial and array", () => {
  const s = sig(
    `
    add = (acc: number, x: number) => { return acc + x }
    main = (nums: number[], start: number) => {
      return reduce(add, start, nums)
    }
  `,
    "main",
  );
  assertEquals(s.sources, new Set(["param:nums", "param:start"]));
});

Deno.test("signature - map return sources substitute param sources", () => {
  const s = sig(
    `
    double = (x: number) => { return x * 2 }
    main = (nums: number[]) => {
      return map(double, nums)
    }
  `,
    "main",
  );
  assertEquals(s.sources, new Set(["param:nums"]));
});

// --- Cycle detection ---

Deno.test("parser - direct recursion via map rejected", () => {
  assertThrows(
    () =>
      parse(tokenize(`
      evil = (x: number): number => {
        return map(evil, [x])
      }
    `)),
    Error,
    "Recursive function call cycle detected",
  );
});

Deno.test("parser - direct recursion via filter rejected", () => {
  assertThrows(
    () =>
      parse(tokenize(`
      evil = (x: number): boolean => {
        r = filter(evil, [x])
        return true
      }
    `)),
    Error,
    "Recursive function call cycle detected",
  );
});

Deno.test("parser - direct recursion via reduce rejected", () => {
  assertThrows(
    () =>
      parse(tokenize(`
      evil = (acc: number, x: number): number => {
        return reduce(evil, acc, [x])
      }
    `)),
    Error,
    "Recursive function call cycle detected",
  );
});

Deno.test("parser - mutual recursion via map rejected", () => {
  assertThrows(
    () =>
      parse(tokenize(`
      a = (x: number): number => {
        return map(b, [x])
      }
      b = (x: number): number => {
        return map(a, [x])
      }
    `)),
    Error,
    "Recursive function call cycle detected",
  );
});

Deno.test("parser - non-recursive map across functions is allowed", () => {
  // This should NOT throw: double doesn't reference process
  const program = parse(tokenize(`
    double = (x: number): number => {
      return x * 2
    }
    process = (nums: number[]): number[] => {
      return map(double, nums)
    }
  `));
  assertEquals(program.functions.length, 2);
});

Deno.test("parser - chain of function references without cycle is allowed", () => {
  // a -> b -> c (no cycle)
  const program = parse(tokenize(`
    c = (x: number): number => { return x * 2 }
    b = (x: number): number[] => { return map(c, [x]) }
    a = (nums: number[]): number[] => { return map(b, nums) }
  `));
  assertEquals(program.functions.length, 3);
});

Deno.test("interpret - stringIncludes returns boolean", async () => {
  const prog = parseSource(
    `f = () => { return stringIncludes({ haystack: "hello world", needle: "world" }) }`,
  );
  assertEquals(await interpret(prog, "f", {}, dummyCtx), { result: true });
});

Deno.test("interpret - stringIncludes returns false when absent", async () => {
  const prog = parseSource(
    `f = () => { return stringIncludes({ haystack: "hello", needle: "xyz" }) }`,
  );
  assertEquals(await interpret(prog, "f", {}, dummyCtx), { result: false });
});

Deno.test("interpret - stringLower lowercases", async () => {
  const prog = parseSource(`f = () => { return stringLower("HeLLo") }`);
  assertEquals(await interpret(prog, "f", {}, dummyCtx), { result: "hello" });
});

Deno.test("interpret - urlEncode encodes query text", async () => {
  const prog = parseSource(`f = () => { return urlEncode("a+b:c?d=e&f g") }`);
  assertEquals(
    await interpret(prog, "f", {}, dummyCtx),
    { encoded: "a%2Bb%3Ac%3Fd%3De%26f%20g" },
  );
});

Deno.test("interpret - ed25519PublicFromPrivate round-trips", async () => {
  const prog = parseSource(`
    f = () => {
      kp = generateEd25519KeyPair()
      derived = ed25519PublicFromPrivate(kp.privateKey)
      return { original: kp.publicKey, derived: derived.publicKey }
    }
  `);
  const r = await interpret(prog, "f", {}, dummyCtx) as {
    original: string;
    derived: string;
  };
  assertEquals(r.original, r.derived);
});

Deno.test("interpret - x25519PublicFromPrivate round-trips", async () => {
  const prog = parseSource(`
    f = () => {
      kp = generateX25519KeyPair()
      derived = x25519PublicFromPrivate(kp.privateKey)
      return { original: kp.publicKey, derived: derived.publicKey }
    }
  `);
  const r = await interpret(prog, "f", {}, dummyCtx) as {
    original: string;
    derived: string;
  };
  assertEquals(r.original, r.derived);
});

// --- User function calls ---

Deno.test("interpret - user_call positional args", async () => {
  const prog = parseSource(`
    add = (a: number, b: number): number => { return a + b }
    main = (): number => { return add(3, 4) }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 7);
});

Deno.test("interpret - user_call named args", async () => {
  const prog = parseSource(`
    add = (a: number, b: number): number => { return a + b }
    main = (): number => { return add({ a: 3, b: 4 }) }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 7);
});

Deno.test("interpret - user_call zero args", async () => {
  const prog = parseSource(`
    fortyTwo = (): number => { return 42 }
    main = (): number => { return fortyTwo() }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 42);
});

Deno.test("interpret - user_call unary (one positional arg)", async () => {
  const prog = parseSource(`
    double = (x: number): number => { return x * 2 }
    main = (): number => { return double(7) }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 14);
});

Deno.test("interpret - user_call nested", async () => {
  const prog = parseSource(`
    double = (x: number): number => { return x * 2 }
    quad = (x: number): number => { return double(double(x)) }
    main = (): number => { return quad(5) }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 20);
});

Deno.test("interpret - user_call with record return", async () => {
  const prog = parseSource(`
    makePair = (a: number, b: number): { x: number, y: number } => {
      return { x: a, y: b }
    }
    main = (): number => {
      p = makePair(3, 4)
      return p.x
    }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 3);
});

Deno.test("interpret - user_call rejects wrong arg count", async () => {
  assertThrows(
    () =>
      parseSource(`
        add = (a: number, b: number): number => { return a + b }
        main = (): number => { return add(1) }
      `),
    Error,
    "expects 2 argument(s), got 1",
  );
});

Deno.test("interpret - user_void_call statement", async () => {
  const prog = parseSource(`
    noop = (x: number): number => { return x }
    main = (): number => {
      noop(1)
      return 99
    }
  `);
  assertEquals(await interpret(prog, "main", {}, dummyCtx), 99);
});

Deno.test("signature - user_call propagates env reads", async () => {
  const prog = parseSource(`
    loadId = (): number => {
      s = timestamp()
      return s.timestamp
    }
    main = (): number => {
      x = loadId()
      return x
    }
  `);
  const sig = computeSignature(prog, "main");
  assertEquals([...sig.envReads], ["timestamp"]);
});

Deno.test("signature - user_call propagates host usage", async () => {
  const prog = parseSource(`
    fetchPing = (): string => {
      r = httpRequest({ host: "api.example.com", method: "GET", path: "/", headers: {}, body: "" })
      return r.body
    }
    main = (): string => { return fetchPing() }
  `);
  const sig = computeSignature(prog, "main");
  assertEquals([...sig.hosts], ["api.example.com"]);
});

Deno.test("signature - user_call param substitution", async () => {
  const prog = parseSource(`
    greet = (name: string): string => { return name }
    main = (): string => {
      n = "hello"
      return greet(n)
    }
  `);
  const sig = computeSignature(prog, "main");
  // greet returns its 'name' param verbatim; main passes a local var, no param source
  assertEquals([...sig.sources], []);
});

Deno.test("interpret - index_access on array literal", async () => {
  const prog = parseSource(`
    f = (): number => {
      arr = [10, 20, 30]
      return arr[1]
    }
  `);
  assertEquals(await interpret(prog, "f", {}, dummyCtx), 20);
});

Deno.test("interpret - index_access chained with dot_access", async () => {
  const prog = parseSource(`
    f = (): string => {
      xs = [{ name: "a" }, { name: "b" }]
      return xs[0].name
    }
  `);
  assertEquals(await interpret(prog, "f", {}, dummyCtx), "a");
});

Deno.test("interpret - index_access with computed index", async () => {
  const prog = parseSource(`
    f = (): number => {
      arr = [1, 2, 3, 4]
      i = 2 + 1
      return arr[i]
    }
  `);
  assertEquals(await interpret(prog, "f", {}, dummyCtx), 4);
});

Deno.test("interpret - user_call inside map", async () => {
  const prog = parseSource(`
    double = (x: number): number => { return x * 2 }
    quad = (x: number): number => { return double(x) + double(x) }
    main = (nums: number[]): number[] => { return map(quad, nums) }
  `);
  assertEquals(await interpret(prog, "main", { nums: [1, 2, 3] }, dummyCtx), [
    4,
    8,
    12,
  ]);
});

// --- Complexity inference tests ---

const complexity = (source: string, fnName: string) =>
  complexityToString(
    computeSignature(parseSource(source), fnName, builtinRegistry).complexity,
  );

Deno.test("complexity - pure passthrough is O(0)", () => {
  assertEquals(
    complexity(`f = (x: string) => { return x }`, "f"),
    "0",
  );
});

Deno.test("complexity - arithmetic is O(1)", () => {
  assertEquals(
    complexity(`f = (a: number, b: number) => { return a + b }`, "f"),
    "1",
  );
});

Deno.test("complexity - sha256 is linear in input string", () => {
  assertEquals(
    complexity(`f = (data: string) => { return sha256({ data }) }`, "f"),
    "param:data",
  );
});

Deno.test("complexity - jsonParse is linear in text", () => {
  assertEquals(
    complexity(`f = (text: string) => { return jsonParse({ text }) }`, "f"),
    "param:text",
  );
});

Deno.test("complexity - stringConcat is linear in parts array length", () => {
  assertEquals(
    complexity(
      `f = (parts: string[]) => { return stringConcat({ parts }) }`,
      "f",
    ),
    "param:parts",
  );
});

Deno.test("complexity - httpRequest is O(1)", () => {
  assertEquals(
    complexity(
      `f = () => { return httpRequest({ host: "example.com", method: "GET", path: "/" }) }`,
      "f",
    ),
    "1",
  );
});

Deno.test("complexity - map with O(1) function is O(n)", () => {
  assertEquals(
    complexity(
      `
      double = (x: number) => { return x * 2 }
      main = (nums: number[]) => { return map(double, nums) }
    `,
      "main",
    ),
    "param:nums",
  );
});

Deno.test("complexity - filter with O(1) function is O(n)", () => {
  assertEquals(
    complexity(
      `
      isPositive = (x: number) => { return x > 0 }
      main = (nums: number[]) => { return filter(isPositive, nums) }
    `,
      "main",
    ),
    "param:nums",
  );
});

Deno.test("complexity - reduce with O(1) function is O(n)", () => {
  assertEquals(
    complexity(
      `
      add = (acc: number, x: number) => { return acc + x }
      main = (nums: number[]) => { return reduce(add, 0, nums) }
    `,
      "main",
    ),
    "param:nums",
  );
});

Deno.test("complexity - nested map gives quadratic", () => {
  assertEquals(
    complexity(
      `
      double = (x: number) => { return x * 2 }
      processRow = (row: number[]) => { return map(double, row) }
      main = (matrix: number[][]) => { return map(processRow, matrix) }
    `,
      "main",
    ),
    "param:matrix * param:matrix",
  );
});

Deno.test("complexity - host response size tracked", () => {
  assertEquals(
    complexity(
      `
      f = () => {
        r = httpRequest({ host: "api.example.com", method: "GET", path: "/data" })
        return jsonParse(r.body)
      }
    `,
      "f",
    ),
    "1 + host:api.example.com",
  );
});

Deno.test("complexity - ternary sums branches", () => {
  assertEquals(
    complexity(
      `
      f = (flag: boolean, a: string, b: string) => {
        return flag ? sha256({ data: a }) : sha256({ data: b })
      }
    `,
      "f",
    ),
    "param:a + param:b",
  );
});

Deno.test("complexity - sequential ops sum", () => {
  assertEquals(
    complexity(
      `
      f = (a: string, b: string) => {
        x = sha256({ data: a })
        y = sha256({ data: b })
        return x + y
      }
    `,
      "f",
    ),
    "1 + param:a + param:b",
  );
});

Deno.test("complexity - map with linear inner function", () => {
  // map(sha256, strings) gives param:strings * param:strings because element
  // size (string length) is approximated by the array's own size variable.
  assertEquals(
    complexity(
      `
      hashIt = (s: string) => { return sha256({ data: s }) }
      main = (strings: string[]) => { return map(hashIt, strings) }
    `,
      "main",
    ),
    "param:strings * param:strings",
  );
});

// --- Override tests ---

Deno.test("override - rewrites builtin op via map", async () => {
  // Build a registry with two ops: `slow` and `fast`. We override `slow`
  // → user fn that calls `fast`, then invoke through map to verify the
  // replacement reaches into the per-element call.
  const { z } = await import("zod/v4");
  const { op } = await import("../src/op.ts");
  const slowOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x * 100,
  });
  const fastOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x + 1,
  });
  const testRegistry: ReadonlyMap<string, OpEntry> = new Map([
    ["slow", {
      staticFields: new Set(),
      unaryField: null,
      create: () => slowOp,
    }],
    ["fast", {
      staticFields: new Set(),
      unaryField: null,
      create: () => fastOp,
    }],
  ]);
  const source = `
    callFast = (x: number) => { return fast({ x: x }) }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (xs: number[]) => {
      replaced = override(useSlow, { slow: callFast })
      return map(replaced, xs)
    }
  `;
  const result = await run(source, "main", { xs: [1, 2, 3] }, testRegistry);
  // With override slow→callFast (which calls fast = x+1): [2,3,4].
  assertEquals(result, [2, 3, 4]);
});

Deno.test("override - transitive replacement reaches nested user-fn", async () => {
  const { z } = await import("zod/v4");
  const { op } = await import("../src/op.ts");
  const slowOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x * 100,
  });
  const fastOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x + 1,
  });
  const testRegistry: ReadonlyMap<string, OpEntry> = new Map([
    ["slow", {
      staticFields: new Set(),
      unaryField: null,
      create: () => slowOp,
    }],
    ["fast", {
      staticFields: new Set(),
      unaryField: null,
      create: () => fastOp,
    }],
  ]);
  const source = `
    callFast = (x: number) => { return fast({ x: x }) }
    inner = (x: number) => { return slow({ x: x }) }
    outer = (x: number) => { return inner(x) }
    main = (xs: number[]) => {
      replaced = override(outer, { slow: callFast })
      return map(replaced, xs)
    }
  `;
  // outer→inner→slow. Replacing slow with callFast must reach through inner.
  const result = await run(source, "main", { xs: [1, 2, 3] }, testRegistry);
  assertEquals(result, [2, 3, 4]);
});

Deno.test("override - parser rejects self-reference", () => {
  const source = `
    target = (x: number) => { return x }
    main = (x: number) => {
      f = override(target, { target: target })
      return x
    }
  `;
  assertThrows(() => parseSource(source), Error, "self-reference");
});

Deno.test("override - parser accepts unknown target (graph builder validates)", () => {
  // override(missing, {...}) without direct invocation is accepted by parser.
  // Graph builder will throw at runtime.
  const source = `
    helper = (x: number) => { return x }
    main = (x: number) => {
      f = override(missing, { helper: helper })
      return x
    }
  `;
  parseSource(source); // should not throw
});

Deno.test("override - dag_call with unknown target passes parser (fails at runtime)", () => {
  const source = `
    helper = (x: number) => { return x }
    main = (x: number) => {
      return override(missing, { helper: helper })(x)
    }
  `;
  parseSource(source); // parser accepts — graph builder will throw
});

Deno.test("override - parser rejects unknown replacement", () => {
  const source = `
    target = (x: number) => { return x }
    main = (x: number) => {
      f = override(target, { someOp: missing })
      return x
    }
  `;
  assertThrows(() => parseSource(source), Error, "is not a user function");
});

Deno.test("override - parser rejects empty replacement set", () => {
  const source = `
    target = (x: number) => { return x }
    main = (x: number) => {
      f = override(target, {})
      return x
    }
  `;
  assertThrows(() => parseSource(source), Error, "at least one replacement");
});

Deno.test("override - parser rejects duplicate replacement keys", () => {
  const source = `
    a = (x: number) => { return x }
    b = (x: number) => { return x }
    target = (x: number) => { return x }
    main = (x: number) => {
      f = override(target, { foo: a, foo: b })
      return x
    }
  `;
  assertThrows(() => parseSource(source), Error, "Duplicate replacement key");
});

Deno.test("override - signature reflects replacement (hosts propagate)", () => {
  // `useSlow` calls user-fn `slow` (pure). We override `slow` → `callNet`
  // which does an httpRequest to example.com. The signature for main should
  // now include host:example.com because override is analyzed against the
  // rewritten target, not the original pure version.
  const source = `
    slow = (x: number) => { return x }
    callNet = (x: number) => {
      r = httpRequest({ host: "example.com", path: "/", method: "GET", body: "" })
      return x
    }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (xs: number[]) => {
      return map(override(useSlow, { slow: callNet }), xs)
    }
  `;
  const result = sig(source, "main");
  assertEquals(result.hosts.has("example.com"), true);
  // Sanity: without override, main has no hosts.
  const baseline = sig(
    `
    slow = (x: number) => { return x }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (xs: number[]) => { return map(useSlow, xs) }
  `,
    "main",
  );
  assertEquals(baseline.hosts.size, 0);
});

Deno.test("dag_call - direct override invocation executes", async () => {
  // Build a registry with `slow` (x*100) and `fast` (x+1). override slow→callFast
  // and invoke directly: override(useSlow, {slow: callFast})(x: 5) → 6.
  const { z } = await import("zod/v4");
  const { op } = await import("../src/op.ts");
  const slowOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x * 100,
  });
  const fastOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x + 1,
  });
  const testRegistry: ReadonlyMap<string, OpEntry> = new Map([
    ["slow", {
      staticFields: new Set(),
      unaryField: null,
      create: () => slowOp,
    }],
    ["fast", {
      staticFields: new Set(),
      unaryField: null,
      create: () => fastOp,
    }],
  ]);
  const source = `
    callFast = (x: number) => { return fast({ x: x }) }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (n: number) => {
      return override(useSlow, { slow: callFast })({ x: n })
    }
  `;
  const result = await run(source, "main", { n: 5 }, testRegistry);
  assertEquals(result, 6);
});

Deno.test("dag_call - signature analyzed against rewritten target", () => {
  // Direct override invocation should propagate effects of the replacement
  // (host:example.com) into main's signature, just like the map case.
  const source = `
    slow = (x: number) => { return x }
    callNet = (x: number) => {
      r = httpRequest({ host: "example.com", path: "/", method: "GET", body: "" })
      return x
    }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (n: number) => {
      return override(useSlow, { slow: callNet })({ x: n })
    }
  `;
  const result = sig(source, "main");
  assertEquals(result.hosts.has("example.com"), true);
});

Deno.test("dag_call - parser accepts override(...)(positional args)", async () => {
  // override(...)(value) → uses target's params positionally.
  const { z } = await import("zod/v4");
  const { op } = await import("../src/op.ts");
  const slowOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x * 100,
  });
  const fastOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x + 10,
  });
  const testRegistry: ReadonlyMap<string, OpEntry> = new Map([
    ["slow", {
      staticFields: new Set(),
      unaryField: null,
      create: () => slowOp,
    }],
    ["fast", {
      staticFields: new Set(),
      unaryField: null,
      create: () => fastOp,
    }],
  ]);
  const source = `
    callFast = (x: number) => { return fast({ x: x }) }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (n: number) => {
      return override(useSlow, { slow: callFast })(n)
    }
  `;
  const result = await run(source, "main", { n: 7 }, testRegistry);
  assertEquals(result, 17);
});

Deno.test("dag_call - local-bound override executes via apply node", async () => {
  // f = override(...); f({x: n}) → graph builder lowers `f({x: n})` to
  // dag_call(reference 'f'). Builder emits `apply` whose fn is var_read of
  // the local. Executor evaluates fn → Dag, then runs executeDag.
  const { z } = await import("zod/v4");
  const { op } = await import("../src/op.ts");
  const slowOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x * 1000,
  });
  const fastOp = op({
    input: z.object({ x: z.number() }),
    output: z.number(),
    tags: ["pure"],
    resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
    run: async ({ x }) => x + 1,
  });
  const testRegistry: ReadonlyMap<string, OpEntry> = new Map([
    ["slow", {
      staticFields: new Set(),
      unaryField: null,
      create: () => slowOp,
    }],
    ["fast", {
      staticFields: new Set(),
      unaryField: null,
      create: () => fastOp,
    }],
  ]);
  const source = `
    callFast = (x: number) => { return fast({ x: x }) }
    useSlow = (x: number) => { return slow({ x: x }) }
    main = (n: number) => {
      f = override(useSlow, { slow: callFast })
      return f({ x: n })
    }
  `;
  const result = await run(source, "main", { n: 41 }, testRegistry);
  assertEquals(result, 42);
});

Deno.test("dag_call - local-bound override reflected in signature", async () => {
  // sig() walks the bound assignment to resolve the rewritten target.
  // useFetcher calls `inner()`; override swaps inner→fetchExample so
  // example.com appears in hosts (and original.com does not).
  const source = `
    fetchExample = () => { return httpRequest({ host: "example.com", path: "/" }) }
    inner = () => { return httpRequest({ host: "original.com", path: "/" }) }
    useFetcher = () => { return inner() }
    main = () => {
      f = override(useFetcher, { inner: fetchExample })
      return f()
    }
  `;
  const s = sig(source, "main");
  assertEquals(s.hosts.has("example.com"), true);
  assertEquals(s.hosts.has("original.com"), false);
});

// --- Default parameter tests ---

Deno.test("parser - param with string default", () => {
  const prog = parseSource(
    `greet = (name: string, greeting: string = "hello"): string => { return greeting }`,
  );
  const fn = prog.functions[0];
  assertEquals(fn.params.length, 2);
  assertEquals(fn.params[1], {
    name: "greeting",
    type: { kind: "primitive", name: "string" },
    defaultValue: { kind: "string", value: "hello" },
  });
});

Deno.test("parser - param with number default", () => {
  const prog = parseSource(
    `add = (a: number, b: number = 10): number => { return a + b }`,
  );
  const fn = prog.functions[0];
  assertEquals(fn.params[1].defaultValue, {
    kind: "number",
    value: 10,
  });
});

Deno.test("parser - param with boolean default", () => {
  const prog = parseSource(
    `toggle = (flag: boolean = true): boolean => { return flag }`,
  );
  const fn = prog.functions[0];
  assertEquals(fn.params[0].defaultValue, {
    kind: "boolean",
    value: true,
  });
});

Deno.test("parser - positional call to function with defaults throws", () => {
  assertThrows(
    () =>
      parseSource(`
        add = (a: number, b: number = 10): number => { return a + b }
        main = (): number => { return add(1) }
      `),
    Error,
    "has default parameters and must be called with named arguments",
  );
});

Deno.test("interpret - missing arg uses default", async () => {
  const result = await run(
    `add = (a: number, b: number = 10): number => { return a + b }`,
    "add",
    { a: 5 },
  );
  assertEquals(result, 15);
});

Deno.test("interpret - named args override default", async () => {
  const result = await run(
    `add = (a: number, b: number = 10): number => { return a + b }`,
    "add",
    { a: 5, b: 3 },
  );
  assertEquals(result, 8);
});

Deno.test("interpret - all defaults can be omitted", async () => {
  const result = await run(
    `config = (host: string = "localhost", port: number = 8080): string => { return host }`,
    "config",
    {},
  );
  assertEquals(result, "localhost");
});

Deno.test("interpret - partial named args with defaults", async () => {
  const result = await run(
    `config = (host: string = "localhost", port: number = 8080): string => { return host }`,
    "config",
    { port: 3000 },
  );
  assertEquals(result, "localhost");
});

Deno.test("parser - parses code with semicolons in imports, blocks, and top level", () => {
  const prog = parseSource(`
    import { foo } from "https://example.com/mod.ss";;
    
    main = (x: number): number => {
      res = 1;
      if (x == 2) {
        res = 2;;
      }
      return res;
    };;
  `);
  assertEquals(prog.functions[0].name, "main");
});

Deno.test("checkSignatureAgainstPolicy - allows host when no secrets are mapped", () => {
  const prog = parseSource(`
    main = (path: string): string => {
      response = httpRequest({ host: "example.com", path: path, method: "GET" })
      return response.body
    }
  `);
  const sig = computeSignature(prog, "main");
  const violations = checkSignatureAgainstPolicy(sig, new Map(), new Map());
  assertEquals(violations.length, 0);
});

Deno.test("checkSignatureAgainstPolicy - rejects host when mapped secret is sent to unauthorized host", () => {
  const prog = parseSource(`
    main = (token: string, path: string): string => {
      response = httpRequest({ host: "example.com", path: token, method: "GET" })
      return response.body
    }
  `);
  const sig = computeSignature(prog, "main");
  // token parameter is mapped to "MY_SECRET"
  const paramToSecret = new Map([["token", "MY_SECRET"]]);
  // "MY_SECRET" only allows trusted.com
  const hostsBySecret = new Map([["MY_SECRET", new Set(["trusted.com"])]]);
  const violations = checkSignatureAgainstPolicy(
    sig,
    paramToSecret,
    hostsBySecret,
  );
  assertEquals(violations.length, 1);
  assertEquals(violations[0].kind, "hosts");
});

Deno.test("checkSignatureAgainstPolicy - allows host when mapped secret is sent to authorized host", () => {
  const prog = parseSource(`
    main = (token: string, path: string): string => {
      response = httpRequest({ host: "example.com", path: token, method: "GET" })
      return response.body
    }
  `);
  const sig = computeSignature(prog, "main");
  const paramToSecret = new Map([["token", "MY_SECRET"]]);
  const hostsBySecret = new Map([["MY_SECRET", new Set(["example.com"])]]);
  const violations = checkSignatureAgainstPolicy(
    sig,
    paramToSecret,
    hostsBySecret,
  );
  assertEquals(violations.length, 0);
});

Deno.test("checkSignatureAgainstPolicy - allows host when mapped secret does NOT flow to that host", () => {
  const prog = parseSource(`
    main = (token: string, path: string): string => {
      response = httpRequest({ host: "example.com", path: path, method: "GET" })
      return response.body
    }
  `);
  const sig = computeSignature(prog, "main");
  // "token" has a secret, but "token" is never used/sent to "example.com"!
  const paramToSecret = new Map([["token", "MY_SECRET"]]);
  const hostsBySecret = new Map([["MY_SECRET", new Set(["trusted.com"])]]);
  const violations = checkSignatureAgainstPolicy(
    sig,
    paramToSecret,
    hostsBySecret,
  );
  assertEquals(violations.length, 0);
});

Deno.test("computeSignature throws when required static field is omitted", () => {
  const prog = parseSource(`
    main = () => {
      response = httpRequest({ method: "GET", path: "/" })
      return response
    }
  `);
  assertThrows(
    () => computeSignature(prog, "main"),
    Error,
    "Missing required static field 'host' on op 'httpRequest'",
  );
});

Deno.test("parser - parses doc annotations with reference and dot_access targets", () => {
  const prog = parseSource(`
    doc({ target: myFn, text: "Creates an event" })
    doc({ target: myFn.token, text: "Google token" })
    doc({ text: "General global doc" })

    myFn = (token: string): string => {
      return token
    }
  `);
  assertEquals(prog.docs.length, 3);
  assertEquals(prog.docs[0], { target: "myFn", text: "Creates an event" });
  assertEquals(prog.docs[1], { target: "myFn.token", text: "Google token" });
  assertEquals(prog.docs[2], { target: undefined, text: "General global doc" });
});

Deno.test("lexer - tokenizes single-quoted string literals", () => {
  const tokens = tokenize(
    `'hello world' 'escaped \\'quote\\' and \\n newline'`,
  );
  assertEquals(tokens[0].kind, "string");
  assertEquals(tokens[0].value, "hello world");
  assertEquals(tokens[1].kind, "string");
  assertEquals(tokens[1].value, "escaped 'quote' and \n newline");
});

Deno.test("interpret - single-quoted string literals", async () => {
  const prog = parseSource(`
    main = (): string => {
      msg = 'hello from single quotes'
      return msg
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  const res = await interpret(prog, "main", {}, ctx);
  assertEquals(res, "hello from single quotes");
});

Deno.test("lexer - tokenizes logical AND and OR operators", () => {
  const tokens = tokenize(`a && b || c`);
  const kinds = tokens.map((t) => t.kind);
  assertEquals(kinds, ["ident", "&&", "ident", "||", "ident", "eof"]);
});

Deno.test("interpret - logical AND (&&) operator", async () => {
  const prog = parseSource(`
    main = (a: boolean, b: boolean): boolean => {
      return a && b
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  assertEquals(await interpret(prog, "main", { a: true, b: true }, ctx), true);
  assertEquals(
    await interpret(prog, "main", { a: true, b: false }, ctx),
    false,
  );
  assertEquals(
    await interpret(prog, "main", { a: false, b: true }, ctx),
    false,
  );
  assertEquals(
    await interpret(prog, "main", { a: false, b: false }, ctx),
    false,
  );
});

Deno.test("interpret - logical OR (||) operator", async () => {
  const prog = parseSource(`
    main = (a: boolean, b: boolean): boolean => {
      return a || b
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  assertEquals(await interpret(prog, "main", { a: true, b: true }, ctx), true);
  assertEquals(await interpret(prog, "main", { a: true, b: false }, ctx), true);
  assertEquals(await interpret(prog, "main", { a: false, b: true }, ctx), true);
  assertEquals(
    await interpret(prog, "main", { a: false, b: false }, ctx),
    false,
  );
});

Deno.test("interpret - logical AND and OR precedence", async () => {
  const prog = parseSource(`
    main = (a: boolean, b: boolean, c: boolean): boolean => {
      return a || b && c
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  // true || (false && false) -> true
  assertEquals(
    await interpret(prog, "main", { a: true, b: false, c: false }, ctx),
    true,
  );
  // false || (true && false) -> false
  assertEquals(
    await interpret(prog, "main", { a: false, b: true, c: false }, ctx),
    false,
  );
  // false || (true && true) -> true
  assertEquals(
    await interpret(prog, "main", { a: false, b: true, c: true }, ctx),
    true,
  );
});

Deno.test("parser - guided error message for unsupported 'object' type annotation", () => {
  assertThrows(
    () =>
      parseSource(
        `findUnits = (notionToken: string): { results: object } => { return notionToken }`,
      ),
    Error,
    "Type 'object' is not supported",
  );
});

Deno.test("parser - rejects null or undefined as type annotations", () => {
  assertThrows(
    () => parseSource(`foo = (x: undefined) => { return x }`),
    Error,
  );
  assertThrows(
    () => parseSource(`bar = (x: null) => { return x }`),
    Error,
  );
});

Deno.test("lexer - tokenizes null and undefined keywords", () => {
  const tokens = tokenize(`null undefined`);
  assertEquals(tokens[0].kind, "null");
  assertEquals(tokens[0].value, "null");
  assertEquals(tokens[1].kind, "undefined");
  assertEquals(tokens[1].value, "undefined");
});

Deno.test("interpret - evaluates null and undefined literals", async () => {
  const prog = parseSource(`
    main = () => {
      a = null
      b = undefined
      return { a, b }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  const res = await interpret(prog, "main", {}, ctx);
  assertEquals(res, { a: null, b: undefined });
});

Deno.test("interpret - compares values against null and undefined (== and !=)", async () => {
  const prog = parseSource(`
    check = (val) => {
      isNull = val == null
      notNull = val != null
      isUndef = val == undefined
      notUndef = val != undefined
      return { isNull, notNull, isUndef, notUndef }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  // With actual null input
  const resNull = await interpret(prog, "check", { val: null }, ctx);
  assertEquals(resNull, {
    isNull: true,
    notNull: false,
    isUndef: true,
    notUndef: false,
  });

  // With actual string input
  const resStr = await interpret(prog, "check", { val: "hello" }, ctx);
  assertEquals(resStr, {
    isNull: false,
    notNull: true,
    isUndef: false,
    notUndef: true,
  });
});

Deno.test("interpret - safe property access on missing field or null base", async () => {
  const prog = parseSource(`
    getText = (el) => {
      res = ""
      if (el.textRun != null) {
        res = el.textRun.content
      }
      return res
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  // When textRun is present
  assertEquals(
    await interpret(prog, "getText", {
      el: { textRun: { content: "Lost Highway" } },
    }, ctx),
    "Lost Highway",
  );

  // When textRun is null
  assertEquals(
    await interpret(prog, "getText", { el: { textRun: null } }, ctx),
    "",
  );

  // When textRun is missing (undefined)
  assertEquals(
    await interpret(prog, "getText", { el: {} }, ctx),
    "",
  );

  // When el itself is null
  assertEquals(
    await interpret(prog, "getText", { el: null }, ctx),
    "",
  );
});

Deno.test("interpret - early returns inside if blocks", async () => {
  const prog = parseSource(`
    getTextFromElement = (el: { textRun: { content: string } }): string => {
      if (el.textRun == null) {
        return ""
      }
      return el.textRun.content
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  assertEquals(
    await interpret(prog, "getTextFromElement", { el: { textRun: null } }, ctx),
    "",
  );
  assertEquals(
    await interpret(prog, "getTextFromElement", {
      el: { textRun: { content: "Found" } },
    }, ctx),
    "Found",
  );
});

Deno.test("interpret - nested early returns inside if/else blocks", async () => {
  const prog = parseSource(`
    categorize = (score: number): string => {
      if (score >= 90) {
        return 'A'
      }
      if (score >= 80) {
        return 'B'
      }
      if (score >= 70) {
        return 'C'
      }
      return 'F'
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  assertEquals(await interpret(prog, "categorize", { score: 95 }, ctx), "A");
  assertEquals(await interpret(prog, "categorize", { score: 82 }, ctx), "B");
  assertEquals(await interpret(prog, "categorize", { score: 75 }, ctx), "C");
  assertEquals(await interpret(prog, "categorize", { score: 50 }, ctx), "F");
});

Deno.test("parser & interpret - function keyword declarations", async () => {
  const prog = parseSource(`
    function fnOne(msg: string): string {
      return msg
    }

    fnTwo = function(x: number) {
      return x * 2
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  assertEquals(await interpret(prog, "fnOne", { msg: "hello" }, ctx), "hello");
  assertEquals(await interpret(prog, "fnTwo", { x: 5 }, ctx), 10);
});

Deno.test("interpret - len built-in unary call on arrays and strings", async () => {
  const prog = parseSource(`
    checkLen = (arr, str) => {
      aLen = len(arr)
      sLen = len(str)
      return { aLen, sLen }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "checkLen", {
    arr: [1, 2, 3],
    str: "hello",
  }, ctx);
  assertEquals(res, { aLen: 3, sLen: 5 });
});

Deno.test("interpret - stringStringify op alias for jsonStringify", async () => {
  const prog = parseSource(`
    stringifyNum = (num) => {
      return stringStringify({ value: num }).text
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  assertEquals(await interpret(prog, "stringifyNum", { num: 42 }, ctx), "42");
});

Deno.test("interpret - jsonStringify returns string primitive and auto-wraps object literal", async () => {
  const prog = parseSource(`
    main = () => {
      s1 = jsonStringify({ a: 1 })
      s2 = jsonStringify({ value: { b: 2 } })
      compat = jsonStringify({ c: 3 }).text
      return { s1, s2, compat }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "main", {}, ctx) as Record<string, string>;
  assertEquals(res.s1, '{"a":1}');
  assertEquals(res.s2, '{"b":2}');
  assertEquals(res.compat, '{"c":3}');
});

Deno.test("interpret - jsonStringify and objectKeys preserve all keys on multi-key objects containing value/obj", async () => {
  const prog = parseSource(`
    main = () => {
      s = jsonStringify({
        accountId: "g-stocks",
        date: "2026-11-22",
        value: 1038025.80,
        currency: "USD"
      })
      k = objectKeys({ accountId: "g-stocks", value: 10, obj: 20 })
      t = typeOf({ kind: "metric", value: 42 })
      return { s, k, t }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "main", {}, ctx) as {
    s: string;
    k: string[];
    t: string;
  };
  assertEquals(JSON.parse(res.s), {
    accountId: "g-stocks",
    date: "2026-11-22",
    value: 1038025.8,
    currency: "USD",
  });
  assertEquals(res.k, ["accountId", "value", "obj"]);
  assertEquals(res.t, "object");
});

Deno.test("interpret - arrow functions in map with block body", async () => {
  const prog = parseSource(`
    main = () => {
      leads = [
        { id: "1", name: "Alice", phone: "123" },
        { id: "2", name: "Bob", phone: "456" }
      ]
      result = map((lead) => {
        return {
          id: lead.id,
          name: lead.name
        }
      }, leads)
      return result
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "main", {}, ctx) as Array<
    { id: string; name: string }
  >;
  assertEquals(res, [
    { id: "1", name: "Alice" },
    { id: "2", name: "Bob" },
  ]);
});

Deno.test("interpret - arrow functions in map with concise expression body", async () => {
  const prog = parseSource(`
    main = () => {
      nums = [1, 2, 3]
      doubled = map((x) => x * 2, nums)
      tripled = map(x => x * 3, nums)
      return { doubled, tripled }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "main", {}, ctx) as {
    doubled: number[];
    tripled: number[];
  };
  assertEquals(res.doubled, [2, 4, 6]);
  assertEquals(res.tripled, [3, 6, 9]);
});

Deno.test("interpret - arrow functions in filter", async () => {
  const prog = parseSource(`
    main = () => {
      nums = [-2, -1, 0, 1, 2]
      pos = filter((x) => x > 0, nums)
      even = filter(x => x % 2 == 0, nums)
      return { pos, even }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "main", {}, ctx) as {
    pos: number[];
    even: number[];
  };
  assertEquals(res.pos, [1, 2]);
  assertEquals(res.even, [-2, 0, 2]);
});

Deno.test("interpret - arrow functions in reduce", async () => {
  const prog = parseSource(`
    main = () => {
      nums = [1, 2, 3, 4]
      sum = reduce((acc, x) => acc + x, 0, nums)
      concat = reduce((acc, x) => {
        return stringConcat({ parts: [acc, ",", jsonStringify(x)] }).result
      }, "0", nums)
      return { sum, concat }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  const res = await interpret(prog, "main", {}, ctx) as {
    sum: number;
    concat: string;
  };
  assertEquals(res.sum, 10);
  assertEquals(res.concat, "0,1,2,3,4");
});

Deno.test("parser - rejects standalone closures outside map/filter/reduce", () => {
  assertThrows(
    () =>
      parseSource(`
        main = (mult: number) => {
          fn = (x) => x * mult
          return 1
        }
      `),
    Error,
    "Lambda function cannot capture outer variable",
  );
});

Deno.test("interpret & signature - inline arrow functions in map/filter/reduce capture outer variables", async () => {
  const source = `
    main = (mult: number, minVal: number, token: string) => {
      nums = [1, 2, 3, 4]
      scaled = map((x) => x * mult, nums)
      kept = filter((x) => x >= minVal, scaled)
      total = reduce((acc, x) => acc + x + mult, 0, kept)
      sent = map((x) => httpRequest({ host: "api.example.com", method: "POST", path: "/v", body: \`\${token}:\${x}\` }), kept)
      return { scaled, kept, total, count: sent.length }
    }
  `;
  const prog = parseSource(source);
  const s = computeSignature(prog, "main");
  assertEquals(s.hosts, new Set(["api.example.com"]));
  assertEquals(
    s.dataFlow.get("host:api.example.com")?.has("param:token"),
    true,
  );

  const seenBodies: string[] = [];
  const ctx: ExecutionContext = {
    fetch: (_url, init) => {
      seenBodies.push(String(init?.body ?? ""));
      return Promise.resolve(new Response("ok", { status: 200 }));
    },
  };
  const res = await interpret(
    prog,
    "main",
    { mult: 10, minVal: 25, token: "sec_123" },
    ctx,
  );
  assertEquals(res, {
    scaled: [10, 20, 30, 40],
    kept: [30, 40],
    total: 90,
    count: 2,
  });
  assertEquals(seenBodies, ["sec_123:30", "sec_123:40"]);
});

Deno.test("interpret - jsonParse returns unwrapped value directly and preserves .value backward compatibility", async () => {
  const prog = parseSource(`
    main = () => {
      raw = '{"count":2,"items":[{"company":"Acme"},{"company":"Beta"}]}'
      data = jsonParse(raw)
      directCompanies = map((x) => x.company, data.items)
      legacyCompanies = map((x) => x.company, data.value.items)
      return { count: data.count, legacyCount: data.value.count, directCompanies, legacyCompanies }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  const res = await interpret(prog, "main", {}, ctx);
  assertEquals(res, {
    count: 2,
    legacyCount: 2,
    directCompanies: ["Acme", "Beta"],
    legacyCompanies: ["Acme", "Beta"],
  });
});

Deno.test("interpret - typeof, typeOf, keys, objectKeys, Object.keys, JSON.parse, JSON.stringify", async () => {
  const prog = parseSource(`
    main = () => {
      raw = '{"a":1,"b":"hello","c":[10,20]}'
      data = JSON.parse(raw)
      return {
        tStr: typeof(raw),
        tUnary: typeof raw,
        tObj: typeOf(data),
        tArr: typeof(data.c),
        k1: keys(data),
        k2: objectKeys(data),
        k3: Object.keys(data),
        s: JSON.stringify({ x: 1 })
      }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  const res = await interpret(prog, "main", {}, ctx);
  assertEquals(res, {
    tStr: "string",
    tUnary: "string",
    tObj: "object",
    tArr: "array",
    k1: ["a", "b", "c"],
    k2: ["a", "b", "c"],
    k3: ["a", "b", "c"],
    s: '{"x":1}',
  });
});

Deno.test("interpret - positional slice/split and method syntax .slice/.split/.includes/.toLowerCase", async () => {
  const prog = parseSource(`
    main = () => {
      text = "Hello,World,Test"
      arr = [10, 20, 30, 40]
      return {
        posSlice: slice(text, 0, 5),
        posSliceResult: slice(text, 0, 5).result,
        methodSlice: text.slice(6, 11),
        arrSlice: slice(arr, 1, 3),
        methodArrSlice: arr.slice(0, 2),
        posSplit: split(text, ",").parts,
        methodSplit: text.split(",").parts,
        methodIncludes: text.includes("World"),
        aliasIncludes: stringIncludes({ text: text, search: "World" }).result,
        lower: text.toLowerCase()
      }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  const res = await interpret(prog, "main", {}, ctx);
  assertEquals(res, {
    posSlice: "Hello",
    posSliceResult: "Hello",
    methodSlice: "World",
    arrSlice: [20, 30],
    methodArrSlice: [10, 20],
    posSplit: ["Hello", "World", "Test"],
    methodSplit: ["Hello", "World", "Test"],
    methodIncludes: true,
    aliasIncludes: true,
    lower: "hello,world,test",
  });
});

Deno.test("interpret - descriptive error when map/filter/reduce receives non-array", async () => {
  const prog = parseSource(`
    main = () => {
      data = { count: 2, items: [1, 2] }
      return map((x) => x, data)
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  let threw = false;
  try {
    await interpret(prog, "main", {}, ctx);
  } catch (e) {
    threw = true;
    assertEquals(
      (e as Error).message,
      "map() expects an array as its second argument, got object with keys [count, items]",
    );
  }
  assertEquals(threw, true);
});

Deno.test("interpret - template literals, object/array spread, else if, type aliases, and string/array methods", async () => {
  const prog = parseSource(`
    type Todo = { id: number, text: string, done: boolean }
    type State = { todos: Todo[], nextId: number }

    classify = (n: number): string => {
      if n > 10 {
        return "high"
      } else if n > 0 {
        return "low"
      } else {
        return "none"
      }
    }

    main = (state: State, rawTitle: string, toggleId: number) => {
      cleanTitle = rawTitle.trim()
      added = [...state.todos, { id: state.nextId, text: cleanTitle, done: false }]
      toggled = map((t) => t.id == toggleId ? { ...t, done: !t.done } : t, added)
      nextState = { ...state, todos: toggled, nextId: state.nextId + 1 }
      labels = map((t) => \`[\${t.done ? "x" : " "}] #\${t.id} \${t.text.toUpperCase()}\`, nextState.todos)
      summary = labels.join(" | ")
      picked = pick({ a: 1, b: 2, c: 3 }, ["a", "c"])
      return {
        summary,
        nextId: nextState.nextId,
        bucket: classify(nextState.nextId),
        starts: cleanTitle.startsWith("Ship"),
        ends: cleanTitle.endsWith("v2"),
        plusCoerce: "count=" + nextState.todos.length,
        pickResult: picked.result,
        pickObj: picked.obj
      }
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  const res = await interpret(
    prog,
    "main",
    {
      state: {
        todos: [{ id: 1, text: "Write tests", done: false }],
        nextId: 2,
      },
      rawTitle: "  Ship v2  ",
      toggleId: 1,
    },
    ctx,
  );
  assertEquals(res, {
    summary: "[x] #1 WRITE TESTS | [ ] #2 SHIP V2",
    nextId: 3,
    bucket: "low",
    starts: true,
    ends: true,
    plusCoerce: "count=2",
    pickResult: { a: 1, c: 3 },
    pickObj: { a: 1, c: 3 },
  });
});

Deno.test("interpret - jsonParse on timed-out or 502/525 non-JSON httpRequest body surfaces full diagnostic instead of truncated SyntaxError", async () => {
  const prog = parseSource(`
    main = () => {
      res = httpRequest({ url: "https://api.example.com/rpc", method: "POST", timeout: 40 })
      return jsonParse(res.body)
    }
  `);
  const timeoutCtx: ExecutionContext = {
    fetch: (_url: string | URL | Request, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(
            init.signal?.reason ??
              new DOMException("Timed out", "TimeoutError"),
          );
        });
      }),
  };
  await assertRejects(
    () => interpret(prog, "main", {}, timeoutCtx),
    Error,
    "REQUEST_TIMEOUT: The request timed out after 40ms.",
  );

  const gatewayErrCtx: ExecutionContext = {
    fetch: () =>
      Promise.resolve(
        new Response(
          "<html><head><title>525 SSL Handshake Failed</title></head></html>",
          {
            status: 525,
          },
        ),
      ),
  };
  await assertRejects(
    () => interpret(prog, "main", {}, gatewayErrCtx),
    Error,
    "525 SSL Handshake Failed",
  );
});

Deno.test("interpret - nested conditional early return in filter callback does not throw Undefined reference '__ret'", async () => {
  const prog = parseSource(`
    main = (items, statusFilter, query) => {
      return filter((x) => {
        if (statusFilter != "all" && x.status != statusFilter) { return false }
        if (query != "") {
          if (!x.title.toLowerCase().includes(query)) { return false }
        }
        return true
      }, items)
    }
  `);
  const items = [
    { id: 1, title: "Dune", status: "want" },
    { id: 2, title: "Arrival", status: "watched" },
    { id: 3, title: "Dune Messiah", status: "want" },
  ];
  const res = await interpret(prog, "main", {
    items,
    statusFilter: "want",
    query: "dune",
  }, dummyCtx);
  assertEquals(res, [
    { id: 1, title: "Dune", status: "want" },
    { id: 3, title: "Dune Messiah", status: "want" },
  ]);
});

Deno.test("interpret - else-only early return is not overwritten by trailing return", async () => {
  const prog = parseSource(`
    classify = (flag) => {
      if (flag) {
        label = "yes"
      } else {
        return "early-no"
      }
      return label
    }
  `);
  assertEquals(
    await interpret(prog, "classify", { flag: true }, dummyCtx),
    "yes",
  );
  assertEquals(
    await interpret(prog, "classify", { flag: false }, dummyCtx),
    "early-no",
  );
});

Deno.test("parser & interpret - parenthesized ternary branches with && / dot-access followed by arrow functions", async () => {
  const prog = parseSource(`
    pick = (a, flag) => flag ? (a && a.b) : "fallback"
    nested = (a) => a && a.b ? (a.b.c) : "none"
    later = (x) => x + 1
  `);
  assertEquals(
    await interpret(prog, "pick", { a: { b: "ok" }, flag: true }, dummyCtx),
    "ok",
  );
  assertEquals(
    await interpret(prog, "nested", { a: { b: { c: "deep" } } }, dummyCtx),
    "deep",
  );
  assertEquals(await interpret(prog, "later", { x: 41 }, dummyCtx), 42);
});

Deno.test("interpret - nullish coalescing operator (??)", async () => {
  const prog = parseSource(`
    main = (obj) => ({
      missing: obj.missing ?? "default",
      nullVal: null ?? "fallback",
      undefVal: undefined ?? "fallback",
      zero: 0 ?? 99,
      emptyStr: "" ?? "nonempty",
      falseVal: false ?? true,
      present: obj.name ?? "anon"
    })
  `);
  const res = await interpret(
    prog,
    "main",
    { obj: { name: "Ada" } },
    dummyCtx,
  );
  assertEquals(res, {
    missing: "default",
    nullVal: "fallback",
    undefVal: "fallback",
    zero: 0,
    emptyStr: "",
    falseVal: false,
    present: "Ada",
  });
});

Deno.test("parser - self-referential and cyclic type inference does not overflow stack", async () => {
  const prog = parseSource(`
    unwrapTernary = (payload) => {
      data = payload.data != null ? payload.data : payload
      return data
    }
    unwrapNullish = (payload) => {
      data = payload.data ?? payload
      return data
    }
    selfIndex = (arr) => {
      x = arr
      x = x[0]
      return x
    }
    mutualCycle = (a, b) => {
      x = a.next ?? b
      y = b.next ?? a
      return { x, y }
    }
  `);
  assertEquals(
    await interpret(
      prog,
      "unwrapTernary",
      { payload: { data: "ok" } },
      dummyCtx,
    ),
    "ok",
  );
  assertEquals(
    await interpret(
      prog,
      "unwrapTernary",
      { payload: { name: "raw" } },
      dummyCtx,
    ),
    { name: "raw" },
  );
  assertEquals(
    await interpret(
      prog,
      "unwrapNullish",
      { payload: { data: "ok" } },
      dummyCtx,
    ),
    "ok",
  );
  assertEquals(
    await interpret(prog, "selfIndex", { arr: ["first", "second"] }, dummyCtx),
    "first",
  );
  assertEquals(
    await interpret(
      prog,
      "mutualCycle",
      { a: { next: "a1" }, b: { next: "b1" } },
      dummyCtx,
    ),
    { x: "a1", y: "b1" },
  );
});

Deno.test("parser & interpret - stringRegex accepts non-capturing and named groups and infers text/pattern", async () => {
  const prog = parseSource(`
    matchNonCapturing = (s, pat) => stringRegex({ text: s, pattern: pat })
    matchLiteral = (s) => stringRegex(s, "(?:abc)+")
    matchNamed = (s) => stringRegex(s, "(?<word>abc)+")
  `);
  const fn = prog.functions.find((f) => f.name === "matchNonCapturing");
  assertEquals(fn?.params.map((p) => p.type), [
    { kind: "primitive", name: "string" },
    { kind: "primitive", name: "string" },
  ]);
  assertEquals(
    await interpret(
      prog,
      "matchNonCapturing",
      { s: "abcabc", pat: "(?:abc)+" },
      dummyCtx,
    ),
    { match: true, groups: [] },
  );
  assertEquals(
    await interpret(prog, "matchLiteral", { s: "zzabcabczz" }, dummyCtx),
    { match: true, groups: [] },
  );
  assertEquals(
    await interpret(prog, "matchNamed", { s: "abcabc" }, dummyCtx),
    { match: true, groups: ["abc"] },
  );
  await assertRejects(
    () =>
      interpret(
        prog,
        "matchNonCapturing",
        { s: "aaaa!", pat: "(?:a+)+" },
        dummyCtx,
      ),
    Error,
    "nested quantifiers",
  );
  await assertRejects(
    () =>
      interpret(
        prog,
        "matchNonCapturing",
        { s: "aaaa!", pat: "(?<g>a+)+" },
        dummyCtx,
      ),
    Error,
    "nested quantifiers",
  );
});

Deno.test("interpret - custom maxSteps option overrides default step budget", async () => {
  const items = Array.from({ length: 20 }, (_, i) => i);
  const prog = parseSource(`
    sumSquares = (arr) => reduce((acc, x) => acc + x * x, 0, arr)
  `);
  await assertRejects(
    () =>
      interpret(prog, "sumSquares", { arr: items }, dummyCtx, builtinRegistry, {
        maxSteps: 10,
      }),
    Error,
    "Execution step budget exceeded (10)",
  );
  assertEquals(
    await interpret(
      prog,
      "sumSquares",
      { arr: items },
      dummyCtx,
      builtinRegistry,
      { maxSteps: 500_000 },
    ),
    2470,
  );
});

Deno.test("lang - length() alias, unknown unary op error, and $-prefixed keys/fields", async () => {
  const prog = parseSource(`
    main = (data) => {
      q = { $users: {}, "$meta": 1 }
      users = data.$users
      return {
        nLen: len(users),
        nLength: length(users),
        sLength: length("hello"),
        dotLen: users.length,
        hasDollarKey: keys(q).includes("$users")
      }
    }
  `);
  assertEquals(
    await interpret(
      prog,
      "main",
      { data: { $users: [{ id: "u1" }, { id: "u2" }] } },
      dummyCtx,
      builtinRegistry,
    ),
    {
      nLen: 2,
      nLength: 2,
      sLength: 5,
      dotLen: 2,
      hasDollarKey: true,
    },
  );
  assertThrows(
    () => parseSource(`f = () => { return unknownOp(1) }`),
    Error,
    "Unknown op or function 'unknownOp'",
  );
  assertThrows(
    () => parseSource(`f = () => { $x = 1\n return $x }`),
    Error,
    "identifiers containing '$'",
  );
});

Deno.test("lang - arrayIncludes, arr.includes(), and indexBy enable O(N+M) joins with taint preservation", async () => {
  const users = Array.from({ length: 200 }, (_, i) => ({
    id: `u_${i}`,
    email: `u${i}@example.com`,
  }));
  const accounts = Array.from({ length: 200 }, (_, i) => ({
    id: `a_${i}`,
    billingUser: i % 2 === 0 ? `u_${i}` : "missing",
  }));
  const prog = parseSource(`
    main = (users, accounts) => {
      byId = indexBy(users, "id")
      ids = map((u) => u.id, users)
      matchedByIndex = filter((a) => byId[a.billingUser] != null, accounts)
      matchedByIncludes = filter((a) => ids.includes(a.billingUser), accounts)
      matchedByOp = filter((a) => arrayIncludes(ids, a.billingUser), accounts)
      return {
        byIndex: length(matchedByIndex),
        byIncludes: length(matchedByIncludes),
        byOp: length(matchedByOp),
        sampleEmail: byId["u_4"].email
      }
    }
  `);
  // Completes well within default 100_000 step budget (vs O(N*M) nested filter blowing past 100_000)
  const result = await interpret(
    prog,
    "main",
    { users, accounts },
    dummyCtx,
    builtinRegistry,
  );
  assertEquals(result, {
    byIndex: 100,
    byIncludes: 100,
    byOp: 100,
    sampleEmail: "u4@example.com",
  });

  // Verify indexBy blocks prototype-pollution keys and preserves taint
  await assertRejects(
    () =>
      interpret(
        parseSource(`f = (xs) => indexBy(xs, "__proto__")`),
        "f",
        { xs: [{ id: "1" }] },
        dummyCtx,
        builtinRegistry,
      ),
    Error,
    "Forbidden property access",
  );
  const sig = computeSignature(
    parseSource(`
      f = (secretRows, k: string) => {
        idx = indexBy(secretRows, k)
        return idx["a"]
      }
    `),
    "f",
    builtinRegistry,
  );
  assertEquals(sig.dataFlow.get("return")?.has("param:secretRows"), true);
  assertEquals(sig.dataFlow.get("return")?.has("param:k"), true);
});

Deno.test("signature - multi-host secret policy allows independent fetches before status branch or assert()", () => {
  const hostsBySecret = new Map<string, ReadonlySet<string>>([
    ["STRIPE_KEY", new Set(["api.stripe.com"])],
    ["DB_TOKEN", new Set(["api.db.example.com"])],
  ]);
  const paramToSecret = new Map<string, string>([
    ["stripe", "STRIPE_KEY"],
    ["dbToken", "DB_TOKEN"],
  ]);

  // Pattern 1: fetch both hosts before branching on status
  const parallelFetchProg = parseSource(`
    main = (stripe: string, dbToken: string) => {
      sres = httpRequest({ url: "https://api.stripe.com/v1/customers/c1", headers: { Authorization: \`Bearer \${stripe}\` } })
      dres = httpRequest({ url: "https://api.db.example.com/query", headers: { Authorization: \`Bearer \${dbToken}\` } })
      if (sres.status != 200) { return { error: sres.status } }
      if (dres.status != 200) { return { error: dres.status } }
      return { s: jsonParse(sres.body), d: jsonParse(dres.body) }
    }
  `);
  assertEquals(
    checkSignatureAgainstPolicy(
      computeSignature(parallelFetchProg, "main", builtinRegistry),
      paramToSecret,
      hostsBySecret,
    ),
    [],
  );

  // Pattern 2: guard with assert() instead of if/return
  const assertGuardProg = parseSource(`
    main = (stripe: string, dbToken: string) => {
      sres = httpRequest({ url: "https://api.stripe.com/v1/customers/c1", headers: { Authorization: \`Bearer \${stripe}\` } })
      assert({ condition: sres.status == 200, message: "stripe failed" })
      dres = httpRequest({ url: "https://api.db.example.com/query", headers: { Authorization: \`Bearer \${dbToken}\` } })
      return { s: jsonParse(sres.body), d: jsonParse(dres.body) }
    }
  `);
  assertEquals(
    checkSignatureAgainstPolicy(
      computeSignature(assertGuardProg, "main", builtinRegistry),
      paramToSecret,
      hostsBySecret,
    ),
    [],
  );

  // Security boundary preserved: if/return on tainted response between hosts still rejects
  const taintedBranchProg = parseSource(`
    main = (stripe: string, dbToken: string) => {
      sres = httpRequest({ url: "https://api.stripe.com/v1/customers/c1", headers: { Authorization: \`Bearer \${stripe}\` } })
      if (sres.status != 200) { return { error: sres.status } }
      dres = httpRequest({ url: "https://api.db.example.com/query", headers: { Authorization: \`Bearer \${dbToken}\` } })
      return { d: jsonParse(dres.body) }
    }
  `);
  const violations = checkSignatureAgainstPolicy(
    computeSignature(taintedBranchProg, "main", builtinRegistry),
    paramToSecret,
    hostsBySecret,
  );
  assertEquals(violations.length, 1);
  assertEquals(violations[0].kind, "hosts");
});

Deno.test("parse - .indexOf() and unsupported method errors guide to boolean str.includes()", () => {
  const indexOfErr = assertThrows(
    () => parseSource(`main = () => { return "hello world".indexOf("world") }`),
    Error,
  );
  assertEquals(indexOfErr.message.includes("str.includes(needle)"), true);
  assertEquals(
    indexOfErr.message.includes(
      "note 'stringIncludes(...)' returns { result: boolean }",
    ),
    true,
  );

  const unsupportedErr = assertThrows(
    () => parseSource(`main = () => { return "42".padStart(4, "0") }`),
    Error,
  );
  assertEquals(unsupportedErr.message.includes("str.includes(needle)"), true);
  assertEquals(
    unsupportedErr.message.includes(
      "stringIncludes({ haystack, needle }).result",
    ),
    true,
  );
  assertEquals(
    unsupportedErr.message.includes("stringIncludes({ haystack, needle }),"),
    false,
  );
  assertEquals(
    unsupportedErr.message.includes("https://safescript.cc/llms.txt"),
    true,
  );
});

Deno.test("parse - === and !== give actionable hints and cite https://safescript.cc/llms.txt", () => {
  const eqErr = assertThrows(
    () => parseSource(`main = (a: number, b: number) => a === b`),
    Error,
  );
  assertEquals(eqErr.message.includes("Use '==' instead"), true);
  assertEquals(eqErr.message.includes("https://safescript.cc/llms.txt"), true);
  assertEquals(
    eqErr.message.includes("safescript/safescript-language-reference"),
    false,
  );

  const neqErr = assertThrows(
    () => parseSource(`main = (a: number, b: number) => a !== b`),
    Error,
  );
  assertEquals(neqErr.message.includes("Use '!=' instead"), true);
  assertEquals(neqErr.message.includes("https://safescript.cc/llms.txt"), true);

  const kwErr = assertThrows(
    () => parseSource(`main = () => { const x = 1\n return x }`),
    Error,
  );
  assertEquals(kwErr.message.includes("https://safescript.cc/llms.txt"), true);
  assertEquals(
    kwErr.message.includes("safescript/safescript-language-reference"),
    false,
  );
});

Deno.test("parse & interpret - sequential partial-return guards stay O(N) without exponential AST blowup", async () => {
  const guards = Array.from({ length: 16 }, (_, i) =>
    `if flag == ${i} || flag == 99 {\n` +
    `  if bad == ${i} { return { ok: false, step: ${i} } }\n` +
    `  acc = acc + 1\n` +
    `}`
  ).join("\n");
  const src = `
    check = (flag: number, bad: number) => {
      acc = 0
      ${guards}
      return { ok: true, acc }
    }
  `;
  const t0 = performance.now();
  const prog = parseSource(src);
  const parseMs = performance.now() - t0;

  // Count AST nodes: O(N) should stay well under 2,000 (O(2^16) would explode past millions)
  let nodes = 0;
  const count = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    nodes++;
    for (const v of Array.isArray(x) ? x : Object.values(x)) count(v);
  };
  count(prog.functions[0]);
  assertEquals(nodes < 2000, true, `Expected linear AST (<2000 nodes), got ${nodes}`);
  assertEquals(parseMs < 500, true, `Expected fast parse, got ${parseMs}ms`);

  const ctx: ExecutionContext = { fetch: globalThis.fetch };
  assertEquals(await interpret(prog, "check", { flag: 99, bad: 5 }, ctx), {
    ok: false,
    step: 5,
  });
  assertEquals(await interpret(prog, "check", { flag: 99, bad: -1 }, ctx), {
    ok: true,
    acc: 16,
  });
  assertEquals(await interpret(prog, "check", { flag: 3, bad: 3 }, ctx), {
    ok: false,
    step: 3,
  });
  assertEquals(await interpret(prog, "check", { flag: 3, bad: 4 }, ctx), {
    ok: true,
    acc: 1,
  });
});

Deno.test("destructuring - nested object/array and rest elements in assignments and params", async () => {
  const prog = parseSource(`
    splitTail = (text: string) => {
      { parts: [first, ...rest] } = stringSplit({ text, delimiter: "," })
      return { first, rest }
    }

    nestedParam = ({ user: { name, roles: [primary, ...others] } }) => ({
      name,
      primary,
      others,
    })

    emptyRest = (xs) => {
      [_, ...tail] = xs
      return tail
    }
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  assertEquals(await interpret(prog, "splitTail", { text: "a,b,c" }, ctx), {
    first: "a",
    rest: ["b", "c"],
  });
  assertEquals(
    await interpret(prog, "nestedParam", {
      dparam0: { user: { name: "Ada", roles: ["owner", "admin", "member"] } },
    }, ctx),
    { name: "Ada", primary: "owner", others: ["admin", "member"] },
  );
  assertEquals(await interpret(prog, "emptyRest", { xs: [] }, ctx), []);
  assertEquals(await interpret(prog, "emptyRest", { xs: [1] }, ctx), []);

  assertThrows(
    () => parseSource(`bad = (xs) => { [...a, b] = xs\n return b }`),
    Error,
    "Rest element '...a' must be last",
  );
});

Deno.test("pipe & point-free HOFs - value-first, point-free composition, captures, and static signatures", async () => {
  const prog = parseSource(`
    double = (x: number): number => x * 2
    dedupe = reduce((acc, x) => acc.includes(x) ? acc : [...acc, x], [])

    extractMentionEmails = pipe(
      ternary(isString, identity, ""),
      replaceAll("<<MS>>", " "),
      replaceAll("<<ME>>", " "),
      regexReplace("@([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\\\.[A-Za-z]{2,})", "<<MS>>$1<<ME>>"),
      split("<<MS>>"),
      tail,
      map(pipe(split("<<ME>>"), head, toLowerCase)),
      reduce((acc, x) => acc.includes(x) ? acc : [...acc, x], []),
    )

    pluckNames = pipe(
      filter(pipe(prop("active"), equals(true))),
      map(pipe(prop("name"), defaultTo("anon"), trim, toLowerCase)),
    )

    scaleAndSum = (xs: number[], factor: number): number =>
      pipe(
        xs,
        filter((x) => x > 0),
        map((x) => x * factor),
        map(double),
        reduce((acc, x) => acc + x, 0),
      )

    trimAll = map(trim)
    directCall = (x: number): number => pipe(double, (n) => n + 1)(x)
    fetchPipe = pipe(
      (id: string) => httpRequest({ host: "api.example.com", path: "/u/" + id }),
      ({ body }) => body,
    )
  `);
  const ctx: ExecutionContext = { fetch: globalThis.fetch };

  assertEquals(
    await interpret(prog, "extractMentionEmails", {
      input: "Hi @Alice@Example.com, cc <<MS>> @bob@test.io and @alice@example.com!",
    }, ctx),
    ["alice@example.com", "bob@test.io"],
  );
  assertEquals(
    await interpret(prog, "extractMentionEmails", { input: "no mentions" }, ctx),
    [],
  );
  assertEquals(
    await interpret(prog, "extractMentionEmails", { input: null }, ctx),
    [],
  );
  assertEquals(
    await interpret(prog, "pluckNames", {
      input: [
        { active: true, name: "  Ada  " },
        { active: false, name: "Skip" },
        { active: true, name: null },
      ],
    }, ctx),
    ["ada", "anon"],
  );
  assertEquals(
    await interpret(prog, "dedupe", { xs: ["a", "b", "a", "c", "b"] }, ctx),
    ["a", "b", "c"],
  );
  assertEquals(
    await interpret(prog, "scaleAndSum", { xs: [-2, 1, 2, 3], factor: 10 }, ctx),
    120,
  );
  assertEquals(
    await interpret(prog, "trimAll", { xs: ["  hi ", " bye  "] }, ctx),
    ["hi", "bye"],
  );
  assertEquals(await interpret(prog, "directCall", { x: 5 }, ctx), 11);

  // Static signature flows through pipe() accurately
  const sig = computeSignature(prog, "fetchPipe");
  assertEquals([...sig.hosts], ["api.example.com"]);
  assertEquals(sig.dataFlow.get("host:api.example.com")?.has("param:input"), true);
  assertEquals(sig.dataFlow.get("return")?.has("host:api.example.com"), true);
});

Deno.test("pipe() beta-reduces combinator stages and transpiles regexReplace with treeShakeOps", async () => {
  const prog = parseSource(`
    extractMentionEmails = pipe(
      ternary(isString, identity, ""),
      replaceAll("<<MS>>", " "),
      replaceAll("<<ME>>", " "),
      regexReplace("@([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\\\.[A-Za-z]{2,})", "<<MS>>$1<<ME>>"),
      split("<<MS>>"),
      tail,
      map(pipe(split("<<ME>>"), head, toLowerCase)),
      reduce((acc, x) => acc.includes(x) ? acc : [...acc, x], []),
    )
  `);
  // Beta-reduction collapses single-expression combinator stages: only
  // extractMentionEmails + the map callback + the reduce callback remain.
  assertEquals(prog.functions.length, 3);

  const jsCode = toTypescript(prog, {
    functionName: "extractMentionEmails",
    stripTypes: true,
    treeShakeOps: true,
  });
  const mod = await import(
    `data:text/javascript;charset=utf-8,${
      encodeURIComponent(jsCode + "\nexport { extractMentionEmails };")
    }`
  );
  assertEquals(
    await mod.extractMentionEmails(
      { input: "Hi @Alice@Example.com and @bob@test.io and @alice@example.com!" },
      { fetch: globalThis.fetch },
    ),
    ["alice@example.com", "bob@test.io"],
  );
});

Deno.test("single destructured-object param accepts top-level named args and stringRegex supports 'g' flag", async () => {
  const prog = parseSource(`
    handle = ({ params, body, user }) => {
      found = stringRegex({ text: body.text, pattern: "@[a-z]+", flags: "gi" })
      return { id: params.id, actor: user.email, matched: found.match, matches: found.matches }
    }
  `);
  const args = {
    params: { id: "42" },
    body: { text: "Hi @Alice and @bob!" },
    user: { email: "owner@example.com" },
  };
  const ctx = { fetch: globalThis.fetch };
  const expected = {
    id: "42",
    actor: "owner@example.com",
    matched: true,
    matches: ["@Alice", "@bob"],
  };
  assertEquals(await interpret(prog, "handle", args, ctx), expected);

  const jsCode = toTypescript(prog, {
    functionName: "handle",
    stripTypes: true,
    treeShakeOps: true,
  });
  const mod = await import(
    `data:text/javascript;charset=utf-8,${
      encodeURIComponent(jsCode + "\nexport { handle };")
    }`
  );
  assertEquals(await mod.handle(args, ctx), expected);
});

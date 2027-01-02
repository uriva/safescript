import type { Token, TokenKind } from "./lexer.ts";
import type {
  BinaryOp,
  DefaultValue,
  FnDef,
  ImportDecl,
  Param,
  Program,
  Statement,
  TypeExpr,
  Value,
} from "./ast.ts";

export type UserFnMeta = {
  readonly names: readonly string[];
  readonly hasDefaults: boolean;
};

const MAX_TOKENS = 200_000;
const MAX_PARSE_DEPTH = 256;

const RESERVED_IDENTIFIERS: ReadonlySet<string> = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "enum",
  "export",
  "extends",
  "finally",
  "for",
  "implements",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "package",
  "private",
  "protected",
  "public",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "try",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "await",
  "async",
  "eval",
  "arguments",
  "def",
  "del",
  "elif",
  "except",
  "exec",
  "global",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "and",
  "pass",
  "raise",
  "True",
  "False",
  "None",
  "ExecutionContext",
  "globalThis",
  "Deno",
  "window",
  "Bun",
  "Function",
  "Proxy",
  "Reflect",
]);

export const validateUserIdentifier = (
  name: string,
  role: string,
  loc?: { readonly line: number; readonly col: number },
  allowCompilerInternal = false,
): void => {
  const at = loc ? ` at ${loc.line}:${loc.col}` : "";
  if (
    allowCompilerInternal &&
    (name === "__ret" || name === "__returned" || /^__lambda_\d+$/.test(name) ||
      /^__void_\d+$/.test(name))
  ) {
    return;
  }
  if (name === "_" && role === "parameter") {
    return;
  }
  if (name.startsWith("_")) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: identifiers starting with '_' are reserved`,
    );
  }
  if (name.includes("$")) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: identifiers containing '$' are only permitted as object keys or property names`,
    );
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: must be a valid identifier`,
    );
  }
  if (RESERVED_IDENTIFIERS.has(name)) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: '${name}' is a reserved identifier`,
    );
  }
};

const FORBIDDEN_OP_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "prototype",
  "constructor",
]);

const validateOpName = (opName: string): void => {
  if (
    FORBIDDEN_OP_NAMES.has(opName) ||
    opName.startsWith("_") ||
    !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(opName)
  ) {
    throw new Error(`Invalid op name '${opName}'`);
  }
};

type ParserState = {
  readonly tokens: readonly Token[];
  readonly unaryFields: ReadonlyMap<string, string>;
  readonly userFns: ReadonlyMap<string, UserFnMeta>;
  readonly typeAliases: Map<string, TypeExpr>;
  // Top-level pure value bindings (`name = expr`), evaluated in topological
  // order so declarations are order-independent. Function parameters shadow
  // bindings of the same name.
  consts: Map<string, Value>;
  // Names that refer to runtime values inside the current fn body — params
  // and assignments. Tracked so `localName(args)` can be parsed as a Dag
  // application (`dag_call` with a reference fn) instead of a builtin op.
  // Populated and reset per FnDef.
  params: Set<string>;
  locals: Set<string>;
  localLambdaFns: Map<string, UserFnMeta>;
  capturedOuterLocals: Set<string>;
  allowLambdaCapture: boolean;
  currentCaptures: Set<string> | null;
  lambdaCaptures: Map<string, readonly string[]>;
  pos: number;
  depth: number;
  lambdas: FnDef[];
  lambdaCounter: number;
};

const withDepth = <T>(s: ParserState, fn: () => T): T => {
  s.depth++;
  if (s.depth > MAX_PARSE_DEPTH) {
    const tok = s.tokens[s.pos];
    throw new Error(
      `Maximum nesting depth (${MAX_PARSE_DEPTH}) exceeded${
        tok ? ` at ${tok.line}:${tok.col}` : ""
      }`,
    );
  }
  try {
    return fn();
  } finally {
    s.depth--;
  }
};

const peek = (s: ParserState): Token => s.tokens[s.pos];

const advance = (s: ParserState): Token => {
  const tok = s.tokens[s.pos];
  s.pos++;
  return tok;
};

const isIdentLike = (kind: TokenKind): boolean =>
  kind === "ident" || kind === "from" || kind === "as" || kind === "perms" ||
  kind === "hash";

const SYNTAX_REF_HINT =
  "Check syntax reference: https://safescript.cc/llms.txt.";

const expectIdent = (s: ParserState): Token => {
  const tok = peek(s);
  if (!isIdentLike(tok.kind)) {
    throw new Error(
      `Expected 'ident' but got '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}. ${SYNTAX_REF_HINT}`,
    );
  }
  return advance(s);
};

const expect = (s: ParserState, kind: TokenKind): Token => {
  const tok = advance(s);
  if (tok.kind !== kind) {
    throw new Error(
      `Expected '${kind}' but got '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}. ${SYNTAX_REF_HINT}`,
    );
  }
  return tok;
};

// --- Types ---

const parseType = (s: ParserState): TypeExpr =>
  withDepth(s, () => {
    const tok = peek(s);
    let base: TypeExpr;
    if (tok.kind === "{") {
      advance(s);
      const fields: Array<{ name: string; type: TypeExpr }> = [];
      while (peek(s).kind !== "}") {
        if (fields.length > 0) expect(s, ",");
        const name = expectFieldName(s);
        expect(s, ":");
        const type = parseType(s);
        fields.push({ name, type });
      }
      expect(s, "}");
      base = { kind: "object", fields };
    } else if (
      tok.kind === "ident" &&
      (tok.value === "string" || tok.value === "number" ||
        tok.value === "boolean")
    ) {
      advance(s);
      base = { kind: "primitive", name: tok.value };
    } else if (
      tok.kind === "ident" &&
      (tok.value === "any" || tok.value === "unknown")
    ) {
      advance(s);
      base = { kind: "primitive", name: "inferred" };
    } else if (tok.kind === "ident" && s.typeAliases.has(tok.value)) {
      advance(s);
      base = s.typeAliases.get(tok.value)!;
    } else if (tok.kind === "ident" && tok.value === "object") {
      throw new Error(
        `Type 'object' is not supported at ${tok.line}:${tok.col}. In Safescript, type annotations are optional — omit the type annotation (Safescript will infer it automatically) or specify explicit object fields like '{ fieldName: string }'.`,
      );
    } else {
      throw new Error(
        `Expected type at ${tok.line}:${tok.col}, got '${tok.kind}' ("${tok.value}")`,
      );
    }
    while (peek(s).kind === "[") {
      advance(s);
      expect(s, "]");
      base = { kind: "array", element: base };
    }
    return base;
  });

const parseLiteralValue = (s: ParserState): DefaultValue => {
  const tok = peek(s);
  if (tok.kind === "string") {
    advance(s);
    return { kind: "string", value: tok.value };
  }
  if (tok.kind === "number") {
    advance(s);
    return { kind: "number", value: Number(tok.value) };
  }
  if (tok.kind === "true") {
    advance(s);
    return { kind: "boolean", value: true };
  }
  if (tok.kind === "false") {
    advance(s);
    return { kind: "boolean", value: false };
  }
  if (tok.kind === "null") {
    advance(s);
    return { kind: "null", value: null };
  }
  if (tok.kind === "undefined") {
    advance(s);
    return { kind: "undefined", value: undefined };
  }
  throw new Error(
    `Expected literal default value at ${tok.line}:${tok.col}, got '${tok.kind}'`,
  );
};

const resolveConstExpr = (
  name: string,
  rawConsts: ReadonlyMap<string, Value>,
  resolved: Map<string, Value>,
  visiting: Set<string>,
  externalConsts?: ReadonlyMap<string, Value>,
): Value => {
  const cached = resolved.get(name);
  if (cached !== undefined) return cached;
  if (visiting.has(name)) {
    throw new Error(`Circular top-level binding detected involving '${name}'`);
  }
  const raw = rawConsts.get(name);
  if (raw === undefined) {
    throw new Error(`Unknown constant '${name}'`);
  }
  visiting.add(name);
  const inlineValue = (v: Value): Value => {
    switch (v.kind) {
      case "string":
      case "number":
      case "boolean":
      case "null":
      case "undefined":
        return v;
      case "reference":
        if (rawConsts.has(v.name)) {
          return resolveConstExpr(
            v.name,
            rawConsts,
            resolved,
            visiting,
            externalConsts,
          );
        }
        if (externalConsts?.has(v.name)) {
          return externalConsts.get(v.name)!;
        }
        throw new Error(
          `Top-level binding '${name}' must be a pure constant expression (cannot reference '${v.name}')`,
        );
      case "array":
        return { kind: "array", elements: v.elements.map(inlineValue) };
      case "object":
        return {
          kind: "object",
          fields: v.fields.map((f) => ({
            key: f.key,
            value: inlineValue(f.value),
          })),
        };
      case "dot_access":
        return { ...v, base: inlineValue(v.base) };
      case "index_access":
        return {
          ...v,
          base: inlineValue(v.base),
          index: inlineValue(v.index),
        };
      case "unary_op":
        return { kind: "unary_op", op: v.op, operand: inlineValue(v.operand) };
      case "binary_op":
        return {
          kind: "binary_op",
          op: v.op,
          left: inlineValue(v.left),
          right: inlineValue(v.right),
        };
      case "ternary":
        return {
          kind: "ternary",
          condition: inlineValue(v.condition),
          then: inlineValue(v.then),
          else: inlineValue(v.else),
        };
      default:
        throw new Error(
          `Top-level binding '${name}' must be a pure constant expression (no calls or lambdas)`,
        );
    }
  };
  const result = inlineValue(raw);
  visiting.delete(name);
  resolved.set(name, result);
  return result;
};

type ParsedParams = {
  readonly params: readonly Param[];
  readonly prologue: readonly Statement[];
  readonly boundNames: readonly string[];
};

const parseDestructureBindings = (
  s: ParserState,
  base: Value,
  checkAssignGuards: boolean,
): { readonly stmts: readonly Statement[]; readonly names: readonly string[] } => {
  const stmts: Statement[] = [];
  const names: string[] = [];
  const bind = (tok: Token, value: Value) => {
    validateUserIdentifier(tok.value, "variable", tok);
    if (checkAssignGuards) {
      if (s.params.has(tok.value)) {
        throw new Error(
          `Cannot reassign parameter '${tok.value}' at ${tok.line}:${tok.col}`,
        );
      }
      if (s.capturedOuterLocals.has(tok.value)) {
        throw new Error(
          `Cannot reassign outer variable '${tok.value}' inside lambda at ${tok.line}:${tok.col}`,
        );
      }
    }
    stmts.push({ kind: "assignment", name: tok.value, value });
    names.push(tok.value);
  };

  if (peek(s).kind === "[") {
    advance(s);
    let idx = 0;
    while (peek(s).kind !== "]") {
      if (peek(s).kind === ",") {
        advance(s);
        idx++;
        continue;
      }
      if (peek(s).kind === "...") {
        const dotsTok = advance(s);
        const restTok = expectIdent(s);
        if (restTok.value !== "_") {
          bind(restTok, {
            kind: "call",
            op: "stringSlice",
            args: [
              { key: "array", value: base },
              { key: "start", value: { kind: "number", value: idx } },
            ],
          });
        }
        if (peek(s).kind === ",") advance(s);
        if (peek(s).kind !== "]") {
          throw new Error(
            `Rest element '...${restTok.value}' must be last in array destructuring at ${dotsTok.line}:${dotsTok.col}`,
          );
        }
        break;
      }
      const elemExpr: Value = {
        kind: "index_access",
        base,
        index: { kind: "number", value: idx },
      };
      if (peek(s).kind === "[" || peek(s).kind === "{") {
        const nested = parseDestructureBindings(s, elemExpr, checkAssignGuards);
        stmts.push(...nested.stmts);
        names.push(...nested.names);
      } else {
        const elemTok = expectIdent(s);
        if (elemTok.value !== "_") {
          bind(elemTok, elemExpr);
        }
      }
      idx++;
      if (peek(s).kind === ",") {
        advance(s);
      } else {
        break;
      }
    }
    expect(s, "]");
    return { stmts, names };
  }

  expect(s, "{");
  while (peek(s).kind !== "}") {
    const keyTok = peek(s);
    const field = keyTok.kind === "string"
      ? advance(s).value
      : expectFieldName(s);
    const propExpr: Value = { kind: "dot_access", base, field };
    if (peek(s).kind === ":") {
      advance(s);
      if (peek(s).kind === "[" || peek(s).kind === "{") {
        const nested = parseDestructureBindings(s, propExpr, checkAssignGuards);
        stmts.push(...nested.stmts);
        names.push(...nested.names);
      } else {
        const bindTok = expectIdent(s);
        if (bindTok.value !== "_") {
          bind(bindTok, propExpr);
        }
      }
    } else if (keyTok.value !== "_") {
      bind(keyTok, propExpr);
    }
    if (peek(s).kind === ",") {
      advance(s);
    } else {
      break;
    }
  }
  expect(s, "}");
  return { stmts, names };
};

const parseParams = (s: ParserState): ParsedParams => {
  expect(s, "(");
  const params: Param[] = [];
  const prologue: Statement[] = [];
  const boundNames: string[] = [];
  const seen = new Set<string>();
  while (peek(s).kind !== ")") {
    if (params.length > 0) expect(s, ",");
    if (peek(s).kind === ")") break;
    if (peek(s).kind === "[" || peek(s).kind === "{") {
      const synthName = `dparam${params.length}`;
      const { stmts, names } = parseDestructureBindings(
        s,
        { kind: "reference", name: synthName },
        false,
      );
      for (const n of names) {
        if (seen.has(n)) {
          throw new Error(`Duplicate destructured parameter '${n}'`);
        }
        seen.add(n);
        boundNames.push(n);
      }
      prologue.push(...stmts);
      const type = peek(s).kind === ":"
        ? (advance(s), parseType(s))
        : { kind: "primitive" as const, name: "inferred" as const };
      params.push({ name: synthName, type });
      continue;
    }
    const nameTok = expectIdent(s);
    const name = nameTok.value;
    validateUserIdentifier(name, "parameter", nameTok);
    if (seen.has(name)) {
      throw new Error(
        `Duplicate parameter '${name}' at ${nameTok.line}:${nameTok.col}`,
      );
    }
    seen.add(name);
    const type = peek(s).kind === ":"
      ? (advance(s), parseType(s))
      : { kind: "primitive" as const, name: "inferred" as const };
    const defaultValue = peek(s).kind === "="
      ? (advance(s), parseLiteralValue(s))
      : undefined;
    params.push({ name, type, defaultValue });
  }
  expect(s, ")");
  return { params, prologue, boundNames };
};

// --- Expressions (precedence climbing) ---
// Precedence (low to high):
//   ternary: cond ? then : else
//   nullish coalescing: ??
//   logical OR: ||
//   logical AND: &&
//   comparison: == != < > <= >=
//   additive: + -
//   multiplicative: * / %
//   unary: - !
//   postfix: .field, (call)
//   primary: literals, references, arrays, objects

const parseExpr = (s: ParserState): Value =>
  withDepth(s, () => parseTernary(s));

const parseTernary = (s: ParserState): Value => {
  const condition = parseNullishCoalesce(s);
  if (peek(s).kind !== "?") return condition;
  advance(s);
  const then = parseExpr(s);
  expect(s, ":");
  const elseVal = parseExpr(s);
  return { kind: "ternary", condition, then, else: elseVal };
};

const parseNullishCoalesce = (s: ParserState): Value => {
  let left = parseLogicalOr(s);
  while (peek(s).kind === "??") {
    advance(s);
    const right = parseLogicalOr(s);
    left = { kind: "binary_op", op: "??", left, right };
  }
  return left;
};

const parseLogicalOr = (s: ParserState): Value => {
  let left = parseLogicalAnd(s);
  while (peek(s).kind === "||") {
    advance(s);
    const right = parseLogicalAnd(s);
    left = { kind: "binary_op", op: "||", left, right };
  }
  return left;
};

const parseLogicalAnd = (s: ParserState): Value => {
  let left = parseComparison(s);
  while (peek(s).kind === "&&") {
    advance(s);
    const right = parseComparison(s);
    left = { kind: "binary_op", op: "&&", left, right };
  }
  return left;
};

const comparisonOps: ReadonlySet<string> = new Set([
  "==",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
]);

const parseComparison = (s: ParserState): Value => {
  let left = parseAdditive(s);
  while (comparisonOps.has(peek(s).kind)) {
    const opTok = advance(s);
    const op = opTok.kind as BinaryOp;
    if ((op === "==" || op === "!=") && peek(s).kind === "=") {
      throw new Error(
        `Safescript does not have '${op}=' at ${opTok.line}:${opTok.col}. Use '${op}' instead (equality in Safescript is already strict). ${SYNTAX_REF_HINT}`,
      );
    }
    const right = parseAdditive(s);
    left = { kind: "binary_op", op, left, right };
  }
  return left;
};

const parseAdditive = (s: ParserState): Value => {
  let left = parseMultiplicative(s);
  while (peek(s).kind === "+" || peek(s).kind === "-") {
    const op = advance(s).kind as BinaryOp;
    const right = parseMultiplicative(s);
    left = { kind: "binary_op", op, left, right };
  }
  return left;
};

const parseMultiplicative = (s: ParserState): Value => {
  let left = parseUnary(s);
  while (peek(s).kind === "*" || peek(s).kind === "/" || peek(s).kind === "%") {
    const op = advance(s).kind as BinaryOp;
    const right = parseUnary(s);
    left = { kind: "binary_op", op, left, right };
  }
  return left;
};

const parseUnary = (s: ParserState): Value =>
  withDepth(s, () => {
    if (peek(s).kind === "-") {
      advance(s);
      const operand = parseUnary(s);
      return { kind: "unary_op", op: "-", operand };
    }
    if (peek(s).kind === "!") {
      advance(s);
      const operand = parseUnary(s);
      return { kind: "unary_op", op: "!", operand };
    }
    if (
      peek(s).kind === "ident" &&
      (peek(s).value === "typeof" || peek(s).value === "typeOf") &&
      s.tokens[s.pos + 1]?.kind !== "("
    ) {
      advance(s);
      const operand = parseUnary(s);
      return {
        kind: "call",
        op: "typeOf",
        args: [{ key: "value", value: operand }],
      };
    }
    return parsePostfix(s);
  });

const expectFieldName = (s: ParserState): string => {
  const tok = advance(s);
  if (
    tok.kind === "ident" || tok.kind === "hash" || tok.kind === "return" ||
    tok.kind === "true" || tok.kind === "false" || tok.kind === "null" ||
    tok.kind === "undefined" || tok.kind === "function" || tok.kind === "if" ||
    tok.kind === "else" ||
    tok.kind === "import" || tok.kind === "from" || tok.kind === "as" ||
    tok.kind === "perms" || tok.kind === "map" || tok.kind === "filter" ||
    tok.kind === "reduce"
  ) {
    return tok.value;
  }
  throw new Error(
    `Expected field name but got '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}`,
  );
};

const parseCallArgsList = (s: ParserState): Value[] => {
  const args: Value[] = [];
  if (peek(s).kind !== ")") {
    args.push(parseExpr(s));
    while (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === ")") break;
      args.push(parseExpr(s));
    }
  }
  expect(s, ")");
  return args;
};

const parseMethodOrNamespaceCall = (
  s: ParserState,
  base: Value,
  field: string,
  line: number,
  col: number,
): Value => {
  advance(s); // consume '('
  if (
    base.kind === "reference" && base.name === "Object" && field === "keys"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.keys expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectKeys",
      args: [{ key: "obj", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Object" && field === "entries"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.entries expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectEntries",
      args: [{ key: "obj", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Object" && field === "values"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.values expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectValues",
      args: [{ key: "obj", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Object" &&
    field === "fromEntries"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.fromEntries expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectFromEntries",
      args: [{ key: "entries", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Array" && field === "isArray"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Array.isArray expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "binary_op",
      op: "==",
      left: {
        kind: "call",
        op: "typeOf",
        args: [{ key: "value", value: args[0] }],
      },
      right: { kind: "string", value: "array" },
    };
  }
  if (base.kind === "reference" && base.name === "Math") {
    const unaryMath: Record<string, string> = {
      floor: "mathFloor",
      ceil: "mathCeil",
      round: "mathRound",
      abs: "mathAbs",
    };
    const binaryMath: Record<string, string> = {
      min: "mathMin",
      max: "mathMax",
      pow: "mathPow",
    };
    if (Object.hasOwn(unaryMath, field)) {
      const args = parseCallArgsList(s);
      if (args.length !== 1) {
        throw new Error(
          `Math.${field} expects 1 argument, got ${args.length} at ${line}:${col}`,
        );
      }
      return {
        kind: "call",
        op: unaryMath[field],
        args: [{ key: "value", value: args[0] }],
      };
    }
    if (Object.hasOwn(binaryMath, field)) {
      const args = parseCallArgsList(s);
      if (args.length !== 2) {
        throw new Error(
          `Math.${field} expects 2 arguments, got ${args.length} at ${line}:${col}`,
        );
      }
      return {
        kind: "call",
        op: binaryMath[field],
        args: [
          { key: "a", value: args[0] },
          { key: "b", value: args[1] },
        ],
      };
    }
  }
  if (base.kind === "reference" && base.name === "JSON") {
    if (field === "parse") {
      const args = parseCallArgsList(s);
      if (args.length < 1) {
        throw new Error(`JSON.parse expects 1 argument at ${line}:${col}`);
      }
      return {
        kind: "call",
        op: "jsonParse",
        args: [{ key: "text", value: args[0] }],
      };
    }
    if (field === "stringify") {
      const args = parseCallArgsList(s);
      if (args.length < 1) {
        throw new Error(`JSON.stringify expects 1 argument at ${line}:${col}`);
      }
      return {
        kind: "call",
        op: "jsonStringify",
        args: [{ key: "value", value: args[0] }],
      };
    }
  }
  if (field === "slice" || field === "substring") {
    const args = parseCallArgsList(s);
    const callArgs: Array<{ key: string; value: Value }> = [
      { key: "text", value: base },
      { key: "start", value: args[0] ?? { kind: "number", value: 0 } },
    ];
    if (args[1]) callArgs.push({ key: "end", value: args[1] });
    return { kind: "call", op: "stringSlice", args: callArgs };
  }
  if (field === "split") {
    const args = parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringSplit",
        args: [
          { key: "text", value: base },
          { key: "delimiter", value: args[0] ?? { kind: "string", value: "" } },
        ],
      },
      field: "parts",
    };
  }
  if (field === "includes") {
    const args = parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringIncludes",
        args: [
          { key: "haystack", value: base },
          { key: "needle", value: args[0] ?? { kind: "string", value: "" } },
        ],
      },
      field: "result",
    };
  }
  if (field === "toLowerCase") {
    parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringLower",
        args: [{ key: "text", value: base }],
      },
      field: "result",
    };
  }
  if (field === "toUpperCase") {
    parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringUpper",
      args: [{ key: "text", value: base }],
    };
  }
  if (field === "trim") {
    parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringTrim",
      args: [{ key: "text", value: base }],
    };
  }
  if (field === "startsWith") {
    const args = parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringStartsWith",
      args: [
        { key: "text", value: base },
        { key: "prefix", value: args[0] ?? { kind: "string", value: "" } },
      ],
    };
  }
  if (field === "endsWith") {
    const args = parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringEndsWith",
      args: [
        { key: "text", value: base },
        { key: "suffix", value: args[0] ?? { kind: "string", value: "" } },
      ],
    };
  }
  if (field === "join") {
    const args = parseCallArgsList(s);
    const callArgs: Array<{ key: string; value: Value }> = [
      { key: "array", value: base },
    ];
    if (args[0]) callArgs.push({ key: "delimiter", value: args[0] });
    return { kind: "call", op: "arrayJoin", args: callArgs };
  }
  if (field === "reverse") {
    parseCallArgsList(s);
    return {
      kind: "call",
      op: "arrayReverse",
      args: [{ key: "array", value: base }],
    };
  }
  if (field === "replace" || field === "replaceAll") {
    const args = parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringReplace",
        args: [
          { key: "haystack", value: base },
          { key: "needle", value: args[0] ?? { kind: "string", value: "" } },
          {
            key: "replacement",
            value: args[1] ?? { kind: "string", value: "" },
          },
          {
            key: "all",
            value: { kind: "boolean", value: field === "replaceAll" },
          },
        ],
      },
      field: "result",
    };
  }
  if (field === "map" || field === "filter") {
    throw new Error(
      `Method '.${field}(...)' is not supported at ${line}:${col}. In Safescript, use the top-level '${field}(fn, array)' form instead (e.g. ${field}((x) => ..., arr)). ${SYNTAX_REF_HINT}`,
    );
  }
  if (field === "reduce") {
    throw new Error(
      `Method '.reduce(...)' is not supported at ${line}:${col}. In Safescript, use the top-level 'reduce(fn, initial, array)' form instead. ${SYNTAX_REF_HINT}`,
    );
  }
  if (field === "indexOf") {
    throw new Error(
      `Method '.indexOf(...)' is not supported at ${line}:${col}. Use 'str.includes(needle)' (returns boolean directly; note 'stringIncludes(...)' returns { result: boolean }) or 'stringRegex(str, pattern)'. ${SYNTAX_REF_HINT}`,
    );
  }
  throw new Error(
    `Method call '.${field}(...)' is not supported in Safescript at ${line}:${col}. Use built-in string/array syntax (such as str.includes(needle), str.toLowerCase(), str.slice(start, end), str.split(delim)) or top-level ops (keys(obj), slice(str, start, end), split(str, delim), stringIncludes({ haystack, needle }).result). ${SYNTAX_REF_HINT}`,
  );
};

const parsePostfix = (s: ParserState): Value => {
  let base = parsePrimary(s);
  while (
    peek(s).kind === "." || peek(s).kind === "?." || peek(s).kind === "["
  ) {
    if (peek(s).kind === "?.") {
      advance(s);
      if (peek(s).kind === "[") {
        advance(s);
        const index = parseExpr(s);
        expect(s, "]");
        base = { kind: "index_access", base, index, optional: true };
      } else {
        const field = expectFieldName(s);
        base = { kind: "dot_access", base, field, optional: true };
      }
    } else if (peek(s).kind === ".") {
      const dotTok = advance(s);
      const field = expectFieldName(s);
      if (peek(s).kind === "(") {
        base = parseMethodOrNamespaceCall(
          s,
          base,
          field,
          dotTok.line,
          dotTok.col,
        );
      } else {
        base = { kind: "dot_access", base, field };
      }
    } else {
      advance(s);
      const index = parseExpr(s);
      expect(s, "]");
      base = { kind: "index_access", base, index };
    }
  }
  return base;
};

const recordLambdaCapture = (
  s: ParserState,
  name: string,
  line: number,
  col: number,
): void => {
  if (s.capturedOuterLocals.has(name) && !s.locals.has(name)) {
    if (!s.currentCaptures) {
      throw new Error(
        `Lambda function cannot capture outer variable '${name}' at ${line}:${col}. Inline the arrow function directly inside map/filter/reduce or pass '${name}' as an explicit parameter.`,
      );
    }
    s.currentCaptures.add(name);
  }
};

const parseObjectFields = (
  s: ParserState,
): ReadonlyArray<{ key: string; value: Value }> => {
  expect(s, "{");
  const fields: Array<{ key: string; value: Value }> = [];
  while (peek(s).kind !== "}") {
    if (fields.length > 0) {
      expect(s, ",");
      if (peek(s).kind === "}") break;
    }
    const keyTok = peek(s);
    const key = keyTok.kind === "string"
      ? advance(s).value
      : expectFieldName(s);
    if (key.startsWith("__arg")) {
      throw new Error(
        `Reserved key '${key}' is not permitted in object or call arguments at ${keyTok.line}:${keyTok.col}`,
      );
    }
    if (peek(s).kind === ":") {
      advance(s);
      fields.push({ key, value: parseExpr(s) });
    } else {
      validateUserIdentifier(key, "reference", keyTok);
      const constant = !s.locals.has(key) ? s.consts.get(key) : undefined;
      if (constant !== undefined) {
        fields.push({ key, value: constant });
      } else {
        recordLambdaCapture(s, key, keyTok.line, keyTok.col);
        fields.push({ key, value: { kind: "reference", name: key } });
      }
    }
  }
  expect(s, "}");
  return fields;
};

const parseObjectLiteral = (s: ParserState): Value => {
  expect(s, "{");
  const segments: Value[] = [];
  let currentFields: Array<{ key: string; value: Value }> = [];
  let hasSpread = false;

  const flushFields = () => {
    if (currentFields.length > 0) {
      segments.push({ kind: "object", fields: currentFields });
      currentFields = [];
    }
  };

  let first = true;
  while (peek(s).kind !== "}") {
    if (!first) expect(s, ",");
    first = false;
    if (peek(s).kind === "}") break;
    if (peek(s).kind === "...") {
      hasSpread = true;
      advance(s);
      flushFields();
      segments.push(parseExpr(s));
      continue;
    }
    if (peek(s).kind === "[") {
      hasSpread = true;
      advance(s);
      const keyExpr = parseExpr(s);
      expect(s, "]");
      expect(s, ":");
      const valExpr = parseExpr(s);
      flushFields();
      segments.push({
        kind: "call",
        op: "objectFromEntries",
        args: [{
          key: "entries",
          value: {
            kind: "array",
            elements: [{ kind: "array", elements: [keyExpr, valExpr] }],
          },
        }],
      });
      continue;
    }
    const keyTok = peek(s);
    const key = keyTok.kind === "string"
      ? advance(s).value
      : expectFieldName(s);
    if (key.startsWith("__arg")) {
      throw new Error(
        `Reserved key '${key}' is not permitted in object literals at ${keyTok.line}:${keyTok.col}`,
      );
    }
    if (peek(s).kind === ":") {
      advance(s);
      currentFields.push({ key, value: parseExpr(s) });
    } else {
      validateUserIdentifier(key, "reference", keyTok);
      const constant = !s.locals.has(key) ? s.consts.get(key) : undefined;
      if (constant !== undefined) {
        currentFields.push({ key, value: constant });
      } else {
        recordLambdaCapture(s, key, keyTok.line, keyTok.col);
        currentFields.push({ key, value: { kind: "reference", name: key } });
      }
    }
  }
  expect(s, "}");

  if (!hasSpread) {
    return { kind: "object", fields: currentFields };
  }
  flushFields();
  if (segments.length === 0) return { kind: "object", fields: [] };
  let acc: Value = segments[0].kind === "object" ? segments[0] : {
    kind: "dot_access",
    base: {
      kind: "call",
      op: "merge",
      args: [
        { key: "a", value: { kind: "object", fields: [] } },
        { key: "b", value: segments[0] },
      ],
    },
    field: "result",
  };
  for (let i = 1; i < segments.length; i++) {
    acc = {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "merge",
        args: [
          { key: "a", value: acc },
          { key: "b", value: segments[i] },
        ],
      },
      field: "result",
    };
  }
  return acc;
};

const parseArrayLiteral = (s: ParserState): Value => {
  expect(s, "[");
  const segments: Value[] = [];
  let currentElements: Value[] = [];
  let hasSpread = false;

  const flushElements = () => {
    if (currentElements.length > 0) {
      segments.push({ kind: "array", elements: currentElements });
      currentElements = [];
    }
  };

  let first = true;
  while (peek(s).kind !== "]") {
    if (!first) expect(s, ",");
    first = false;
    if (peek(s).kind === "]") break;
    if (peek(s).kind === "...") {
      hasSpread = true;
      advance(s);
      flushElements();
      segments.push(parseExpr(s));
      continue;
    }
    currentElements.push(parseExpr(s));
  }
  expect(s, "]");

  if (!hasSpread) {
    return { kind: "array", elements: currentElements };
  }
  flushElements();
  return {
    kind: "call",
    op: "arrayConcat",
    args: [{ key: "parts", value: { kind: "array", elements: segments } }],
  };
};

const parseTemplateLiteral = (s: ParserState): Value => {
  const head = advance(s); // tmpl_head
  const parts: Value[] = [];
  if (head.value.length > 0) {
    parts.push({ kind: "string", value: head.value });
  }
  const coercePart = (expr: Value): Value =>
    expr.kind === "string"
      ? expr
      : { kind: "call", op: "toString", args: [{ key: "value", value: expr }] };

  parts.push(coercePart(parseExpr(s)));
  while (peek(s).kind === "tmpl_mid") {
    const mid = advance(s);
    if (mid.value.length > 0) {
      parts.push({ kind: "string", value: mid.value });
    }
    parts.push(coercePart(parseExpr(s)));
  }
  const tail = expect(s, "tmpl_tail");
  if (tail.value.length > 0) {
    parts.push({ kind: "string", value: tail.value });
  }
  if (parts.length === 0) return { kind: "string", value: "" };
  if (parts.length === 1 && parts[0].kind === "string") return parts[0];
  return {
    kind: "dot_access",
    base: {
      kind: "call",
      op: "stringConcat",
      args: [{ key: "parts", value: { kind: "array", elements: parts } }],
    },
    field: "result",
  };
};

const isSingleObjectArgClosedByParen = (s: ParserState): boolean => {
  let depth = 0;
  let idx = s.pos;
  while (idx < s.tokens.length) {
    const k = s.tokens[idx].kind;
    if (k === "{") depth++;
    else if (k === "}") {
      depth--;
      if (depth === 0) {
        return s.tokens[idx + 1]?.kind === ")";
      }
    } else if (k === "eof") {
      return false;
    }
    idx++;
  }
  return false;
};

const parseUserCallArgs = (
  s: ParserState,
  nameTok: Token,
  meta: UserFnMeta,
): Value => {
  const params = meta.names;
  // Zero args.
  if (peek(s).kind === ")") {
    advance(s);
    if (params.length !== 0) {
      throw new Error(
        `Function '${nameTok.value}' expects ${params.length} argument(s), got 0 at ${nameTok.line}:${nameTok.col}`,
      );
    }
    return { kind: "user_call", fn: nameTok.value, args: [] };
  }
  // Named args: fn({ key: value, ... }).
  // Must be the sole `{ ... }` argument before `)`, not contain `...` spread,
  // and when target param names are known, keys must match declared params
  // (so `renderTodo({ id: 1, text: "a" })` passes the object to `todo`!).
  if (peek(s).kind === "{" && isSingleObjectArgClosedByParen(s)) {
    const saved = s.pos;
    advance(s);
    const firstInner = peek(s);
    const secondInner = s.tokens[s.pos + 1];
    const looksLikeNamedArgs = firstInner.kind === "}" ||
      ((firstInner.kind === "ident" || firstInner.kind === "string") &&
        (secondInner?.kind === ":" || secondInner?.kind === "}" ||
          secondInner?.kind === ","));
    s.pos = saved;
    if (looksLikeNamedArgs) {
      const savedBeforeFields = s.pos;
      try {
        const args = parseObjectFields(s);
        const matchesParams = params.length === 0 ||
          (args.length === 0 && meta.hasDefaults) ||
          (args.length > 0 && args.every((a) => params.includes(a.key)));
        if (matchesParams) {
          expect(s, ")");
          return { kind: "user_call", fn: nameTok.value, args };
        }
        s.pos = savedBeforeFields;
      } catch {
        s.pos = savedBeforeFields;
      }
    }
  }
  // Positional args: fn(a, b, c). Bind to params by position.
  if (meta.hasDefaults) {
    throw new Error(
      `Function '${nameTok.value}' has default parameters and must be called with named arguments at ${nameTok.line}:${nameTok.col}`,
    );
  }
  const positional: Value[] = [parseExpr(s)];
  while (peek(s).kind === ",") {
    advance(s);
    if (peek(s).kind === ")") break;
    positional.push(parseExpr(s));
  }
  expect(s, ")");
  if (positional.length !== params.length) {
    throw new Error(
      `Function '${nameTok.value}' expects ${params.length} argument(s), got ${positional.length} at ${nameTok.line}:${nameTok.col}`,
    );
  }
  return {
    kind: "user_call",
    fn: nameTok.value,
    args: positional.map((value, i) => ({ key: params[i], value })),
  };
};

const parseNormalCallArgs = (
  s: ParserState,
): Array<{ key: string; value: Value }> => {
  const args: Array<{ key: string; value: Value }> = [];
  if (peek(s).kind !== ")") {
    const v = parseExpr(s);
    args.push({ key: "__arg0", value: v });
    let i = 1;
    while (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === ")") break;
      const nextV = parseExpr(s);
      args.push({ key: `__arg${i}`, value: nextV });
      i++;
    }
  }
  expect(s, ")");
  return args;
};

const isArrowFunctionStart = (s: ParserState): boolean => {
  const tok = peek(s);
  if (isIdentLike(tok.kind) && s.tokens[s.pos + 1]?.kind === "=>") {
    return true;
  }
  if (tok.kind !== "(") return false;
  const savedPos = s.pos;
  try {
    parseParams(s);
    if (peek(s).kind === ":") {
      advance(s);
      parseType(s);
    }
    return peek(s).kind === "=>";
  } catch {
    return false;
  } finally {
    s.pos = savedPos;
  }
};

const parseLambda = (s: ParserState): Value => {
  const lambdaName = `__lambda_${s.lambdaCounter++}`;
  const outerParams = s.params;
  const outerLocals = s.locals;
  const outerLocalLambdaFns = s.localLambdaFns;
  const outerCaptured = s.capturedOuterLocals;
  const prevAllowCapture = s.allowLambdaCapture;
  const prevCurrentCaptures = s.currentCaptures;
  const myCaptures = new Set<string>();

  s.capturedOuterLocals = new Set([...outerCaptured, ...outerLocals]);
  // Only the immediate fn slot of map/filter/reduce sets allowLambdaCapture=true;
  // inside the lambda body, standalone nested lambdas default to false unless
  // themselves inside a nested map/filter/reduce.
  const canCapture = prevAllowCapture;
  s.allowLambdaCapture = canCapture;
  s.currentCaptures = canCapture ? myCaptures : null;

  let params: readonly Param[];
  let prologue: readonly Statement[] = [];
  let boundNames: readonly string[] = [];
  if (isIdentLike(peek(s).kind) && s.tokens[s.pos + 1]?.kind === "=>") {
    const paramTok = advance(s);
    const paramName = paramTok.value;
    validateUserIdentifier(paramName, "parameter", paramTok);
    params = [{
      name: paramName,
      type: { kind: "primitive" as const, name: "inferred" as const },
    }];
  } else {
    const parsed = parseParams(s);
    params = parsed.params;
    prologue = parsed.prologue;
    boundNames = parsed.boundNames;
  }
  const returnType = peek(s).kind === ":" ? (advance(s), parseType(s)) : null;
  expect(s, "=>");

  s.params = new Set(params.map((p) => p.name));
  s.locals = new Set([...params.map((p) => p.name), ...boundNames]);
  s.localLambdaFns = new Map();
  // Reset allowLambdaCapture inside body so standalone lambdas inside the body
  // do not capture unless they are themselves the fn arg of map/filter/reduce.
  s.allowLambdaCapture = false;
  const { body: parsedBody, returnValue } = peek(s).kind === "{"
    ? parseFnBody(s)
    : { body: [] as Statement[], returnValue: parseExpr(s) };
  const body: readonly Statement[] = prologue.length > 0
    ? [...prologue, ...parsedBody]
    : parsedBody;
  s.params = outerParams;
  s.locals = outerLocals;
  s.localLambdaFns = outerLocalLambdaFns;
  s.capturedOuterLocals = outerCaptured;
  s.allowLambdaCapture = prevAllowCapture;
  s.currentCaptures = prevCurrentCaptures;

  const capturedNames = [...myCaptures];
  // Propagate transitive captures to enclosing lambda if nested inside another lambda
  if (prevCurrentCaptures) {
    for (const cap of capturedNames) {
      if (!outerLocals.has(cap) && outerCaptured.has(cap)) {
        prevCurrentCaptures.add(cap);
      }
    }
  }

  const fullParams: readonly Param[] = capturedNames.length > 0
    ? [
      ...params,
      ...capturedNames.map((name) => ({
        name,
        type: { kind: "primitive" as const, name: "inferred" as const },
      })),
    ]
    : params;

  if (capturedNames.length > 0) {
    s.lambdaCaptures.set(lambdaName, capturedNames);
  }

  const fnDef: FnDef = {
    name: lambdaName,
    params: fullParams,
    body,
    returnValue,
    returnType,
  };
  s.lambdas.push(fnDef);
  return { kind: "reference", name: lambdaName };
};

const POINT_FREE_UNARY_COMBINATORS = new Set([
  "identity",
  "not",
  "isString",
  "isNumber",
  "isBoolean",
  "isArray",
  "isObject",
  "isNull",
  "head",
  "first",
  "tail",
  "last",
  "toLowerCase",
  "lower",
  "toUpperCase",
  "upper",
]);

const POINT_FREE_CALL_COMBINATORS = new Set([
  "ternary",
  "replace",
  "replaceAll",
  "regexReplace",
  "includes",
  "startsWith",
  "endsWith",
  "prop",
  "at",
  "equals",
  "eq",
  "defaultTo",
]);

const buildUnaryCombinatorExpr = (name: string, arg: Value): Value | null => {
  switch (name) {
    case "identity":
      return arg;
    case "not":
      return { kind: "unary_op", op: "!", operand: arg };
    case "isString":
    case "isNumber":
    case "isBoolean":
    case "isArray":
    case "isObject": {
      const targetType = name.slice(2).toLowerCase();
      return {
        kind: "binary_op",
        op: "==",
        left: { kind: "call", op: "typeOf", args: [{ key: "value", value: arg }] },
        right: { kind: "string", value: targetType },
      };
    }
    case "isNull":
      return { kind: "binary_op", op: "==", left: arg, right: { kind: "null" } };
    case "head":
    case "first":
      return { kind: "index_access", base: arg, index: { kind: "number", value: 0 } };
    case "tail":
      return {
        kind: "call",
        op: "stringSlice",
        args: [
          { key: "array", value: arg },
          { key: "start", value: { kind: "number", value: 1 } },
        ],
      };
    case "last":
      return {
        kind: "index_access",
        base: arg,
        index: {
          kind: "binary_op",
          op: "-",
          left: { kind: "dot_access", base: arg, field: "length" },
          right: { kind: "number", value: 1 },
        },
      };
    case "toLowerCase":
    case "lower":
      return {
        kind: "dot_access",
        base: { kind: "call", op: "stringLower", args: [{ key: "text", value: arg }] },
        field: "result",
      };
    case "toUpperCase":
    case "upper":
      return { kind: "call", op: "stringUpper", args: [{ key: "text", value: arg }] };
    default:
      return null;
  }
};

const makeSyntheticUnaryLambda = (
  bodyBuilder: (paramRef: Value) => Value,
  extraVals: readonly Value[],
  s: ParserState,
): Value => {
  const lambdaName = `__lambda_${s.lambdaCounter++}`;
  const capSet = new Set<string>();
  for (const v of extraVals) {
    if (v.kind === "reference") {
      const caps = s.lambdaCaptures.get(v.name);
      if (caps) for (const c of caps) capSet.add(c);
      if (
        s.locals.has(v.name) || s.params.has(v.name) ||
        s.capturedOuterLocals.has(v.name)
      ) {
        capSet.add(v.name);
      }
    } else {
      collectFreeLocalRefs(v, s, capSet);
    }
  }
  const capNames = [...capSet];
  let pName = "x";
  let n = 0;
  while (capSet.has(pName)) pName = `x${n++}`;
  const returnValue = bodyBuilder({ kind: "reference", name: pName });
  s.lambdas.push({
    name: lambdaName,
    params: [
      { name: pName, type: { kind: "primitive", name: "inferred" } },
      ...capNames.map((name) => ({
        name,
        type: { kind: "primitive" as const, name: "inferred" as const },
      })),
    ],
    body: [],
    returnValue,
    returnType: { kind: "primitive", name: "inferred" },
  });
  if (capNames.length > 0) {
    s.lambdaCaptures.set(lambdaName, capNames);
    if (s.currentCaptures) {
      for (const c of capNames) {
        if (!s.locals.has(c) && s.capturedOuterLocals.has(c)) {
          s.currentCaptures.add(c);
        }
      }
    }
  }
  return maybeInvokeSyntheticLambda({ kind: "reference", name: lambdaName }, s);
};

const parsePointFreeCombinatorCall = (
  name: string,
  tok: Token,
  s: ParserState,
): Value => {
  if (name === "ternary") {
    expect(s, "(");
    const parseStageOrVal = (): { value: Value; callable: boolean } => {
      const stTok = peek(s);
      const arrowHint = isArrowFunctionStart(s);
      const callHint =
        stTok.kind === "map" || stTok.kind === "filter" || stTok.kind === "reduce" ||
        (isIdentLike(stTok.kind) &&
          (stTok.value === "pipe" || stTok.value === "some" ||
            stTok.value === "every" || stTok.value === "find" ||
            stTok.value === "flatMap" || stTok.value === "sortBy" ||
            POINT_FREE_CALL_COMBINATORS.has(stTok.value) ||
            stTok.value === "split" || stTok.value === "join" ||
            stTok.value === "slice"));
      const prev = s.allowLambdaCapture;
      s.allowLambdaCapture = true;
      const value = parseExpr(s);
      s.allowLambdaCapture = prev;
      const syntheticHint = arrowHint ||
        (callHint && value.kind === "reference" && /^__lambda_\d+$/.test(value.name));
      return { value, callable: isPipeCallableValue(value, syntheticHint, s) };
    };
    const cond = parseStageOrVal();
    expect(s, ",");
    const onTrue = parseStageOrVal();
    expect(s, ",");
    const onFalse = parseStageOrVal();
    if (peek(s).kind === ",") advance(s);
    expect(s, ")");
    return makeSyntheticUnaryLambda(
      (x) => ({
        kind: "ternary",
        condition: cond.callable
          ? applyPipeStage(cond.value, x, s, true)
          : cond.value,
        then: onTrue.callable
          ? applyPipeStage(onTrue.value, x, s, true)
          : onTrue.value,
        else: onFalse.callable
          ? applyPipeStage(onFalse.value, x, s, true)
          : onFalse.value,
      }),
      [cond.value, onTrue.value, onFalse.value],
      s,
    );
  }
  expect(s, "(");
  const args = parseCallArgsList(s);
  if (name === "replace" || name === "replaceAll") {
    if (args.length < 2) {
      throw new Error(
        `${name}(needle, replacement) requires 2 arguments at ${tok.line}:${tok.col}`,
      );
    }
    return makeSyntheticUnaryLambda(
      (x) => ({
        kind: "dot_access",
        base: {
          kind: "call",
          op: "stringReplace",
          args: [
            { key: "haystack", value: x },
            { key: "needle", value: args[0] },
            { key: "replacement", value: args[1] },
            { key: "all", value: { kind: "boolean", value: name === "replaceAll" } },
          ],
        },
        field: "result",
      }),
      args,
      s,
    );
  }
  if (name === "regexReplace") {
    if (args.length < 2) {
      throw new Error(
        `regexReplace(pattern, replacement[, flags]) requires at least 2 arguments at ${tok.line}:${tok.col}`,
      );
    }
    return makeSyntheticUnaryLambda(
      (x) => ({
        kind: "dot_access",
        base: {
          kind: "call",
          op: "stringRegexReplace",
          args: [
            { key: "text", value: x },
            { key: "pattern", value: args[0] },
            { key: "replacement", value: args[1] },
            ...(args[2] ? [{ key: "flags", value: args[2] }] : []),
          ],
        },
        field: "result",
      }),
      args,
      s,
    );
  }
  if (name === "includes") {
    if (args.length !== 1) {
      throw new Error(`includes(needle) requires 1 argument at ${tok.line}:${tok.col}`);
    }
    return makeSyntheticUnaryLambda(
      (x) => ({
        kind: "dot_access",
        base: {
          kind: "call",
          op: "stringIncludes",
          args: [
            { key: "haystack", value: x },
            { key: "needle", value: args[0] },
          ],
        },
        field: "result",
      }),
      args,
      s,
    );
  }
  if (name === "startsWith" || name === "endsWith") {
    if (args.length !== 1) {
      throw new Error(`${name}(str) requires 1 argument at ${tok.line}:${tok.col}`);
    }
    const opName = name === "startsWith" ? "stringStartsWith" : "stringEndsWith";
    const argKey = name === "startsWith" ? "prefix" : "suffix";
    return makeSyntheticUnaryLambda(
      (x) => ({
        kind: "call",
        op: opName,
        args: [
          { key: "text", value: x },
          { key: argKey, value: args[0] },
        ],
      }),
      args,
      s,
    );
  }
  if (name === "prop") {
    if (args.length !== 1) {
      throw new Error(`prop(key) requires 1 argument at ${tok.line}:${tok.col}`);
    }
    return makeSyntheticUnaryLambda(
      (x) =>
        args[0].kind === "string"
          ? { kind: "dot_access", base: x, field: args[0].value }
          : { kind: "index_access", base: x, index: args[0] },
      args,
      s,
    );
  }
  if (name === "at") {
    if (args.length !== 1) {
      throw new Error(`at(index) requires 1 argument at ${tok.line}:${tok.col}`);
    }
    return makeSyntheticUnaryLambda(
      (x) => ({ kind: "index_access", base: x, index: args[0] }),
      args,
      s,
    );
  }
  if (name === "equals" || name === "eq") {
    if (args.length !== 1) {
      throw new Error(`${name}(value) requires 1 argument at ${tok.line}:${tok.col}`);
    }
    return makeSyntheticUnaryLambda(
      (x) => ({ kind: "binary_op", op: "==", left: x, right: args[0] }),
      args,
      s,
    );
  }
  // defaultTo
  if (args.length !== 1) {
    throw new Error(`defaultTo(fallback) requires 1 argument at ${tok.line}:${tok.col}`);
  }
  return makeSyntheticUnaryLambda(
    (x) => ({ kind: "binary_op", op: "??", left: x, right: args[0] }),
    args,
    s,
  );
};

const parseHofFnExpr = (
  s: ParserState,
): {
  fn: Value;
  captures?: ReadonlyArray<{ key: string; value: Value }>;
} => {
  const prevAllow = s.allowLambdaCapture;
  s.allowLambdaCapture = true;
  const fn = parseExpr(s);
  s.allowLambdaCapture = prevAllow;
  if (fn.kind === "reference") {
    // Allow bare point-free combinators or builtin unary ops inside HOFs
    // (e.g. map(toLowerCase), filter(isString), map(trim)).
    if (
      !s.userFns.has(fn.name) &&
      !s.locals.has(fn.name) &&
      !s.params.has(fn.name) &&
      !/^__lambda_\d+$/.test(fn.name)
    ) {
      const comb = buildUnaryCombinatorExpr(fn.name, { kind: "reference", name: "x" });
      if (comb) {
        const wrapName = `__lambda_${s.lambdaCounter++}`;
        s.lambdas.push({
          name: wrapName,
          params: [{ name: "x", type: { kind: "primitive", name: "inferred" } }],
          body: [],
          returnValue: comb,
          returnType: { kind: "primitive", name: "inferred" },
        });
        return { fn: { kind: "reference", name: wrapName } };
      }
      if (s.unaryFields.has(fn.name)) {
        const wrapName = `__lambda_${s.lambdaCounter++}`;
        const field = s.unaryFields.get(fn.name)!;
        s.lambdas.push({
          name: wrapName,
          params: [{ name: "x", type: { kind: "primitive", name: "inferred" } }],
          body: [],
          returnValue: {
            kind: "call",
            op: fn.name,
            args: [{ key: field, value: { kind: "reference", name: "x" } }],
          },
          returnType: { kind: "primitive", name: "inferred" },
        });
        return { fn: { kind: "reference", name: wrapName } };
      }
    }
    const capNames = s.lambdaCaptures.get(fn.name);
    if (capNames && capNames.length > 0) {
      return {
        fn,
        captures: capNames.map((key) => ({
          key,
          value: { kind: "reference", name: key },
        })),
      };
    }
  }
  return { fn };
};

type HofKind =
  | "map"
  | "filter"
  | "reduce"
  | "some"
  | "every"
  | "find"
  | "flatMap"
  | "sortBy";

const buildHofValue = (
  kind: HofKind,
  fn: Value,
  array: Value,
  captures: ReadonlyArray<{ key: string; value: Value }> | undefined,
  initial: Value | undefined,
  s: ParserState,
): Value => {
  if (kind === "map" || kind === "filter") {
    return captures ? { kind, fn, array, captures } : { kind, fn, array };
  }
  if (kind === "reduce") {
    const init = initial!;
    return captures
      ? { kind: "reduce", fn, initial: init, array, captures }
      : { kind: "reduce", fn, initial: init, array };
  }
  if (kind === "sortBy") {
    if (array.kind === "reference") {
      const keys: Value = captures
        ? { kind: "map", fn, array, captures }
        : { kind: "map", fn, array };
      return {
        kind: "call",
        op: "arraySortBy",
        args: [
          { key: "items", value: array },
          { key: "keys", value: keys },
        ],
      };
    }
    const sortLambda = `__lambda_${s.lambdaCounter++}`;
    const capList = captures ?? [];
    const capNames = new Set(capList.map((c) => c.key));
    const xsParam = (() => {
      if (!capNames.has("xs")) return "xs";
      let n = 0;
      while (capNames.has(`xs${n}`)) n++;
      return `xs${n}`;
    })();
    const xsRef: Value = { kind: "reference", name: xsParam };
    const forwardedCaptures = capList.length > 0
      ? capList.map((c) => ({
        key: c.key,
        value: { kind: "reference" as const, name: c.key },
      }))
      : undefined;
    const keys: Value = forwardedCaptures
      ? { kind: "map", fn, array: xsRef, captures: forwardedCaptures }
      : { kind: "map", fn, array: xsRef };
    s.lambdas.push({
      name: sortLambda,
      params: [
        { name: xsParam, type: { kind: "primitive", name: "inferred" } },
        ...capList.map((c) => ({
          name: c.key,
          type: { kind: "primitive" as const, name: "inferred" as const },
        })),
      ],
      body: [],
      returnValue: {
        kind: "call",
        op: "arraySortBy",
        args: [
          { key: "items", value: xsRef },
          { key: "keys", value: keys },
        ],
      },
      returnType: { kind: "primitive", name: "inferred" },
    });
    return {
      kind: "user_call",
      fn: sortLambda,
      args: [
        { key: xsParam, value: array },
        ...capList.map((c) => ({ key: c.key, value: c.value })),
      ],
    };
  }
  if (kind === "flatMap") {
    const mapped: Value = captures
      ? { kind: "map", fn, array, captures }
      : { kind: "map", fn, array };
    return {
      kind: "call",
      op: "arrayConcat",
      args: [{ key: "parts", value: mapped }],
    };
  }
  if (kind === "every") {
    const mapped: Value = captures
      ? { kind: "map", fn, array, captures }
      : { kind: "map", fn, array };
    const andLambda = `__lambda_${s.lambdaCounter++}`;
    s.lambdas.push({
      name: andLambda,
      params: [
        { name: "acc", type: { kind: "primitive", name: "boolean" } },
        { name: "el", type: { kind: "primitive", name: "inferred" } },
      ],
      body: [],
      returnValue: {
        kind: "ternary",
        condition: { kind: "reference", name: "acc" },
        then: {
          kind: "ternary",
          condition: { kind: "reference", name: "el" },
          then: { kind: "boolean", value: true },
          else: { kind: "boolean", value: false },
        },
        else: { kind: "boolean", value: false },
      },
      returnType: { kind: "primitive", name: "boolean" },
    });
    return {
      kind: "reduce",
      fn: { kind: "reference", name: andLambda },
      initial: { kind: "boolean", value: true },
      array: mapped,
    };
  }
  const filtered: Value = captures
    ? { kind: "filter", fn, array, captures }
    : { kind: "filter", fn, array };
  if (kind === "find") {
    return {
      kind: "index_access",
      base: filtered,
      index: { kind: "number", value: 0 },
    };
  }
  // some
  return {
    kind: "binary_op",
    op: ">",
    left: { kind: "dot_access", base: filtered, field: "length" },
    right: { kind: "number", value: 0 },
  };
};

const collectFreeLocalRefs = (
  v: Value,
  s: ParserState,
  out: Set<string>,
): void => {
  switch (v.kind) {
    case "reference":
      if (s.locals.has(v.name) || s.params.has(v.name) || s.capturedOuterLocals.has(v.name)) {
        out.add(v.name);
      }
      break;
    case "dot_access":
      collectFreeLocalRefs(v.base, s, out);
      break;
    case "index_access":
      collectFreeLocalRefs(v.base, s, out);
      collectFreeLocalRefs(v.index, s, out);
      break;
    case "array":
      v.elements.forEach((e) => collectFreeLocalRefs(e, s, out));
      break;
    case "object":
      v.fields.forEach((f) => collectFreeLocalRefs(f.value, s, out));
      break;
    case "binary_op":
      collectFreeLocalRefs(v.left, s, out);
      collectFreeLocalRefs(v.right, s, out);
      break;
    case "unary_op":
      collectFreeLocalRefs(v.operand, s, out);
      break;
    case "ternary":
      collectFreeLocalRefs(v.condition, s, out);
      collectFreeLocalRefs(v.then, s, out);
      collectFreeLocalRefs(v.else, s, out);
      break;
    case "call":
    case "user_call":
      v.args.forEach((a) => collectFreeLocalRefs(a.value, s, out));
      break;
    case "dag_call":
      collectFreeLocalRefs(v.fn, s, out);
      v.args.forEach((a) => collectFreeLocalRefs(a.value, s, out));
      break;
    case "map":
    case "filter":
      collectFreeLocalRefs(v.fn, s, out);
      collectFreeLocalRefs(v.array, s, out);
      v.captures?.forEach((c) => collectFreeLocalRefs(c.value, s, out));
      break;
    case "reduce":
      collectFreeLocalRefs(v.fn, s, out);
      collectFreeLocalRefs(v.initial, s, out);
      collectFreeLocalRefs(v.array, s, out);
      v.captures?.forEach((c) => collectFreeLocalRefs(c.value, s, out));
      break;
    case "override":
      if (
        s.locals.has(v.target) || s.params.has(v.target) ||
        s.capturedOuterLocals.has(v.target)
      ) {
        out.add(v.target);
      }
      break;
    default:
      break;
  }
};

const makeCurriedHofLambda = (
  kind: HofKind,
  fn: Value,
  captures: ReadonlyArray<{ key: string; value: Value }> | undefined,
  initial: Value | undefined,
  s: ParserState,
): Value => {
  const lambdaName = `__lambda_${s.lambdaCounter++}`;
  const capSet = new Set<string>();
  for (const c of captures ?? []) capSet.add(c.key);
  if (initial) collectFreeLocalRefs(initial, s, capSet);
  const capNames = [...capSet];
  let xsParam = "xs";
  let n = 0;
  while (capSet.has(xsParam)) xsParam = `xs${n++}`;
  const xsRef: Value = { kind: "reference", name: xsParam };
  const forwardedCaptures = captures && captures.length > 0
    ? captures.map((c) => ({
      key: c.key,
      value: { kind: "reference" as const, name: c.key },
    }))
    : undefined;
  const bodyExpr = buildHofValue(kind, fn, xsRef, forwardedCaptures, initial, s);
  s.lambdas.push({
    name: lambdaName,
    params: [
      { name: xsParam, type: { kind: "primitive", name: "inferred" } },
      ...capNames.map((name) => ({
        name,
        type: { kind: "primitive" as const, name: "inferred" as const },
      })),
    ],
    body: [],
    returnValue: bodyExpr,
    returnType: { kind: "primitive", name: "inferred" },
  });
  if (capNames.length > 0) {
    s.lambdaCaptures.set(lambdaName, capNames);
    if (s.currentCaptures) {
      for (const c of capNames) {
        if (!s.locals.has(c) && s.capturedOuterLocals.has(c)) {
          s.currentCaptures.add(c);
        }
      }
    }
  }
  return { kind: "reference", name: lambdaName };
};

const maybeInvokeSyntheticLambda = (
  lambdaRef: Value,
  s: ParserState,
): Value => {
  if (peek(s).kind !== "(" || lambdaRef.kind !== "reference") return lambdaRef;
  const lambdaDef = s.lambdas.find((f) => f.name === lambdaRef.name);
  if (!lambdaDef) return lambdaRef;
  advance(s); // '('
  const argVal = parseExpr(s);
  if (peek(s).kind === ",") advance(s);
  expect(s, ")");
  const capNames = s.lambdaCaptures.get(lambdaRef.name) ?? [];
  return {
    kind: "user_call",
    fn: lambdaRef.name,
    args: [
      { key: lambdaDef.params[0].name, value: argVal },
      ...capNames.map((k) => ({ key: k, value: { kind: "reference" as const, name: k } })),
    ],
  };
};

const isPipeCallableValue = (
  v: Value,
  wasSyntheticOrArrow: boolean,
  s: ParserState,
): boolean => {
  if (wasSyntheticOrArrow) return true;
  if (v.kind === "reference") {
    if (/^__lambda_\d+$/.test(v.name)) return true;
    if (s.localLambdaFns.has(v.name)) return true;
    if (!s.locals.has(v.name) && !s.params.has(v.name)) {
      if (
        s.userFns.has(v.name) || s.unaryFields.has(v.name) ||
        POINT_FREE_UNARY_COMBINATORS.has(v.name)
      ) {
        return true;
      }
    }
  }
  return false;
};

const isSimplePipeAcc = (v: Value): boolean =>
  v.kind === "reference" || v.kind === "string" || v.kind === "number" ||
  v.kind === "boolean" || v.kind === "null" || v.kind === "undefined";

const countVarRefs = (v: Value, name: string): number => {
  switch (v.kind) {
    case "string":
    case "number":
    case "boolean":
    case "null":
    case "undefined":
    case "override":
      return 0;
    case "reference":
      return v.name === name ? 1 : 0;
    case "dot_access":
      return countVarRefs(v.base, name);
    case "index_access":
      return countVarRefs(v.base, name) + countVarRefs(v.index, name);
    case "array":
      return v.elements.reduce((n, e) => n + countVarRefs(e, name), 0);
    case "object":
      return v.fields.reduce((n, f) => n + countVarRefs(f.value, name), 0);
    case "call":
    case "user_call":
      return v.args.reduce((n, a) => n + countVarRefs(a.value, name), 0);
    case "dag_call":
      return countVarRefs(v.fn, name) +
        v.args.reduce((n, a) => n + countVarRefs(a.value, name), 0);
    case "binary_op":
      return countVarRefs(v.left, name) + countVarRefs(v.right, name);
    case "unary_op":
      return countVarRefs(v.operand, name);
    case "ternary":
      return countVarRefs(v.condition, name) + countVarRefs(v.then, name) +
        countVarRefs(v.else, name);
    case "map":
    case "filter":
      return countVarRefs(v.fn, name) + countVarRefs(v.array, name) +
        (v.captures?.reduce((n, c) => n + countVarRefs(c.value, name), 0) ?? 0);
    case "reduce":
      return countVarRefs(v.fn, name) + countVarRefs(v.initial, name) +
        countVarRefs(v.array, name) +
        (v.captures?.reduce((n, c) => n + countVarRefs(c.value, name), 0) ?? 0);
  }
};

const substituteVar = (v: Value, name: string, repl: Value): Value => {
  switch (v.kind) {
    case "string":
    case "number":
    case "boolean":
    case "null":
    case "undefined":
    case "override":
      return v;
    case "reference":
      return v.name === name ? repl : v;
    case "dot_access":
      return { ...v, base: substituteVar(v.base, name, repl) };
    case "index_access":
      return {
        ...v,
        base: substituteVar(v.base, name, repl),
        index: substituteVar(v.index, name, repl),
      };
    case "array":
      return {
        kind: "array",
        elements: v.elements.map((e) => substituteVar(e, name, repl)),
      };
    case "object":
      return {
        kind: "object",
        fields: v.fields.map((f) => ({
          key: f.key,
          value: substituteVar(f.value, name, repl),
        })),
      };
    case "call":
      return {
        kind: "call",
        op: v.op,
        args: v.args.map((a) => ({
          key: a.key,
          value: substituteVar(a.value, name, repl),
        })),
      };
    case "user_call":
      return {
        kind: "user_call",
        fn: v.fn,
        args: v.args.map((a) => ({
          key: a.key,
          value: substituteVar(a.value, name, repl),
        })),
      };
    case "dag_call":
      return {
        kind: "dag_call",
        fn: substituteVar(v.fn, name, repl),
        args: v.args.map((a) => ({
          key: a.key,
          value: substituteVar(a.value, name, repl),
        })),
      };
    case "binary_op":
      return {
        kind: "binary_op",
        op: v.op,
        left: substituteVar(v.left, name, repl),
        right: substituteVar(v.right, name, repl),
      };
    case "unary_op":
      return {
        kind: "unary_op",
        op: v.op,
        operand: substituteVar(v.operand, name, repl),
      };
    case "ternary":
      return {
        kind: "ternary",
        condition: substituteVar(v.condition, name, repl),
        then: substituteVar(v.then, name, repl),
        else: substituteVar(v.else, name, repl),
      };
    case "map":
      return {
        kind: "map",
        fn: substituteVar(v.fn, name, repl),
        array: substituteVar(v.array, name, repl),
        ...(v.captures
          ? {
            captures: v.captures.map((c) => ({
              key: c.key,
              value: substituteVar(c.value, name, repl),
            })),
          }
          : {}),
      };
    case "filter":
      return {
        kind: "filter",
        fn: substituteVar(v.fn, name, repl),
        array: substituteVar(v.array, name, repl),
        ...(v.captures
          ? {
            captures: v.captures.map((c) => ({
              key: c.key,
              value: substituteVar(c.value, name, repl),
            })),
          }
          : {}),
      };
    case "reduce":
      return {
        kind: "reduce",
        fn: substituteVar(v.fn, name, repl),
        initial: substituteVar(v.initial, name, repl),
        array: substituteVar(v.array, name, repl),
        ...(v.captures
          ? {
            captures: v.captures.map((c) => ({
              key: c.key,
              value: substituteVar(c.value, name, repl),
            })),
          }
          : {}),
      };
  }
};

const applyPipeStage = (
  stage: Value,
  acc: Value,
  s: ParserState,
  useForwardedCaptures: boolean,
): Value => {
  if (stage.kind === "reference") {
    const lambdaIdx = s.lambdas.findIndex((f) => f.name === stage.name);
    if (lambdaIdx >= 0) {
      const lambdaDef = s.lambdas[lambdaIdx];
      const capNames = s.lambdaCaptures.get(stage.name) ?? [];
      // Beta-reduce single-expression synthetic combinator lambdas directly
      // into the pipeline AST so pipe() has zero extra call-frame overhead.
      if (
        /^__lambda_\d+$/.test(stage.name) &&
        !s.localLambdaFns.has(stage.name) &&
        !s.locals.has(stage.name) &&
        lambdaDef.body.length === 0 &&
        lambdaDef.params.length === 1 + capNames.length
      ) {
        const paramName = lambdaDef.params[0].name;
        if (
          isSimplePipeAcc(acc) ||
          countVarRefs(lambdaDef.returnValue, paramName) <= 1
        ) {
          s.lambdas.splice(lambdaIdx, 1);
          s.lambdaCaptures.delete(stage.name);
          return substituteVar(lambdaDef.returnValue, paramName, acc);
        }
      }
      return {
        kind: "user_call",
        fn: stage.name,
        args: [
          { key: lambdaDef.params[0].name, value: acc },
          ...capNames.map((k) => ({
            key: k,
            value: { kind: "reference" as const, name: k },
          })),
        ],
      };
    }
    if (s.localLambdaFns.has(stage.name)) {
      const meta = s.localLambdaFns.get(stage.name)!;
      return {
        kind: "dag_call",
        fn: stage,
        args: [{ key: meta.names[0] ?? "__arg0", value: acc }],
      };
    }
    if (!s.locals.has(stage.name) && !s.params.has(stage.name)) {
      const userMeta = s.userFns.get(stage.name);
      if (userMeta) {
        return {
          kind: "user_call",
          fn: stage.name,
          args: [{ key: userMeta.names[0] ?? "__arg0", value: acc }],
        };
      }
      const combExpr = buildUnaryCombinatorExpr(stage.name, acc);
      if (combExpr) return combExpr;
      const unaryField = s.unaryFields.get(stage.name);
      if (unaryField !== undefined) {
        return {
          kind: "call",
          op: stage.name,
          args: [{ key: unaryField, value: acc }],
        };
      }
    }
    if (useForwardedCaptures || s.locals.has(stage.name) || s.params.has(stage.name)) {
      return {
        kind: "dag_call",
        fn: stage,
        args: [{ key: "__arg0", value: acc }],
      };
    }
  }
  return {
    kind: "dag_call",
    fn: stage,
    args: [{ key: "__arg0", value: acc }],
  };
};

const parsePipeExpr = (s: ParserState, pipeTok: Token): Value => {
  expect(s, "(");
  const rawArgs: Array<{ value: Value; callableHint: boolean }> = [];
  const prevAllow = s.allowLambdaCapture;
  while (peek(s).kind !== ")") {
    if (rawArgs.length > 0) {
      expect(s, ",");
      if (peek(s).kind === ")") break;
    }
    const startTok = peek(s);
    const arrowHint = isArrowFunctionStart(s);
    const curriedHofHint =
      (startTok.kind === "map" || startTok.kind === "filter" ||
        startTok.kind === "reduce" ||
        (isIdentLike(startTok.kind) &&
          (startTok.value === "pipe" || startTok.value === "some" ||
            startTok.value === "every" || startTok.value === "find" ||
            startTok.value === "flatMap" || startTok.value === "sortBy" ||
            POINT_FREE_CALL_COMBINATORS.has(startTok.value) ||
            startTok.value === "split" || startTok.value === "join" ||
            startTok.value === "slice")));
    // Enable lambda capture for pipeline stages (and for arg0 if it's a stage)
    s.allowLambdaCapture = rawArgs.length > 0 || arrowHint || curriedHofHint
      ? true
      : prevAllow;
    const val = parseExpr(s);
    s.allowLambdaCapture = prevAllow;
    const callableHint = arrowHint ||
      (curriedHofHint && val.kind === "reference" && /^__lambda_\d+$/.test(val.name));
    rawArgs.push({ value: val, callableHint });
  }
  expect(s, ")");
  if (rawArgs.length === 0) {
    throw new Error(
      `pipe() requires at least one argument at ${pipeTok.line}:${pipeTok.col}`,
    );
  }
  const first = rawArgs[0];
  const isPointFree = isPipeCallableValue(first.value, first.callableHint, s);
  if (!isPointFree) {
    // Value-first pipeline: pipe(value, f1, f2, ...)
    let acc = first.value;
    for (let i = 1; i < rawArgs.length; i++) {
      acc = applyPipeStage(rawArgs[i].value, acc, s, false);
    }
    return acc;
  }
  // Point-free reverse composition: pipe(f1, f2, ...) -> (input) => fN(...f2(f1(input)))
  if (rawArgs.length === 1 && first.value.kind === "reference" && /^__lambda_\d+$/.test(first.value.name)) {
    return maybeInvokeSyntheticLambda(first.value, s);
  }
  const pipeName = `__lambda_${s.lambdaCounter++}`;
  const capSet = new Set<string>();
  for (const st of rawArgs) {
    if (st.value.kind === "reference") {
      const caps = s.lambdaCaptures.get(st.value.name);
      if (caps) for (const c of caps) capSet.add(c);
      if (s.localLambdaFns.has(st.value.name) || s.locals.has(st.value.name) || s.params.has(st.value.name)) {
        capSet.add(st.value.name);
      }
    } else {
      collectFreeLocalRefs(st.value, s, capSet);
    }
  }
  const capNames = [...capSet];
  let inputParam = "input";
  let n = 0;
  while (capSet.has(inputParam)) inputParam = `input${n++}`;
  let acc: Value = { kind: "reference", name: inputParam };
  for (const st of rawArgs) {
    acc = applyPipeStage(st.value, acc, s, true);
  }
  s.lambdas.push({
    name: pipeName,
    params: [
      { name: inputParam, type: { kind: "primitive", name: "inferred" } },
      ...capNames.map((name) => ({
        name,
        type: { kind: "primitive" as const, name: "inferred" as const },
      })),
    ],
    body: [],
    returnValue: acc,
    returnType: { kind: "primitive", name: "inferred" },
  });
  if (capNames.length > 0) {
    s.lambdaCaptures.set(pipeName, capNames);
    if (s.currentCaptures) {
      for (const c of capNames) {
        if (!s.locals.has(c) && s.capturedOuterLocals.has(c)) {
          s.currentCaptures.add(c);
        }
      }
    }
  }
  return maybeInvokeSyntheticLambda({ kind: "reference", name: pipeName }, s);
};

type TagAttrEntry =
  | { readonly kind: "attr"; readonly name: string; readonly value: Value }
  | { readonly kind: "spread"; readonly value: Value };

const combineObjectSegments = (segments: readonly Value[]): Value => {
  if (segments.length === 0) return { kind: "object", fields: [] };
  const initial: Value = segments[0].kind === "object" ? segments[0] : {
    kind: "dot_access",
    base: {
      kind: "call",
      op: "merge",
      args: [
        { key: "a", value: { kind: "object", fields: [] } },
        { key: "b", value: segments[0] },
      ],
    },
    field: "result",
  };
  return segments.slice(1).reduce<Value>(
    (acc, seg) => ({
      kind: "dot_access",
      base: {
        kind: "call",
        op: "merge",
        args: [
          { key: "a", value: acc },
          { key: "b", value: seg },
        ],
      },
      field: "result",
    }),
    initial,
  );
};

const isTagEventAttr = (name: string): boolean =>
  (name.length > 2 &&
    name.startsWith("on") &&
    name[2] >= "A" &&
    name[2] <= "Z") ||
  name.startsWith("on-");

const tagEventName = (name: string): string =>
  name.startsWith("on-")
    ? name.slice(3).toLowerCase()
    : name.slice(2).toLowerCase();

const parseTagAttrExpr = (s: ParserState, attrName: string): Value => {
  if (isTagEventAttr(attrName)) {
    if (isArrowFunctionStart(s)) {
      const tok = peek(s);
      throw new Error(
        `Inline arrow functions are not supported in UI tag event attribute '${attrName}' at ${tok.line}:${tok.col}. Define a named function (e.g. \`handle = (payload) => ...\`) and pass \`${attrName}={handle}\`.`,
      );
    }
    const tok = peek(s);
    if (
      tok.kind === "ident" &&
      s.tokens[s.pos + 1]?.kind === "}" &&
      !s.locals.has(tok.value) &&
      !s.capturedOuterLocals.has(tok.value)
    ) {
      advance(s);
      return { kind: "string", value: tok.value };
    }
  }
  return parseExpr(s);
};

const parseTagChildren = (s: ParserState): readonly Value[] => {
  const children: Value[] = [];
  while (
    peek(s).kind !== "tag_close_open" &&
    peek(s).kind !== "frag_close" &&
    peek(s).kind !== "eof"
  ) {
    const tok = peek(s);
    if (tok.kind === "tag_text") {
      advance(s);
      children.push({ kind: "string", value: tok.value });
    } else if (tok.kind === "tag_open") {
      children.push(parseTagElement(s));
    } else if (tok.kind === "frag_open") {
      children.push(parseTagFragment(s));
    } else if (tok.kind === "{") {
      advance(s);
      if (peek(s).kind === "}") {
        advance(s);
        continue;
      }
      const expr = parseExpr(s);
      expect(s, "}");
      children.push(expr);
    } else {
      throw new Error(
        `Unexpected token '${
          tok.value || tok.kind
        }' inside UI tag children at ${tok.line}:${tok.col}`,
      );
    }
  }
  return children;
};

const buildPropsValueFromEntries = (
  entries: readonly TagAttrEntry[],
  extraFields: ReadonlyArray<{ key: string; value: Value }> = [],
): Value => {
  const segments: Value[] = [];
  const pending: Array<{ key: string; value: Value }> = [];
  const flush = (): void => {
    if (pending.length > 0) {
      segments.push({ kind: "object", fields: [...pending] });
      pending.length = 0;
    }
  };
  entries.forEach((entry) => {
    if (entry.kind === "spread") {
      flush();
      segments.push(entry.value);
    } else {
      pending.push({ key: entry.name, value: entry.value });
    }
  });
  extraFields.forEach((f) => pending.push(f));
  if (segments.length === 0) {
    return { kind: "object", fields: pending };
  }
  flush();
  return combineObjectSegments(segments);
};

const parseTagFragment = (s: ParserState): Value =>
  withDepth(s, () => {
    expect(s, "frag_open");
    const children = parseTagChildren(s);
    expect(s, "frag_close");
    return { kind: "array", elements: children };
  });

const parseTagElement = (s: ParserState): Value =>
  withDepth(s, () => {
    const openTok = expect(s, "tag_open");
    const tagName = expect(s, "tag_ident").value;
    const entries: TagAttrEntry[] = [];

    while (
      peek(s).kind !== "tag_self_close" &&
      peek(s).kind !== "tag_end" &&
      peek(s).kind !== "eof"
    ) {
      if (peek(s).kind === "{") {
        advance(s);
        expect(s, "...");
        const spreadVal = parseExpr(s);
        expect(s, "}");
        entries.push({ kind: "spread", value: spreadVal });
        continue;
      }
      const attrName = expect(s, "tag_ident").value;
      if (peek(s).kind === "=") {
        advance(s);
        if (peek(s).kind === "string") {
          entries.push({
            kind: "attr",
            name: attrName,
            value: { kind: "string", value: advance(s).value },
          });
        } else if (peek(s).kind === "{") {
          advance(s);
          const expr = parseTagAttrExpr(s, attrName);
          expect(s, "}");
          entries.push({ kind: "attr", name: attrName, value: expr });
        } else {
          const bad = peek(s);
          throw new Error(
            `Expected string literal or '{...}' for UI tag attribute '${attrName}' at ${bad.line}:${bad.col}`,
          );
        }
      } else {
        entries.push({
          kind: "attr",
          name: attrName,
          value: { kind: "boolean", value: true },
        });
      }
    }

    const children: readonly Value[] = peek(s).kind === "tag_self_close"
      ? (advance(s), [])
      : (() => {
        expect(s, "tag_end");
        const ch = parseTagChildren(s);
        expect(s, "tag_close_open");
        const closeName = expect(s, "tag_ident").value;
        if (closeName !== tagName) {
          throw new Error(
            `Mismatched UI closing tag </${closeName}> for <${tagName}> opened at ${openTok.line}:${openTok.col}`,
          );
        }
        expect(s, "tag_end");
        return ch;
      })();

    if (tagName === "Fragment" && !s.userFns.has("Fragment")) {
      return { kind: "array", elements: children };
    }

    const isCapitalized = tagName[0] >= "A" && tagName[0] <= "Z";
    if (isCapitalized && s.userFns.has(tagName)) {
      const fnInfo = s.userFns.get(tagName)!;
      const childExtra = children.length > 0
        ? [{
          key: "children",
          value: { kind: "array" as const, elements: children },
        }]
        : [];
      const hasSpread = entries.some((e) => e.kind === "spread");
      const attrNames = new Set(
        entries
          .filter((e): e is Extract<TagAttrEntry, { kind: "attr" }> =>
            e.kind === "attr"
          )
          .map((e) => e.name),
      );
      if (
        hasSpread ||
        (fnInfo.names.length === 1 &&
          !attrNames.has(fnInfo.names[0]) &&
          !(children.length > 0 && fnInfo.names[0] === "children"))
      ) {
        const paramName = fnInfo.names[0] ?? "props";
        return {
          kind: "user_call",
          fn: tagName,
          args: [
            {
              key: paramName,
              value: buildPropsValueFromEntries(entries, childExtra),
            },
          ],
        };
      }
      const directArgs = [
        ...entries
          .filter((e): e is Extract<TagAttrEntry, { kind: "attr" }> =>
            e.kind === "attr"
          )
          .map((e) => ({ key: e.name, value: e.value })),
        ...childExtra,
      ];
      return { kind: "user_call", fn: tagName, args: directArgs };
    }

    const lowerTag = tagName.toLowerCase();
    const topFields: Array<{ key: string; value: Value }> = [
      { key: "tag", value: { kind: "string", value: lowerTag } },
    ];
    const onFields: Array<{ key: string; value: Value }> = [];
    const attrEntries: TagAttrEntry[] = [];

    entries.forEach((entry) => {
      if (entry.kind === "spread") {
        attrEntries.push(entry);
        return;
      }
      const { name, value } = entry;
      if (isTagEventAttr(name)) {
        onFields.push({ key: tagEventName(name), value });
      } else if (
        name === "columns" ||
        name === "rows" ||
        name === "props" ||
        name === "rawHtml"
      ) {
        topFields.push({ key: name, value });
      } else if (
        (name === "title" || name === "subtitle") &&
        (lowerTag === "card" || lowerTag === "page")
      ) {
        topFields.push({ key: name, value });
      } else if (
        (name === "label" || name === "value") &&
        lowerTag === "stat"
      ) {
        topFields.push({ key: name, value });
      } else if (
        (name === "html" || name === "content") &&
        (lowerTag === "raw_html" || lowerTag === "rawhtml" ||
          lowerTag === "html")
      ) {
        topFields.push({ key: name, value });
      } else {
        const normalizedAttr = name === "className"
          ? "class"
          : name === "htmlFor"
          ? "for"
          : name;
        attrEntries.push({ kind: "attr", name: normalizedAttr, value });
      }
    });

    if (attrEntries.length > 0) {
      topFields.push({
        key: "attrs",
        value: buildPropsValueFromEntries(attrEntries),
      });
    }
    if (onFields.length > 0) {
      topFields.push({
        key: "on",
        value: { kind: "object", fields: onFields },
      });
    }
    if (children.length > 0) {
      topFields.push({
        key: "children",
        value: { kind: "array", elements: children },
      });
    }
    return { kind: "object", fields: topFields };
  });

const rejectUnsupportedUnaryCall = (tok: Token): never => {
  if (tok.value === "for" || tok.value === "while") {
    throw new Error(
      `Safescript does not support '${tok.value}' loops at ${tok.line}:${tok.col}. Safescript has no loops — use map(fn, arr), filter(fn, arr), or reduce(fn, initial, arr) for iteration. ${SYNTAX_REF_HINT}`,
    );
  }
  if (tok.value === "fetch") {
    throw new Error(
      `Safescript does not support 'fetch' at ${tok.line}:${tok.col}. Use the built-in 'httpRequest' op instead (e.g. httpRequest("https://...") or httpRequest({ url: "...", headers: { ... } })). ${SYNTAX_REF_HINT}`,
    );
  }
  if (Object.hasOwn(BUILTIN_SIGNATURES, tok.value)) {
    throw new Error(
      `Op '${tok.value}' does not support unary call syntax at ${tok.line}:${tok.col}`,
    );
  }
  throw new Error(
    `Unknown op or function '${tok.value}' at ${tok.line}:${tok.col}. ${SYNTAX_REF_HINT}`,
  );
};

const parsePrimary = (s: ParserState): Value => {
  if (isArrowFunctionStart(s)) {
    return parseLambda(s);
  }
  const tok = peek(s);
  if (tok.kind === "tag_open") {
    return parseTagElement(s);
  }
  if (tok.kind === "frag_open") {
    return parseTagFragment(s);
  }
  if (tok.kind === "string") {
    advance(s);
    return { kind: "string", value: tok.value };
  }
  if (tok.kind === "tmpl_head") {
    return parseTemplateLiteral(s);
  }
  if (tok.kind === "number") {
    advance(s);
    return { kind: "number", value: Number(tok.value) };
  }
  if (tok.kind === "true") {
    advance(s);
    return { kind: "boolean", value: true };
  }
  if (tok.kind === "false") {
    advance(s);
    return { kind: "boolean", value: false };
  }
  if (tok.kind === "null") {
    advance(s);
    return { kind: "null" };
  }
  if (tok.kind === "undefined") {
    advance(s);
    return { kind: "undefined" };
  }
  if (tok.kind === "[") {
    return parseArrayLiteral(s);
  }
  if (tok.kind === "{") {
    return parseObjectLiteral(s);
  }
  if (tok.kind === "(") {
    advance(s);
    const inner = parseExpr(s);
    expect(s, ")");
    return inner;
  }
  if (tok.kind === "map" || tok.kind === "filter") {
    advance(s);
    expect(s, "(");
    const { fn, captures } = parseHofFnExpr(s);
    if (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === ")") {
        advance(s);
        return maybeInvokeSyntheticLambda(
          makeCurriedHofLambda(tok.kind, fn, captures, undefined, s),
          s,
        );
      }
      const array = parseExpr(s);
      if (peek(s).kind === ",") advance(s);
      expect(s, ")");
      return buildHofValue(tok.kind, fn, array, captures, undefined, s);
    }
    expect(s, ")");
    return maybeInvokeSyntheticLambda(
      makeCurriedHofLambda(tok.kind, fn, captures, undefined, s),
      s,
    );
  }
  if (tok.kind === "reduce") {
    advance(s);
    expect(s, "(");
    const { fn, captures } = parseHofFnExpr(s);
    expect(s, ",");
    const initial = parseExpr(s);
    if (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === ")") {
        advance(s);
        return maybeInvokeSyntheticLambda(
          makeCurriedHofLambda("reduce", fn, captures, initial, s),
          s,
        );
      }
      const array = parseExpr(s);
      if (peek(s).kind === ",") advance(s);
      expect(s, ")");
      return buildHofValue("reduce", fn, array, captures, initial, s);
    }
    expect(s, ")");
    return maybeInvokeSyntheticLambda(
      makeCurriedHofLambda("reduce", fn, captures, initial, s),
      s,
    );
  }
  if (isIdentLike(tok.kind)) {
    advance(s);
    const constant = !s.locals.has(tok.value)
      ? s.consts.get(tok.value)
      : undefined;
    if (constant !== undefined) {
      return constant;
    }
    // Function call: either a user-declared function or a builtin op.
    if (peek(s).kind === "(") {
      // Native pipe(...) reverse composition / value-first pipeline
      if (
        tok.value === "pipe" &&
        !s.userFns.has("pipe") &&
        !s.locals.has("pipe") &&
        !s.params.has("pipe")
      ) {
        return parsePipeExpr(s, tok);
      }
      // Point-free combinator calls: ternary(...), replaceAll(...), regexReplace(...), prop(...), etc.
      if (
        POINT_FREE_CALL_COMBINATORS.has(tok.value) &&
        !s.userFns.has(tok.value) &&
        !s.locals.has(tok.value) &&
        !s.params.has(tok.value)
      ) {
        return parsePointFreeCombinatorCall(tok.value, tok, s);
      }
      // Direct call to unary combinators: isString(x), head(xs), tail(xs), toLowerCase(s), etc.
      if (
        POINT_FREE_UNARY_COMBINATORS.has(tok.value) &&
        !s.userFns.has(tok.value) &&
        !s.locals.has(tok.value) &&
        !s.params.has(tok.value)
      ) {
        advance(s); // '('
        const argVal = parseExpr(s);
        if (peek(s).kind === ",") advance(s);
        expect(s, ")");
        return buildUnaryCombinatorExpr(tok.value, argVal)!;
      }
      // Higher-order array sugar: some/every/find/flatMap/sortBy(fn[, array])
      if (
        (tok.value === "some" || tok.value === "every" ||
          tok.value === "find" || tok.value === "flatMap" ||
          tok.value === "sortBy") &&
        !s.userFns.has(tok.value) &&
        !s.locals.has(tok.value)
      ) {
        const hofKind = tok.value;
        advance(s); // consume '('
        const { fn, captures } = parseHofFnExpr(s);
        if (peek(s).kind === ",") {
          advance(s);
          if (peek(s).kind === ")") {
            advance(s);
            return maybeInvokeSyntheticLambda(
              makeCurriedHofLambda(hofKind, fn, captures, undefined, s),
              s,
            );
          }
          const array = parseExpr(s);
          if (peek(s).kind === ",") advance(s);
          expect(s, ")");
          return buildHofValue(hofKind, fn, array, captures, undefined, s);
        }
        expect(s, ")");
        return maybeInvokeSyntheticLambda(
          makeCurriedHofLambda(hofKind, fn, captures, undefined, s),
          s,
        );
      }
      // override(target, { key: replName, ... }) — special form, parsed
      // before generic call dispatch so the second arg's `{...}` is treated
      // as a replacement map of identifiers (not arbitrary value exprs).
      if (tok.value === "override") {
        advance(s); // consume '('
        const targetTok = expect(s, "ident");
        expect(s, ",");
        expect(s, "{");
        const replacements: Array<{ key: string; value: string }> = [];
        const seenKeys = new Set<string>();
        while (peek(s).kind !== "}") {
          if (replacements.length > 0) expect(s, ",");
          const keyTok = peek(s);
          const key = keyTok.kind === "string"
            ? advance(s).value
            : expectFieldName(s);
          if (seenKeys.has(key)) {
            throw new Error(
              `Duplicate replacement key '${key}' in override at ${keyTok.line}:${keyTok.col}`,
            );
          }
          seenKeys.add(key);
          expect(s, ":");
          const valTok = expect(s, "ident");
          if (!s.userFns.has(valTok.value)) {
            throw new Error(
              `override replacement '${valTok.value}' is not a user function at ${valTok.line}:${valTok.col}`,
            );
          }
          if (valTok.value === targetTok.value) {
            throw new Error(
              `override cannot self-reference target '${targetTok.value}' at ${valTok.line}:${valTok.col}`,
            );
          }
          replacements.push({ key, value: valTok.value });
        }
        expect(s, "}");
        expect(s, ")");
        if (replacements.length === 0) {
          throw new Error(
            `override requires at least one replacement at ${tok.line}:${tok.col}`,
          );
        }
        const overrideValue: Value = {
          kind: "override",
          target: targetTok.value,
          replacements,
        };
        // Direct invocation: override(...)(arg1: ..., arg2: ...). Reuse
        // user-call arg parsing against the target's params; the rewritten
        // Dag has the same param list as the original target.
        if (peek(s).kind === "(") {
          advance(s); // consume '('
          const targetParams = s.userFns.get(targetTok.value);
          if (targetParams) {
            const callValue = parseUserCallArgs(s, targetTok, targetParams);
            if (callValue.kind !== "user_call") {
              throw new Error(
                "internal: parseUserCallArgs returned non user_call",
              );
            }
            return {
              kind: "dag_call",
              fn: overrideValue,
              args: callValue.args,
            };
          }
          const callArgs = parseNormalCallArgs(s);
          return { kind: "dag_call", fn: overrideValue, args: callArgs };
        }
        return overrideValue;
      }
      advance(s);
      // Local-bound Dag or local arrow-function invocation takes lexical
      // precedence over top-level user functions when shadowed.
      if (s.locals.has(tok.value)) {
        const localMeta = s.localLambdaFns.get(tok.value);
        if (localMeta) {
          const callValue = parseUserCallArgs(s, tok, localMeta);
          if (callValue.kind !== "user_call") {
            throw new Error(
              "internal: parseUserCallArgs returned non user_call",
            );
          }
          return {
            kind: "dag_call",
            fn: { kind: "reference", name: tok.value },
            args: callValue.args,
          };
        }
        const args = peek(s).kind === ")"
          ? (advance(s), [])
          : peek(s).kind === "{"
          ? (() => {
            const a = parseObjectFields(s);
            expect(s, ")");
            return a;
          })()
          : (() => {
            throw new Error(
              `Local '${tok.value}' invocation requires named-args form '{k: v}' at ${tok.line}:${tok.col}`,
            );
          })();
        return {
          kind: "dag_call",
          fn: { kind: "reference", name: tok.value },
          args,
        };
      }
      const userMeta = s.userFns.get(tok.value);
      if (userMeta) {
        return parseUserCallArgs(s, tok, userMeta);
      }
      if (peek(s).kind === "{" && isSingleObjectArgClosedByParen(s)) {
        const saved = s.pos;
        advance(s);
        const firstInner = peek(s);
        const secondInner = s.tokens[s.pos + 1];
        const looksLikeNamedArgs = firstInner.kind === "}" ||
          ((firstInner.kind === "ident" || firstInner.kind === "string") &&
            (secondInner?.kind === ":" || secondInner?.kind === "}" ||
              secondInner?.kind === ","));
        s.pos = saved;
        if (looksLikeNamedArgs) {
          const savedBeforeFields = s.pos;
          let parsedFields:
            | ReadonlyArray<{ key: string; value: Value }>
            | null = null;
          try {
            parsedFields = parseObjectFields(s);
          } catch {
            s.pos = savedBeforeFields;
          }
          if (parsedFields !== null) {
            expect(s, ")");
            const args = parsedFields;
            if (
              (tok.value === "jsonStringify" ||
                tok.value === "stringStringify" ||
                tok.value === "typeOf" ||
                tok.value === "typeof" ||
                tok.value === "len") &&
              !(args.length === 1 && args[0].key === "value")
            ) {
              return {
                kind: "call",
                op: tok.value,
                args: [{
                  key: "value",
                  value: { kind: "object", fields: args },
                }],
              };
            }
            if (
              (tok.value === "objectKeys" || tok.value === "keys") &&
              !(args.length === 1 &&
                (args[0].key === "obj" || args[0].key === "value"))
            ) {
              return {
                kind: "call",
                op: tok.value,
                args: [{
                  key: "obj",
                  value: { kind: "object", fields: args },
                }],
              };
            }
            return { kind: "call", op: tok.value, args };
          }
        }
      }
      if (peek(s).kind === ")") {
        advance(s);
        return { kind: "call", op: tok.value, args: [] };
      }
      const posFieldNames = Object.hasOwn(BUILTIN_POSITIONAL_FIELDS, tok.value)
        ? BUILTIN_POSITIONAL_FIELDS[tok.value]
        : undefined;
      if (posFieldNames) {
        const posArgs = parseCallArgsList(s);
        // Curried 1-arg forms for split(delim), join(delim), slice(start)
        if (posArgs.length === 1) {
          if (tok.value === "split" || tok.value === "stringSplit") {
            return makeSyntheticUnaryLambda(
              (x) => ({
                kind: "dot_access",
                base: {
                  kind: "call",
                  op: "stringSplit",
                  args: [
                    { key: "text", value: x },
                    { key: "delimiter", value: posArgs[0] },
                  ],
                },
                field: "parts",
              }),
              posArgs,
              s,
            );
          }
          if (tok.value === "join" || tok.value === "arrayJoin") {
            return makeSyntheticUnaryLambda(
              (x) => ({
                kind: "call",
                op: "arrayJoin",
                args: [
                  { key: "array", value: x },
                  { key: "delimiter", value: posArgs[0] },
                ],
              }),
              posArgs,
              s,
            );
          }
          if (tok.value === "slice" || tok.value === "stringSlice") {
            return makeSyntheticUnaryLambda(
              (x) => ({
                kind: "call",
                op: "stringSlice",
                args: [
                  { key: "value", value: x },
                  { key: "start", value: posArgs[0] },
                ],
              }),
              posArgs,
              s,
            );
          }
        }
        const call: Value = {
          kind: "call",
          op: tok.value,
          args: posArgs.slice(0, posFieldNames.length).map((value, idx) => ({
            key: posFieldNames[idx],
            value,
          })),
        };
        if (tok.value === "split" || tok.value === "stringSplit") {
          return { kind: "dot_access", base: call, field: "parts" };
        }
        return call;
      }
      // unary call sugar: op(expr) → op({ field: expr })
      const fieldName = s.unaryFields.get(tok.value) ??
        rejectUnsupportedUnaryCall(tok);
      const value = parseExpr(s);
      expect(s, ")");
      return { kind: "call", op: tok.value, args: [{ key: fieldName, value }] };
    }
    if (
      !(
        (tok.value === "Object" || tok.value === "JSON" ||
          tok.value === "Math" || tok.value === "Array") &&
        peek(s).kind === "."
      )
    ) {
      validateUserIdentifier(tok.value, "reference", tok);
    }
    recordLambdaCapture(s, tok.value, tok.line, tok.col);
    return { kind: "reference", name: tok.value };
  }
  throw new Error(
    `Unexpected token '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}`,
  );
};

// --- Statements ---

const replaceTempRef = (v: Value, tmpName: string, replacement: Value): Value => {
  switch (v.kind) {
    case "reference":
      return v.name === tmpName ? replacement : v;
    case "dot_access":
      return { ...v, base: replaceTempRef(v.base, tmpName, replacement) };
    case "index_access":
      return {
        ...v,
        base: replaceTempRef(v.base, tmpName, replacement),
        index: replaceTempRef(v.index, tmpName, replacement),
      };
    case "call":
      return {
        ...v,
        args: v.args.map((a) => ({
          ...a,
          value: replaceTempRef(a.value, tmpName, replacement),
        })),
      };
    default:
      return v;
  }
};

const parseDestructureStatement = (s: ParserState): readonly Statement[] => {
  const tmpName = `__void_${s.lambdaCounter++}`;
  const { stmts, names } = parseDestructureBindings(
    s,
    { kind: "reference", name: tmpName },
    true,
  );
  expect(s, "=");
  const value = parseExpr(s);
  for (const n of names) s.locals.add(n);
  if (value.kind === "reference") {
    return stmts.map((st) =>
      st.kind === "assignment"
        ? { ...st, value: replaceTempRef(st.value, tmpName, value) }
        : st
    );
  }
  return [{ kind: "assignment", name: tmpName, value }, ...stmts];
};

const parseBlock = (s: ParserState): readonly Statement[] =>
  withDepth(s, () => {
    expect(s, "{");
    const stmts: Statement[] = [];
    while (peek(s).kind !== "}") {
      while (peek(s).kind === ";") advance(s);
      if (peek(s).kind === "}") break;
      if (peek(s).kind === "[" || peek(s).kind === "{") {
        stmts.push(...parseDestructureStatement(s));
        while (peek(s).kind === ";") advance(s);
        continue;
      }
      const stmt = parseStatement(s);
      if (stmt === null) break;
      stmts.push(stmt);
      while (peek(s).kind === ";") advance(s);
    }
    expect(s, "}");
    return stmts;
  });

const parseStatement = (s: ParserState): Statement | null => {
  const tok = peek(s);
  if (tok.kind === "return") {
    advance(s);
    const value = parseExpr(s);
    return { kind: "return", value };
  }
  if (tok.kind === "}" || tok.kind === "eof") {
    return null;
  }
  if (
    tok.kind === "ident" &&
    (tok.value === "let" ||
      tok.value === "var" ||
      tok.value === "const" ||
      tok.value === "function" ||
      tok.value === "async")
  ) {
    throw new Error(
      `Unexpected JavaScript/TypeScript keyword '${tok.value}' at ${tok.line}:${tok.col}. Safescript is NOT JavaScript. Assignments must be written without keywords (\`x = expr\`). ${SYNTAX_REF_HINT}`,
    );
  }
  if (tok.kind === "ident" && (tok.value === "for" || tok.value === "while")) {
    throw new Error(
      `Safescript does not support '${tok.value}' loops at ${tok.line}:${tok.col}. Safescript has no loops — use map(fn, arr), filter(fn, arr), or reduce(fn, initial, arr) for iteration. ${SYNTAX_REF_HINT}`,
    );
  }
  if (tok.kind === "if") {
    advance(s);
    const condition = parseExpr(s);
    const preLocals = new Set(s.locals);
    const preLocalLambdas = new Map(s.localLambdaFns);
    const then = parseBlock(s);
    const thenLocals = new Set(s.locals);
    const thenLocalLambdas = new Map(s.localLambdaFns);
    s.locals = new Set(preLocals);
    s.localLambdaFns = new Map(preLocalLambdas);
    const elseBody = peek(s).kind === "else"
      ? (
        advance(s), peek(s).kind === "if" ? [parseStatement(s)!] : parseBlock(s)
      )
      : null;
    const elseLocals = new Set(s.locals);
    const elseLocalLambdas = new Map(s.localLambdaFns);
    const blockAlwaysReturns = (stmts: readonly Statement[]): boolean =>
      stmts.some((st) =>
        st.kind === "return" ||
        (st.kind === "if_else" && st.else !== null &&
          blockAlwaysReturns(st.then) && blockAlwaysReturns(st.else))
      );
    const thenReturns = blockAlwaysReturns(then);
    const elseReturns = elseBody !== null && blockAlwaysReturns(elseBody);
    if (thenReturns && !elseReturns) {
      s.locals = elseLocals;
      s.localLambdaFns = elseLocalLambdas;
    } else if (!thenReturns && elseReturns) {
      s.locals = thenLocals;
      s.localLambdaFns = thenLocalLambdas;
    } else if (thenReturns && elseReturns) {
      s.locals = preLocals;
      s.localLambdaFns = preLocalLambdas;
    } else {
      s.locals = new Set([...thenLocals, ...elseLocals]);
      const mergedLambdas = new Map<string, UserFnMeta>();
      for (const [k, tMeta] of thenLocalLambdas) {
        const eMeta = elseLocalLambdas.get(k);
        if (
          eMeta &&
          tMeta.hasDefaults === eMeta.hasDefaults &&
          tMeta.names.length === eMeta.names.length &&
          tMeta.names.every((n, idx) => n === eMeta.names[idx])
        ) {
          mergedLambdas.set(k, tMeta);
        }
      }
      s.localLambdaFns = mergedLambdas;
    }
    return { kind: "if_else", condition, then, else: elseBody };
  }
  if (tok.kind === "map") {
    const value = parsePrimary(s);
    return { kind: "assignment", name: `__void_${s.lambdaCounter++}`, value };
  }
  if (!isIdentLike(tok.kind)) {
    throw new Error(
      `Expected identifier or 'return' at ${tok.line}:${tok.col}, got '${tok.kind}'`,
    );
  }
  const name = advance(s);
  // assignment: name = expr
  if (peek(s).kind === "=") {
    advance(s);
    validateUserIdentifier(name.value, "variable", name);
    if (s.params.has(name.value)) {
      throw new Error(
        `Cannot reassign parameter '${name.value}' at ${name.line}:${name.col}`,
      );
    }
    if (s.capturedOuterLocals.has(name.value)) {
      throw new Error(
        `Cannot reassign outer variable '${name.value}' inside lambda at ${name.line}:${name.col}`,
      );
    }
    const value = parseExpr(s);
    s.locals.add(name.value);
    if (value.kind === "reference" && /^__lambda_\d+$/.test(value.name)) {
      const lambdaDef = s.lambdas.find((fn) => fn.name === value.name);
      if (lambdaDef && !s.lambdaCaptures.has(value.name)) {
        s.localLambdaFns.set(name.value, {
          names: lambdaDef.params.map((p) => p.name),
          hasDefaults: lambdaDef.params.some(
            (p) => p.defaultValue !== undefined,
          ),
        });
      } else {
        s.localLambdaFns.delete(name.value);
      }
    } else if (
      value.kind === "reference" &&
      value.name !== name.value &&
      !s.locals.has(value.name) &&
      s.userFns.has(value.name)
    ) {
      s.localLambdaFns.set(name.value, s.userFns.get(value.name)!);
    } else if (
      value.kind === "reference" &&
      s.localLambdaFns.has(value.name)
    ) {
      s.localLambdaFns.set(name.value, s.localLambdaFns.get(value.name)!);
    } else {
      s.localLambdaFns.delete(name.value);
    }
    return { kind: "assignment", name: name.value, value };
  }
  // Function-call statement (discarded result). Either user-function or op.
  if (peek(s).kind === "(") {
    advance(s);
    if (!s.locals.has(name.value)) {
      const userMeta = s.userFns.get(name.value);
      if (userMeta) {
        const callValue = parseUserCallArgs(s, name, userMeta);
        if (callValue.kind !== "user_call") {
          throw new Error("Internal: expected user_call");
        }
        return {
          kind: "user_void_call",
          fn: callValue.fn,
          args: callValue.args,
        };
      }
    }
    if (peek(s).kind === "{") {
      const args = parseObjectFields(s);
      expect(s, ")");
      return { kind: "void_call", call: { op: name.value, args } };
    }
    if (peek(s).kind === ")") {
      advance(s);
      return { kind: "void_call", call: { op: name.value, args: [] } };
    }
    // unary call sugar: op(expr) → op({ field: expr })
    const fieldName = s.unaryFields.get(name.value) ??
      rejectUnsupportedUnaryCall(name);
    const value = parseExpr(s);
    expect(s, ")");
    return {
      kind: "void_call",
      call: { op: name.value, args: [{ key: fieldName, value }] },
    };
  }
  throw new Error(
    `Expected '=' or '(' after '${name.value}' at ${name.line}:${name.col}`,
  );
};

// --- Imports ---

const parseImportDecl = (s: ParserState): ImportDecl => {
  expect(s, "import");
  const names: string[] = [];
  if (peek(s).kind === "{") {
    advance(s);
    const firstTok = expect(s, "ident");
    validateUserIdentifier(firstTok.value, "import", firstTok);
    names.push(firstTok.value);
    while (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === "}") break;
      const nextTok = expect(s, "ident");
      validateUserIdentifier(nextTok.value, "import", nextTok);
      names.push(nextTok.value);
    }
    expect(s, "}");
  } else {
    const nameTok = expect(s, "ident");
    if (peek(s).kind === "as") {
      advance(s);
      const aliasTok = expect(s, "ident");
      validateUserIdentifier(aliasTok.value, "import", aliasTok);
      names.push(aliasTok.value);
    } else {
      validateUserIdentifier(nameTok.value, "import", nameTok);
      names.push(nameTok.value);
    }
  }
  expect(s, "from");
  const source = expect(s, "string").value;
  const perms = peek(s).kind === "perms"
    ? (advance(s), parseExpr(s))
    : undefined;
  const hash = peek(s).kind === "hash"
    ? (advance(s), expect(s, "string").value)
    : undefined;
  return { names, source, perms, hash };
};

// --- Functions & Program ---

const hasReturnInBlock = (stmts: readonly Statement[]): boolean => {
  for (const stmt of stmts) {
    if (stmt.kind === "return") return true;
    if (stmt.kind === "if_else") {
      if (hasReturnInBlock(stmt.then)) return true;
      if (stmt.else && hasReturnInBlock(stmt.else)) return true;
    }
  }
  return false;
};

const alwaysReturns = (stmts: readonly Statement[]): boolean => {
  for (const stmt of stmts) {
    if (stmt.kind === "return") return true;
    if (
      stmt.kind === "if_else" &&
      alwaysReturns(stmt.then) &&
      stmt.else !== null &&
      alwaysReturns(stmt.else)
    ) {
      return true;
    }
  }
  return false;
};

const needsReturnedFlag = (stmts: readonly Statement[]): boolean => {
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    if (stmt.kind === "if_else") {
      const remaining = stmts.length - 1 - i;
      const thenHas = hasReturnInBlock(stmt.then);
      const elseHas = stmt.else !== null && hasReturnInBlock(stmt.else);
      if ((thenHas || elseHas) && remaining > 0) {
        const thenAlways = alwaysReturns(stmt.then);
        const elseAlways = stmt.else !== null && alwaysReturns(stmt.else);
        if (!thenAlways && !elseAlways) return true;
      }
      if (needsReturnedFlag(stmt.then)) return true;
      if (stmt.else && needsReturnedFlag(stmt.else)) return true;
    }
  }
  return false;
};

const transformStatements = (
  stmts: readonly Statement[],
  returnVar: string,
  returnedFlag: string | null,
): Statement[] => {
  const result: Statement[] = [];
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    if (stmt.kind === "return") {
      if (returnedFlag !== null) {
        result.push({
          kind: "assignment",
          name: returnedFlag,
          value: { kind: "boolean", value: true },
        });
      }
      result.push({ kind: "assignment", name: returnVar, value: stmt.value });
      break;
    }
    if (stmt.kind === "if_else") {
      const remaining = stmts.slice(i + 1);
      const branchHasReturn = hasReturnInBlock(stmt.then) ||
        (stmt.else !== null && hasReturnInBlock(stmt.else));
      if (branchHasReturn && remaining.length > 0) {
        const thenAlways = alwaysReturns(stmt.then);
        const origElse = stmt.else ?? [];
        const elseAlways = alwaysReturns(origElse);
        // When neither branch unconditionally returns, duplicating `remaining`
        // into both branches causes O(2^k) AST blowup across sequential
        // optional guards. Guard `remaining` with `!__returned` instead (O(N)).
        if (!thenAlways && !elseAlways && returnedFlag !== null) {
          const transformedThen = transformStatements(
            stmt.then,
            returnVar,
            returnedFlag,
          );
          const transformedElse = stmt.else
            ? transformStatements(stmt.else, returnVar, returnedFlag)
            : null;
          result.push({
            kind: "if_else",
            condition: stmt.condition,
            then: transformedThen,
            else: transformedElse && transformedElse.length > 0
              ? transformedElse
              : null,
          });
          result.push({
            kind: "if_else",
            condition: {
              kind: "unary_op",
              op: "!",
              operand: { kind: "reference", name: returnedFlag },
            },
            then: transformStatements(remaining, returnVar, returnedFlag),
            else: null,
          });
          break;
        }
        const combinedThen = thenAlways
          ? stmt.then
          : [...stmt.then, ...remaining];
        const combinedElse = elseAlways
          ? origElse
          : [...origElse, ...remaining];
        const transformedThen = transformStatements(
          combinedThen,
          returnVar,
          returnedFlag,
        );
        const transformedElse = transformStatements(
          combinedElse,
          returnVar,
          returnedFlag,
        );
        result.push({
          kind: "if_else",
          condition: stmt.condition,
          then: transformedThen,
          else: transformedElse.length > 0 ? transformedElse : null,
        });
        break;
      }
      const transformedThen = transformStatements(
        stmt.then,
        returnVar,
        returnedFlag,
      );
      const transformedElse = stmt.else
        ? transformStatements(stmt.else, returnVar, returnedFlag)
        : null;
      result.push({
        kind: "if_else",
        condition: stmt.condition,
        then: transformedThen,
        else: transformedElse,
      });
    } else {
      result.push(stmt);
    }
  }
  return result;
};

const normalizeReturns = (
  rawStmts: readonly Statement[],
): { body: readonly Statement[]; returnValue: Value } => {
  if (!hasReturnInBlock(rawStmts)) {
    throw new Error("Function body must include a return statement");
  }

  const isSimpleLastReturn = rawStmts.length > 0 &&
    rawStmts[rawStmts.length - 1].kind === "return" &&
    !hasReturnInBlock(rawStmts.slice(0, -1));

  if (isSimpleLastReturn) {
    const lastStmt = rawStmts[rawStmts.length - 1] as Extract<
      Statement,
      { kind: "return" }
    >;
    return {
      body: rawStmts,
      returnValue: lastStmt.value,
    };
  }

  const returnVar = "__ret";
  const returnedFlag = needsReturnedFlag(rawStmts) ? "__returned" : null;
  const initFlag: Statement[] = returnedFlag !== null
    ? [{
      kind: "assignment",
      name: returnedFlag,
      value: { kind: "boolean", value: false },
    }]
    : [];
  const transformed = transformStatements(rawStmts, returnVar, returnedFlag);
  const retVal: Value = { kind: "reference", name: returnVar };
  const returnStmt: Statement = { kind: "return", value: retVal };
  const body: readonly Statement[] = [...initFlag, ...transformed, returnStmt];
  return {
    body,
    returnValue: retVal,
  };
};

const parseFnBody = (
  s: ParserState,
): { body: readonly Statement[]; returnValue: Value } => {
  expect(s, "{");
  const stmts: Statement[] = [];
  while (peek(s).kind !== "}" && peek(s).kind !== "eof") {
    while (peek(s).kind === ";") advance(s);
    if (peek(s).kind === "}") break;
    if (peek(s).kind === "[" || peek(s).kind === "{") {
      stmts.push(...parseDestructureStatement(s));
      while (peek(s).kind === ";") advance(s);
      continue;
    }
    const stmt = parseStatement(s);
    if (stmt === null) break;
    stmts.push(stmt);
    while (peek(s).kind === ";") advance(s);
  }
  expect(s, "}");
  return normalizeReturns(stmts);
};

const parseFnDef = (s: ParserState): FnDef => {
  const tok = peek(s);
  if (
    tok.kind === "ident" &&
    (tok.value === "async" ||
      tok.value === "export" ||
      tok.value === "let" ||
      tok.value === "var" ||
      tok.value === "const")
  ) {
    throw new Error(
      `Unexpected JavaScript/TypeScript keyword '${tok.value}' at ${tok.line}:${tok.col}. Safescript is NOT JavaScript. Functions must be declared as \`name = (params) => { ... }\`. ${SYNTAX_REF_HINT}`,
    );
  }
  let nameTok: Token;
  let usedFunctionKeyword = false;
  if (peek(s).kind === "function") {
    advance(s);
    nameTok = expectIdent(s);
    usedFunctionKeyword = true;
  } else {
    nameTok = expectIdent(s);
    expect(s, "=");
    if (peek(s).kind === "function") {
      advance(s);
      usedFunctionKeyword = true;
    }
  }
  const name = nameTok.value;
  validateUserIdentifier(name, "function", nameTok);
  if (s.consts.has(name)) {
    throw new Error(
      `Function '${name}' collides with a module constant at ${nameTok.line}:${nameTok.col}`,
    );
  }
  // Top-level point-free function definition: `fn = pipe(...)` or `fn = map(...)` / `reduce(...)`
  if (!usedFunctionKeyword && peek(s).kind !== "(") {
    s.params = new Set();
    s.locals = new Set();
    s.localLambdaFns = new Map();
    const expr = parseExpr(s);
    if (expr.kind === "reference" && /^__lambda_\d+$/.test(expr.name)) {
      const idx = s.lambdas.findIndex((fn) => fn.name === expr.name);
      if (idx !== -1) {
        const lambdaDef = s.lambdas[idx];
        s.lambdas.splice(idx, 1);
        return { ...lambdaDef, name };
      }
    }
    throw new Error(
      `Expected function parameter list '(' or point-free pipe()/HOF composition for '${name}' at ${nameTok.line}:${nameTok.col}`,
    );
  }
  const { params, prologue, boundNames } = parseParams(s);
  const returnType = peek(s).kind === ":" ? (advance(s), parseType(s)) : null;
  if (peek(s).kind === "=>") {
    advance(s);
  } else if (!usedFunctionKeyword) {
    expect(s, "=>");
  }
  // Reset locals for this fn; seed with params so they're not mistaken for
  // builtin ops on `paramName(args)` invocation.
  s.params = new Set(params.map((p) => p.name));
  s.locals = new Set([...params.map((p) => p.name), ...boundNames]);
  s.localLambdaFns = new Map();
  const { body: parsedBody, returnValue } = peek(s).kind === "{"
    ? parseFnBody(s)
    : { body: [] as Statement[], returnValue: parseExpr(s) };
  const body: readonly Statement[] = prologue.length > 0
    ? [...prologue, ...parsedBody]
    : parsedBody;
  return { name, params, body, returnValue, returnType };
};

// --- Cycle detection ---

const collectFnRefs = (value: Value): ReadonlySet<string> => {
  const refs = new Set<string>();
  const walk = (v: Value): void => {
    switch (v.kind) {
      case "map":
      case "filter":
        walk(v.fn);
        walk(v.array);
        v.captures?.forEach((c) => walk(c.value));
        break;
      case "reduce":
        walk(v.fn);
        walk(v.initial);
        walk(v.array);
        v.captures?.forEach((c) => walk(c.value));
        break;
      case "array":
        v.elements.forEach(walk);
        break;
      case "object":
        v.fields.forEach((f) => walk(f.value));
        break;
      case "binary_op":
        walk(v.left);
        walk(v.right);
        break;
      case "unary_op":
        walk(v.operand);
        break;
      case "ternary":
        walk(v.condition);
        walk(v.then);
        walk(v.else);
        break;
      case "dot_access":
        walk(v.base);
        break;
      case "index_access":
        walk(v.base);
        walk(v.index);
        break;
      case "call":
        if (v.op === "doc") break;
        v.args.forEach((a) => walk(a.value));
        break;
      case "user_call":
        refs.add(v.fn);
        v.args.forEach((a) => walk(a.value));
        break;
      case "reference":
        // A bare reference may name a user fn (e.g. `map(myFn, xs)`). The
        // cycle checker treats it as a potential fn-ref; harmless if it's
        // actually a local var.
        refs.add(v.name);
        break;
      case "override":
        refs.add(v.target);
        for (const r of v.replacements) refs.add(r.value);
        break;
      case "dag_call":
        walk(v.fn);
        v.args.forEach((a) => walk(a.value));
        break;
    }
  };
  walk(value);
  return refs;
};

const collectFnRefsFromStmts = (
  stmts: readonly Statement[],
): ReadonlySet<string> => {
  const refs = new Set<string>();
  const addAll = (s: ReadonlySet<string>) => {
    for (const r of s) refs.add(r);
  };
  for (const stmt of stmts) {
    switch (stmt.kind) {
      case "assignment":
        addAll(collectFnRefs(stmt.value));
        break;
      case "void_call":
        if (stmt.call.op === "doc") break;
        stmt.call.args.forEach((a) => addAll(collectFnRefs(a.value)));
        break;
      case "user_void_call":
        refs.add(stmt.fn);
        stmt.args.forEach((a) => addAll(collectFnRefs(a.value)));
        break;
      case "return":
        addAll(collectFnRefs(stmt.value));
        break;
      case "if_else":
        addAll(collectFnRefs(stmt.condition));
        addAll(collectFnRefsFromStmts(stmt.then));
        if (stmt.else) addAll(collectFnRefsFromStmts(stmt.else));
        break;
    }
  }
  return refs;
};

const checkFnCallCycles = (functions: readonly FnDef[]): void => {
  const fnNames = new Set(functions.map((f) => f.name));
  const graph = new Map<string, ReadonlySet<string>>();
  for (const fn of functions) {
    const bodyRefs = collectFnRefsFromStmts(fn.body);
    const returnRefs = collectFnRefs(fn.returnValue);
    const allRefs = new Set<string>();
    for (const r of bodyRefs) if (fnNames.has(r)) allRefs.add(r);
    for (const r of returnRefs) if (fnNames.has(r)) allRefs.add(r);
    graph.set(fn.name, allRefs);
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const dfs = (name: string, path: string[]): void => {
    if (visiting.has(name)) {
      const cycle = [...path.slice(path.indexOf(name)), name];
      throw new Error(
        `Recursive function call cycle detected: ${cycle.join(" -> ")}`,
      );
    }
    if (visited.has(name)) return;
    visiting.add(name);
    path.push(name);
    for (const dep of graph.get(name) ?? []) {
      dfs(dep, path);
    }
    path.pop();
    visiting.delete(name);
    visited.add(name);
  };
  for (const fn of functions) {
    dfs(fn.name, []);
  }
};

const collectImportedFunctions = (
  imports: readonly ImportDecl[],
  externalFns?: ReadonlyMap<string, UserFnMeta>,
): ReadonlyMap<string, UserFnMeta> =>
  new Map(
    imports.flatMap(({ names }) =>
      names.map((name) =>
        [
          name,
          externalFns?.get(name) ?? { names: [], hasDefaults: false },
        ] as const
      )
    ),
  );

// Scan tokens for function declarations (ident = (param: type, ...) => ...)
// without advancing the real parser. Returns map of fn name → param metadata.
const collectUserFunctions = (
  tokens: readonly Token[],
  imports: readonly ImportDecl[],
  externalFns?: ReadonlyMap<string, UserFnMeta>,
): ReadonlyMap<string, UserFnMeta> => {
  const fns = new Map<string, UserFnMeta>(
    collectImportedFunctions(imports, externalFns),
  );
  let i = 0;
  // Skip imports
  while (i < tokens.length && tokens[i].kind === "import") {
    i++;
    while (i < tokens.length && tokens[i].kind !== "string") i++;
    if (i < tokens.length) i++; // source string
    // optional perms
    if (i < tokens.length && tokens[i].kind === "perms") {
      i++;
      while (
        i < tokens.length && tokens[i].kind !== "hash" &&
        tokens[i].kind !== "ident" && tokens[i].kind !== "="
      ) i++;
    }
    // optional hash
    if (i < tokens.length && tokens[i].kind === "hash") {
      i++;
      if (i < tokens.length && tokens[i].kind === "string") i++;
    }
  }
  let braceDepth = 0;
  let parenDepth = 0;
  while (i < tokens.length && tokens[i].kind !== "eof") {
    const tk = tokens[i].kind;
    if (tk === "{") {
      braceDepth++;
      i++;
      continue;
    }
    if (tk === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      i++;
      continue;
    }
    if (tk === "(") {
      parenDepth++;
      i++;
      continue;
    }
    if (tk === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      continue;
    }
    if (braceDepth !== 0 || parenDepth !== 0) {
      i++;
      continue;
    }

    let name = "";
    let paramStartIndex = -1;

    if (
      tokens[i].kind === "function" && isIdentLike(tokens[i + 1]?.kind) &&
      tokens[i + 2]?.kind === "("
    ) {
      name = tokens[i + 1].value;
      paramStartIndex = i + 3;
    } else if (
      isIdentLike(tokens[i].kind) &&
      tokens[i + 1]?.kind === "=" &&
      tokens[i + 2]?.kind === "(" &&
      isTopLevelArrowFn(tokens, i + 3)
    ) {
      name = tokens[i].value;
      paramStartIndex = i + 3;
    } else if (
      isIdentLike(tokens[i].kind) &&
      tokens[i + 1]?.kind === "=" &&
      tokens[i + 2]?.kind === "function" &&
      tokens[i + 3]?.kind === "("
    ) {
      name = tokens[i].value;
      paramStartIndex = i + 4;
    } else if (
      isIdentLike(tokens[i].kind) &&
      tokens[i + 1]?.kind === "=" &&
      tokens[i + 3]?.kind === "(" &&
      isTopLevelPointFreeFn(tokens, i + 2)
    ) {
      name = tokens[i].value;
      const head = tokens[i + 2].value;
      fns.set(name, {
        names: [head === "pipe" ? "input" : "xs"],
        hasDefaults: false,
      });
      // Advance past balanced parens
      let j = i + 4;
      let depth = 1;
      while (j < tokens.length && depth > 0) {
        if (tokens[j].kind === "(" || tokens[j].kind === "{" || tokens[j].kind === "[") depth++;
        else if (tokens[j].kind === ")" || tokens[j].kind === "}" || tokens[j].kind === "]") depth--;
        j++;
      }
      i = j;
      continue;
    } else {
      i++;
      continue;
    }

    // Collect param names and detect defaults at depth 1 of the param parens
    let j = paramStartIndex;
    const params: string[] = [];
    let depth = 1;
    let expectName = true;
    let hasDefaults = false;
    while (j < tokens.length && depth > 0) {
      const tok = tokens[j];
      if (depth === 1 && expectName && (tok.kind === "[" || tok.kind === "{")) {
        params.push(`dparam${params.length}`);
        expectName = false;
        depth++;
      } else if (tok.kind === "(" || tok.kind === "{" || tok.kind === "[") {
        depth++;
      } else if (tok.kind === ")" || tok.kind === "}" || tok.kind === "]") {
        depth--;
      } else if (depth === 1 && tok.kind === "," && !expectName) {
        expectName = true;
      } else if (depth === 1 && expectName && isIdentLike(tok.kind)) {
        params.push(tok.value);
        expectName = false;
      } else if (depth === 1 && tok.kind === "=" && !expectName) {
        hasDefaults = true;
      }
      j++;
    }
    fns.set(name, { names: params, hasDefaults });
    i = j;
  }
  return fns;
};

const isTopLevelPointFreeFn = (
  tokens: readonly Token[],
  headIdx: number,
): boolean => {
  const head = tokens[headIdx];
  if (!head) return false;
  const isPipeOrCombinator = head.kind === "ident" &&
    (head.value === "pipe" || POINT_FREE_CALL_COMBINATORS.has(head.value));
  const isUnaryHof = head.kind === "map" || head.kind === "filter" ||
    (head.kind === "ident" &&
      (head.value === "some" || head.value === "every" ||
        head.value === "find" || head.value === "flatMap" ||
        head.value === "sortBy" || head.value === "split" ||
        head.value === "join" || head.value === "slice"));
  const isReduce = head.kind === "reduce";
  if (!isPipeOrCombinator && !isUnaryHof && !isReduce) return false;
  if (tokens[headIdx + 1]?.kind !== "(") return false;
  if (isPipeOrCombinator) return true;
  // Count top-level arguments inside (...)
  let j = headIdx + 2;
  let depth = 1;
  let argCount = 0;
  let hasContent = false;
  while (j < tokens.length && depth > 0) {
    const k = tokens[j].kind;
    if (k === "(" || k === "{" || k === "[") {
      depth++;
      hasContent = true;
    } else if (k === ")" || k === "}" || k === "]") {
      depth--;
      if (depth === 0 && hasContent) argCount++;
    } else if (depth === 1 && k === ",") {
      if (hasContent) argCount++;
      hasContent = false;
    } else {
      hasContent = true;
    }
    j++;
  }
  if (depth !== 0) return false;
  if (isUnaryHof) return argCount === 1;
  return argCount === 2;
};

const isTopLevelArrowFn = (
  tokens: readonly Token[],
  paramStartIndex: number,
): boolean => {
  let j = paramStartIndex;
  let depth = 1;
  while (j < tokens.length && depth > 0) {
    const k = tokens[j].kind;
    if (k === "(" || k === "{" || k === "[") depth++;
    else if (k === ")" || k === "}" || k === "]") depth--;
    j++;
  }
  if (depth !== 0) return false;
  if (tokens[j]?.kind === "=>" || tokens[j]?.kind === "{") return true;
  if (tokens[j]?.kind === ":") {
    j++;
    let typeDepth = 0;
    while (j < tokens.length && tokens[j].kind !== "eof") {
      const k = tokens[j].kind;
      if (k === "{" || k === "(" || k === "[") {
        typeDepth++;
      } else if (k === "}" || k === ")" || k === "]") {
        if (typeDepth === 0) return false;
        typeDepth--;
      } else if (typeDepth === 0 && k === "=>") {
        return true;
      } else if (typeDepth === 0 && (k === ";" || k === "=")) {
        return false;
      }
      j++;
    }
  }
  return false;
};

const valueToTargetString = (v: Value): string | undefined => {
  if (v.kind === "reference") return v.name;
  if (v.kind === "dot_access") {
    const baseStr = valueToTargetString(v.base);
    return baseStr ? `${baseStr}.${v.field}` : undefined;
  }
  return undefined;
};

const collectTopLevelConsts = (
  tokens: readonly Token[],
  userFns: ReadonlyMap<string, UserFnMeta>,
  typeAliases: Map<string, TypeExpr>,
  unaryFields: ReadonlyMap<string, string>,
  externalConsts?: ReadonlyMap<string, Value>,
): {
  readonly consts: Map<string, Value>;
  readonly spans: ReadonlyMap<number, number>;
} => {
  const rawConsts = new Map<string, Value>();
  const spans = new Map<number, number>();
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < tokens.length && tokens[i].kind !== "eof"; i++) {
    const k = tokens[i].kind;
    if (k === "{") {
      braceDepth++;
      continue;
    }
    if (k === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (k === "(") {
      parenDepth++;
      continue;
    }
    if (k === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (k === "[") {
      bracketDepth++;
      continue;
    }
    if (k === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (braceDepth !== 0 || parenDepth !== 0 || bracketDepth !== 0) continue;
    if (
      k === "ident" &&
      tokens[i].value === "type" &&
      tokens[i + 1]?.kind === "ident" &&
      tokens[i + 2]?.kind === "="
    ) {
      const tempState: ParserState = {
        tokens,
        pos: i + 3,
        depth: 0,
        unaryFields,
        userFns: new Map(),
        typeAliases,
        consts: new Map(),
        params: new Set(),
        locals: new Set(),
        localLambdaFns: new Map(),
        capturedOuterLocals: new Set(),
        allowLambdaCapture: false,
        currentCaptures: null,
        lambdaCaptures: new Map(),
        lambdas: [],
        lambdaCounter: 0,
      };
      parseType(tempState);
      i = tempState.pos - 1;
      continue;
    }
    if (isIdentLike(k) && tokens[i + 1]?.kind === "=") {
      const nameTok = tokens[i];
      const name = nameTok.value;
      if (
        tokens[i + 2]?.kind === "function" ||
        (tokens[i + 2]?.kind === "(" && isTopLevelArrowFn(tokens, i + 3)) ||
        (tokens[i + 3]?.kind === "(" && isTopLevelPointFreeFn(tokens, i + 2))
      ) {
        continue;
      }
      validateUserIdentifier(name, "constant", nameTok);
      if (rawConsts.has(name)) {
        throw new Error(`Duplicate top-level binding '${name}'`);
      }
      if (userFns.has(name)) {
        throw new Error(
          `Top-level binding '${name}' collides with a function or import at ${nameTok.line}:${nameTok.col}`,
        );
      }
      const tempState: ParserState = {
        tokens,
        pos: i + 2,
        depth: 0,
        unaryFields,
        userFns,
        typeAliases,
        consts: new Map(),
        params: new Set(),
        locals: new Set(),
        localLambdaFns: new Map(),
        capturedOuterLocals: new Set(),
        allowLambdaCapture: false,
        currentCaptures: null,
        lambdaCaptures: new Map(),
        lambdas: [],
        lambdaCounter: 0,
      };
      const value = parseExpr(tempState);
      while (peek(tempState).kind === ";") advance(tempState);
      rawConsts.set(name, value);
      spans.set(i, tempState.pos);
      i = tempState.pos - 1;
    }
  }
  const consts = new Map<string, Value>();
  for (const name of rawConsts.keys()) {
    resolveConstExpr(name, rawConsts, consts, new Set(), externalConsts);
  }
  return { consts, spans };
};

const collectTypeAliases = (
  tokens: readonly Token[],
): Map<string, TypeExpr> => {
  const aliases = new Map<string, TypeExpr>();
  let braceDepth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const k = tokens[i].kind;
    if (k === "{") {
      braceDepth++;
      continue;
    }
    if (k === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (
      braceDepth === 0 &&
      k === "ident" &&
      tokens[i].value === "type" &&
      tokens[i + 1]?.kind === "ident" &&
      tokens[i + 2]?.kind === "="
    ) {
      const aliasName = tokens[i + 1].value;
      const tempState: ParserState = {
        tokens,
        pos: i + 3,
        depth: 0,
        unaryFields: new Map(),
        userFns: new Map(),
        typeAliases: aliases,
        consts: new Map(),
        params: new Set(),
        locals: new Set(),
        localLambdaFns: new Map(),
        capturedOuterLocals: new Set(),
        allowLambdaCapture: false,
        currentCaptures: null,
        lambdaCaptures: new Map(),
        lambdas: [],
        lambdaCounter: 0,
      };
      const parsedType = parseType(tempState);
      aliases.set(aliasName, parsedType);
      i = tempState.pos - 1;
    }
  }
  return aliases;
};

export const parse = (
  tokens: readonly Token[],
  unaryFields: ReadonlyMap<string, string> = new Map(),
  externalFns?: ReadonlyMap<string, UserFnMeta>,
  externalConsts?: ReadonlyMap<string, Value>,
): Program => {
  if (tokens.length > MAX_TOKENS) {
    throw new Error(
      `Token count ${tokens.length} exceeds maximum allowed (${MAX_TOKENS})`,
    );
  }
  const typeAliases = collectTypeAliases(tokens);
  const importParserState: ParserState = {
    tokens,
    pos: 0,
    depth: 0,
    unaryFields,
    userFns: new Map(),
    typeAliases,
    consts: new Map(),
    params: new Set(),
    locals: new Set(),
    localLambdaFns: new Map(),
    capturedOuterLocals: new Set(),
    allowLambdaCapture: false,
    currentCaptures: null,
    lambdaCaptures: new Map(),
    lambdas: [],
    lambdaCounter: 0,
  };
  const importDecls: ImportDecl[] = [];
  while (peek(importParserState).kind === "import") {
    importDecls.push(parseImportDecl(importParserState));
    while (peek(importParserState).kind === ";") advance(importParserState);
  }
  const userFns = collectUserFunctions(tokens, importDecls, externalFns);
  const { consts: topConsts, spans: constSpans } = collectTopLevelConsts(
    tokens,
    userFns,
    typeAliases,
    unaryFields,
    externalConsts,
  );
  const s: ParserState = {
    tokens,
    pos: 0,
    depth: 0,
    unaryFields,
    userFns,
    typeAliases,
    consts: topConsts,
    params: new Set(),
    locals: new Set(),
    localLambdaFns: new Map(),
    capturedOuterLocals: new Set(),
    allowLambdaCapture: false,
    currentCaptures: null,
    lambdaCaptures: new Map(),
    lambdas: [],
    lambdaCounter: 0,
  };
  const imports: ImportDecl[] = [];
  while (peek(s).kind === "import") {
    imports.push(parseImportDecl(s));
    while (peek(s).kind === ";") advance(s);
  }
  const docs: { target?: string; text: string }[] = [];
  const functions: FnDef[] = [];
  while (peek(s).kind !== "eof") {
    while (peek(s).kind === ";") advance(s);
    if (peek(s).kind === "eof") break;
    if (peek(s).kind === "import") {
      imports.push(parseImportDecl(s));
      continue;
    }
    const constEnd = constSpans.get(s.pos);
    if (constEnd !== undefined) {
      s.pos = constEnd;
      continue;
    }
    if (
      peek(s).kind === "ident" &&
      peek(s).value === "type" &&
      s.tokens[s.pos + 1]?.kind === "ident" &&
      s.tokens[s.pos + 2]?.kind === "="
    ) {
      advance(s); // 'type'
      const aliasName = expect(s, "ident").value;
      expect(s, "=");
      const aliasType = parseType(s);
      s.typeAliases.set(aliasName, aliasType);
      continue;
    }
    if (peek(s).kind === "ident") {
      const start = s.pos;
      const name = advance(s);
      if (name.value === "doc" && peek(s).kind === "(") {
        advance(s);
        const args = parseObjectFields(s);
        expect(s, ")");
        const targetArg = args.find((a) => a.key === "target");
        const textArg = args.find((a) => a.key === "text");
        const target = targetArg
          ? valueToTargetString(targetArg.value)
          : undefined;
        if (textArg && textArg.value.kind === "string") {
          docs.push({ target, text: textArg.value.value });
        }
        continue;
      }
      s.pos = start;
    }
    functions.push(parseFnDef(s));
  }
  const seenFns = new Set<string>(imports.flatMap((imp) => imp.names));
  for (const fn of functions) {
    if (seenFns.has(fn.name)) {
      throw new Error(`Duplicate function declaration '${fn.name}'`);
    }
    seenFns.add(fn.name);
  }
  functions.push(...s.lambdas);
  checkFnCallCycles(functions);
  const constList = [...topConsts.entries()].map(([name, value]) => ({
    name,
    value,
  }));
  const program: Program = constList.length > 0
    ? { imports, functions, docs, consts: constList }
    : { imports, functions, docs };
  inferTypes(program);
  return program;
};

const tStr: TypeExpr = { kind: "primitive", name: "string" };
const tNum: TypeExpr = { kind: "primitive", name: "number" };
const tBool: TypeExpr = { kind: "primitive", name: "boolean" };
const tInf = (): TypeExpr => ({ kind: "primitive", name: "inferred" });
const tArr = (el: TypeExpr): TypeExpr => ({ kind: "array", element: el });
const tObj = (fields: Array<{ name: string; type: TypeExpr }>): TypeExpr => ({
  kind: "object",
  fields,
});

const BUILTIN_POSITIONAL_FIELDS: Record<string, readonly string[]> = {
  slice: ["text", "start", "end"],
  stringSlice: ["text", "start", "end"],
  split: ["text", "delimiter"],
  stringSplit: ["text", "delimiter"],
  stringIncludes: ["haystack", "needle"],
  stringStartsWith: ["text", "prefix"],
  stringEndsWith: ["text", "suffix"],
  stringReplace: ["haystack", "needle", "replacement", "all"],
  stringRegex: ["text", "pattern", "flags"],
  stringRegexReplace: ["text", "pattern", "replacement", "flags"],
  parseNumber: ["text", "radix"],
  timingSafeEqual: ["a", "b"],
  mathMin: ["a", "b"],
  mathMax: ["a", "b"],
  mathPow: ["a", "b"],
  range: ["start", "end"],
  pick: ["obj", "keys"],
  arrayAppend: ["array", "element"],
  arrayIncludes: ["array", "item"],
  arraySortBy: ["items", "keys"],
  indexBy: ["array", "key"],
  arrayJoin: ["array", "delimiter"],
  join: ["array", "delimiter"],
};

const BUILTIN_SIGNATURES: Record<
  string,
  { params: Record<string, TypeExpr>; returnType: TypeExpr }
> = {
  jsonParse: { params: { text: tStr }, returnType: tInf() },
  parseJson: { params: { text: tStr }, returnType: tInf() },
  tryJsonParse: {
    params: { text: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "value", type: tInf() },
      { name: "error", type: tStr },
    ]),
  },
  jsonStringify: { params: { value: tInf() }, returnType: tStr },
  stringStringify: {
    params: { value: tInf() },
    returnType: tObj([{ name: "text", type: tStr }]),
  },
  len: { params: { value: tInf() }, returnType: tNum },
  length: { params: { value: tInf() }, returnType: tNum },
  objectKeys: {
    params: { obj: tInf(), value: tInf() },
    returnType: tArr(tStr),
  },
  keys: { params: { obj: tInf(), value: tInf() }, returnType: tArr(tStr) },
  objectValues: { params: { obj: tInf() }, returnType: tArr(tInf()) },
  values: { params: { obj: tInf() }, returnType: tArr(tInf()) },
  objectEntries: {
    params: { obj: tInf() },
    returnType: tArr(tArr(tInf())),
  },
  entries: {
    params: { obj: tInf() },
    returnType: tArr(tArr(tInf())),
  },
  objectFromEntries: {
    params: { entries: tArr(tInf()) },
    returnType: tInf(),
  },
  fromEntries: {
    params: { entries: tArr(tInf()) },
    returnType: tInf(),
  },
  typeOf: { params: { value: tInf() }, returnType: tStr },
  typeof: { params: { value: tInf() }, returnType: tStr },
  buildMultipartBody: {
    params: { fields: tInf(), files: tInf() },
    returnType: tInf(),
  },
  stringConcat: { params: { parts: tArr(tStr) }, returnType: tStr },
  stringIncludes: {
    params: {
      haystack: tInf(),
      array: tArr(tInf()),
      text: tStr,
      value: tInf(),
      s: tStr,
      needle: tInf(),
      item: tInf(),
      search: tInf(),
      substring: tStr,
    },
    returnType: tBool,
  },
  stringReplace: {
    params: { haystack: tStr, needle: tStr, replacement: tStr, all: tBool },
    returnType: tObj([{ name: "result", type: tStr }, {
      name: "count",
      type: tNum,
    }]),
  },
  stringRegex: {
    params: { text: tStr, pattern: tStr, flags: tStr },
    returnType: tObj([{ name: "match", type: tBool }, {
      name: "groups",
      type: tArr(tStr),
    }]),
  },
  stringRegexReplace: {
    params: { text: tStr, pattern: tStr, replacement: tStr, flags: tStr },
    returnType: tObj([{ name: "result", type: tStr }]),
  },
  stringSplit: {
    params: { haystack: tStr, delimiter: tStr, text: tStr },
    returnType: tArr(tStr),
  },
  split: {
    params: { haystack: tStr, delimiter: tStr, text: tStr },
    returnType: tArr(tStr),
  },
  stringSlice: {
    params: {
      text: tInf(),
      haystack: tStr,
      array: tInf(),
      value: tInf(),
      start: tNum,
      end: tNum,
    },
    returnType: tInf(),
  },
  slice: {
    params: {
      text: tInf(),
      haystack: tStr,
      array: tInf(),
      value: tInf(),
      start: tNum,
      end: tNum,
    },
    returnType: tInf(),
  },
  stringLower: { params: { text: tStr }, returnType: tStr },
  stringUpper: { params: { text: tStr }, returnType: tStr },
  stringTrim: { params: { text: tStr }, returnType: tStr },
  trim: { params: { text: tStr }, returnType: tStr },
  stringStartsWith: { params: { text: tStr, prefix: tStr }, returnType: tBool },
  stringEndsWith: { params: { text: tStr, suffix: tStr }, returnType: tBool },
  toString: { params: { value: tInf() }, returnType: tStr },
  urlEncode: { params: { text: tStr }, returnType: tStr },
  base64urlEncode: { params: { text: tStr }, returnType: tStr },
  base64urlDecode: { params: { encoded: tStr }, returnType: tStr },
  pick: { params: { obj: tInf(), keys: tArr(tStr) }, returnType: tInf() },
  arrayAppend: {
    params: { array: tArr(tInf()), element: tInf() },
    returnType: tArr(tInf()),
  },
  arrayIncludes: {
    params: { array: tArr(tInf()), item: tInf() },
    returnType: tBool,
  },
  indexBy: {
    params: { array: tArr(tInf()), key: tStr },
    returnType: tInf(),
  },
  arrayConcat: {
    params: { parts: tArr(tArr(tInf())) },
    returnType: tArr(tInf()),
  },
  arrayJoin: {
    params: { array: tArr(tInf()), delimiter: tStr },
    returnType: tStr,
  },
  join: {
    params: { array: tArr(tInf()), delimiter: tStr },
    returnType: tStr,
  },
  assert: { params: { condition: tBool, message: tStr }, returnType: tBool },
  doc: { params: { value: tInf() }, returnType: tInf() },
  merge: { params: { a: tObj([]), b: tObj([]) }, returnType: tInf() },
  sha256: {
    params: { data: tStr, encoding: tStr },
    returnType: tObj([{ name: "hash", type: tStr }]),
  },
  base64Encode: {
    params: { text: tStr },
    returnType: tObj([{ name: "encoded", type: tStr }]),
  },
  base64Decode: {
    params: { encoded: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "text", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  base64DecodedSize: {
    params: { encoded: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "bytes", type: tNum },
      { name: "error", type: tStr },
    ]),
  },
  dateIso: {
    params: { ms: tNum },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "iso", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  parseUrl: {
    params: { url: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "protocol", type: tStr },
      { name: "hostname", type: tStr },
      { name: "port", type: tStr },
      { name: "username", type: tStr },
      { name: "password", type: tStr },
      { name: "pathname", type: tStr },
      { name: "search", type: tStr },
      { name: "href", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  parseNumber: {
    params: { text: tStr, radix: tNum },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "value", type: tNum },
    ]),
  },
  mathFloor: { params: { value: tNum }, returnType: tNum },
  mathCeil: { params: { value: tNum }, returnType: tNum },
  mathRound: { params: { value: tNum }, returnType: tNum },
  mathAbs: { params: { value: tNum }, returnType: tNum },
  mathMin: { params: { a: tNum, b: tNum }, returnType: tNum },
  mathMax: { params: { a: tNum, b: tNum }, returnType: tNum },
  mathPow: { params: { a: tNum, b: tNum }, returnType: tNum },
  range: { params: { start: tNum, end: tNum }, returnType: tArr(tNum) },
  arrayReverse: { params: { array: tArr(tInf()) }, returnType: tArr(tInf()) },
  reverse: { params: { array: tArr(tInf()) }, returnType: tArr(tInf()) },
  arraySortBy: {
    params: { items: tArr(tInf()), keys: tArr(tInf()) },
    returnType: tArr(tInf()),
  },
  hmacSha256: {
    params: { key: tStr, data: tStr, encoding: tStr, keyEncoding: tStr },
    returnType: tObj([{ name: "signature", type: tStr }]),
  },
  timingSafeEqual: {
    params: { a: tStr, b: tStr },
    returnType: tObj([{ name: "equal", type: tBool }]),
  },
  generateEd25519KeyPair: {
    params: {},
    returnType: tObj([{ name: "publicKey", type: tStr }, {
      name: "privateKey",
      type: tStr,
    }]),
  },
  generateX25519KeyPair: {
    params: {},
    returnType: tObj([{ name: "publicKey", type: tStr }, {
      name: "privateKey",
      type: tStr,
    }]),
  },
  ed25519PublicFromPrivate: { params: { privateKey: tStr }, returnType: tStr },
  x25519PublicFromPrivate: { params: { privateKey: tStr }, returnType: tStr },
  ed25519Sign: { params: { data: tStr, privateKey: tStr }, returnType: tStr },
  aesGenerateKey: { params: {}, returnType: tStr },
  aesEncrypt: {
    params: { plaintext: tStr, key: tStr },
    returnType: tObj([{ name: "ciphertext", type: tStr }, {
      name: "iv",
      type: tStr,
    }]),
  },
  aesDecrypt: {
    params: { ciphertext: tStr, iv: tStr, key: tStr },
    returnType: tStr,
  },
  tryAesDecrypt: {
    params: { ciphertext: tStr, iv: tStr, key: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "plaintext", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  x25519DeriveKey: {
    params: {
      myPrivateKey: tStr,
      theirPublicKey: tStr,
      salt: tStr,
      info: tStr,
    },
    returnType: tStr,
  },
  generateHybridKemKeyPair: {
    params: {},
    returnType: tObj([
      { name: "publicKey", type: tStr },
      { name: "privateKey", type: tStr },
    ]),
  },
  hybridKemPublicFromPrivate: {
    params: { privateKey: tStr },
    returnType: tObj([{ name: "publicKey", type: tStr }]),
  },
  hybridKemEncapsulate: {
    params: { publicKey: tStr, salt: tStr, info: tStr },
    returnType: tObj([
      { name: "ciphertext", type: tStr },
      { name: "sharedKey", type: tStr },
    ]),
  },
  hybridKemDecapsulate: {
    params: {
      ciphertext: tStr,
      privateKey: tStr,
      salt: tStr,
      info: tStr,
    },
    returnType: tObj([{ name: "sharedKey", type: tStr }]),
  },
  generateHybridSignKeyPair: {
    params: {},
    returnType: tObj([
      { name: "publicKey", type: tStr },
      { name: "privateKey", type: tStr },
    ]),
  },
  hybridSignPublicFromPrivate: {
    params: { privateKey: tStr },
    returnType: tObj([{ name: "publicKey", type: tStr }]),
  },
  hybridSign: {
    params: { data: tStr, privateKey: tStr },
    returnType: tObj([{ name: "signature", type: tStr }]),
  },
  hybridVerify: {
    params: { data: tStr, signature: tStr, publicKey: tStr },
    returnType: tObj([{ name: "valid", type: tBool }]),
  },
  httpRequest: {
    params: {
      host: tStr,
      method: tStr,
      path: tStr,
      url: tStr,
      headers: tObj([]),
      body: tStr,
      timeout: tNum,
      subdomain: tStr,
    },
    returnType: tObj([
      { name: "status", type: tNum },
      { name: "body", type: tStr },
      { name: "ok", type: tBool },
      { name: "error", type: tStr },
    ]),
  },
  timestamp: { params: {}, returnType: tNum },
  randomBytes: { params: { length: tNum, encoding: tStr }, returnType: tStr },
};

const inferTypes = (program: Program): void => {
  const resolvedTypes = new Map<TypeExpr, TypeExpr>();
  const nodeDescriptions = new Map<TypeExpr, string>();

  const resolve = (t: TypeExpr, visiting = new Set<TypeExpr>()): TypeExpr => {
    if (visiting.has(t)) {
      return { kind: "primitive", name: "string" };
    }
    const next = resolvedTypes.get(t);
    if (next) {
      visiting.add(t);
      const res = resolve(next, visiting);
      visiting.delete(t);
      if (res !== next) resolvedTypes.set(t, res);
      return res;
    }
    return t;
  };

  const occursIn = (
    needle: TypeExpr,
    haystack: TypeExpr,
    seen = new Set<TypeExpr>(),
  ): boolean => {
    const r = resolve(haystack);
    if (r === needle) return true;
    if (seen.has(r)) return false;
    seen.add(r);
    if (r.kind === "array") {
      return occursIn(needle, r.element, seen);
    }
    if (r.kind === "object") {
      return r.fields.some((f) => occursIn(needle, f.type, seen));
    }
    return false;
  };

  const unify = (t1: TypeExpr, t2: TypeExpr): void => {
    const r1 = resolve(t1);
    const r2 = resolve(t2);
    if (r1 === r2) return;

    if (r1.kind === "primitive" && r1.name === "inferred") {
      if (!occursIn(r1, r2)) resolvedTypes.set(r1, r2);
      return;
    }
    if (r2.kind === "primitive" && r2.name === "inferred") {
      if (!occursIn(r2, r1)) resolvedTypes.set(r2, r1);
      return;
    }

    if (r1.kind === "primitive" && r2.kind === "primitive") {
      return;
    }

    if (r1.kind === "array" && r2.kind === "array") {
      unify(r1.element, r2.element);
      return;
    }

    if (r1.kind === "object" && r2.kind === "object") {
      const fields2 = new Map(r2.fields.map((f) => [f.name, f.type]));
      for (const f1 of r1.fields) {
        const f2Type = fields2.get(f1.name);
        if (f2Type) {
          unify(f1.type, f2Type);
        }
      }
      return;
    }
  };

  const resolveDeep = (
    t: TypeExpr,
    visiting = new Set<TypeExpr>(),
  ): TypeExpr => {
    const r = resolve(t);
    if (visiting.has(r)) {
      return { kind: "primitive", name: "string" };
    }
    if (r.kind === "primitive") {
      if (r.name === "inferred") {
        return { kind: "primitive", name: "string" };
      }
      return r;
    }
    visiting.add(r);
    if (r.kind === "array") {
      const element = resolveDeep(r.element, visiting);
      visiting.delete(r);
      return { kind: "array", element };
    }
    if (r.kind === "object") {
      const fields = r.fields.map((f) => ({
        name: f.name,
        type: resolveDeep(f.type, visiting),
      }));
      visiting.delete(r);
      return { kind: "object", fields };
    }
    visiting.delete(r);
    return r;
  };

  const fnsMap = new Map(program.functions.map((f) => [f.name, f]));

  const findFn = (v: Value): FnDef | undefined => {
    if (v.kind === "reference") return fnsMap.get(v.name);
    if (v.kind === "override") return fnsMap.get(v.target);
    return undefined;
  };

  const constrain = (
    expr: Value,
    expectedType: TypeExpr,
    locals: Map<string, TypeExpr>,
  ): void => {
    switch (expr.kind) {
      case "string":
        unify(expectedType, { kind: "primitive", name: "string" });
        break;
      case "number":
        unify(expectedType, { kind: "primitive", name: "number" });
        break;
      case "boolean":
        unify(expectedType, { kind: "primitive", name: "boolean" });
        break;
      case "null":
      case "undefined":
        break;
      case "reference": {
        const localType = locals.get(expr.name);
        if (localType) {
          unify(expectedType, localType);
        }
        break;
      }
      case "dot_access": {
        const fieldType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        unify(expectedType, fieldType);
        const objType = {
          kind: "object" as const,
          fields: [{ name: expr.field, type: fieldType }],
        };
        constrain(expr.base, objType, locals);
        break;
      }
      case "index_access":
        constrain(expr.index, { kind: "primitive", name: "number" }, locals);
        constrain(expr.base, { kind: "array", element: expectedType }, locals);
        break;
      case "unary_op":
        if (expr.op === "-") {
          unify(expectedType, { kind: "primitive", name: "number" });
          constrain(
            expr.operand,
            { kind: "primitive", name: "number" },
            locals,
          );
        } else if (expr.op === "!") {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          constrain(
            expr.operand,
            { kind: "primitive", name: "boolean" },
            locals,
          );
        }
        break;
      case "binary_op":
        if (expr.op === "+") {
          constrain(expr.left, expectedType, locals);
          constrain(expr.right, expectedType, locals);
        } else if (["-", "*", "/", "%"].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "number" });
          constrain(expr.left, { kind: "primitive", name: "number" }, locals);
          constrain(expr.right, { kind: "primitive", name: "number" }, locals);
        } else if (["<", ">", "<=", ">="].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          const opType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          constrain(expr.left, opType, locals);
          constrain(expr.right, opType, locals);
        } else if (["==", "!="].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          const opType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          constrain(expr.left, opType, locals);
          constrain(expr.right, opType, locals);
        } else if (["&&", "||"].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          constrain(expr.left, { kind: "primitive", name: "boolean" }, locals);
          constrain(expr.right, { kind: "primitive", name: "boolean" }, locals);
        } else if (expr.op === "??") {
          constrain(expr.left, expectedType, locals);
          constrain(expr.right, expectedType, locals);
        }
        break;
      case "ternary":
        constrain(
          expr.condition,
          { kind: "primitive", name: "boolean" },
          locals,
        );
        constrain(expr.then, expectedType, locals);
        constrain(expr.else, expectedType, locals);
        break;
      case "array": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        unify(expectedType, { kind: "array", element: elementType });
        for (const e of expr.elements) {
          constrain(e, elementType, locals);
        }
        break;
      }
      case "object": {
        const fields: Array<{ name: string; type: TypeExpr }> = [];
        for (const f of expr.fields) {
          const fType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          constrain(f.value, fType, locals);
          fields.push({ name: f.key, type: fType });
        }
        unify(expectedType, { kind: "object", fields });
        break;
      }
      case "call": {
        const sig = Object.hasOwn(BUILTIN_SIGNATURES, expr.op)
          ? BUILTIN_SIGNATURES[expr.op]
          : undefined;
        if (sig) {
          unify(expectedType, sig.returnType);
          for (const arg of expr.args) {
            const expectedArgType = sig.params[arg.key];
            if (expectedArgType) {
              constrain(arg.value, expectedArgType, locals);
            }
          }
        }
        break;
      }
      case "user_call": {
        const fn = fnsMap.get(expr.fn);
        if (fn) {
          unify(
            expectedType,
            fn.returnType ?? { kind: "primitive", name: "inferred" },
          );
          for (const arg of expr.args) {
            const param = fn.params.find((p) => p.name === arg.key);
            if (param) {
              constrain(arg.value, param.type, locals);
            }
          }
        }
        break;
      }
      case "dag_call": {
        const fn = findFn(expr.fn);
        if (fn) {
          unify(
            expectedType,
            fn.returnType ?? { kind: "primitive", name: "inferred" },
          );
          for (const arg of expr.args) {
            const param = fn.params.find((p) => p.name === arg.key);
            if (param) {
              constrain(arg.value, param.type, locals);
            }
          }
        }
        break;
      }
      case "override": {
        const targetFn = fnsMap.get(expr.target);
        if (targetFn) {
          for (const r of expr.replacements) {
            const replFn = fnsMap.get(r.value);
            if (replFn) {
              for (const rp of replFn.params) {
                const tp = targetFn.params.find((p) => p.name === rp.name);
                if (tp) {
                  unify(rp.type, tp.type);
                }
              }
              if (replFn.returnType && targetFn.returnType) {
                unify(replFn.returnType, targetFn.returnType);
              }
            }
          }
        } else {
          const sig = Object.hasOwn(BUILTIN_SIGNATURES, expr.target)
            ? BUILTIN_SIGNATURES[expr.target]
            : undefined;
          if (sig) {
            for (const r of expr.replacements) {
              const replFn = fnsMap.get(r.value);
              if (replFn) {
                for (const rp of replFn.params) {
                  const tpType = sig.params[rp.name];
                  if (tpType) {
                    unify(rp.type, tpType);
                  }
                }
                if (replFn.returnType) {
                  unify(replFn.returnType, sig.returnType);
                }
              }
            }
          }
        }
        break;
      }
      case "map": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        constrain(expr.array, { kind: "array", element: elementType }, locals);
        const fnDef = findFn(expr.fn);
        if (fnDef && fnDef.params.length > 0) {
          unify(fnDef.params[0].type, elementType);
          const capCount = expr.captures?.length ?? 0;
          if (fnDef.params.length - capCount === 2) {
            unify(fnDef.params[1].type, { kind: "primitive", name: "number" });
          }
          if (expr.captures) {
            for (const cap of expr.captures) {
              const p = fnDef.params.find((param) => param.name === cap.key);
              if (p) constrain(cap.value, p.type, locals);
            }
          }
          const retType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          unify(
            fnDef.returnType ?? { kind: "primitive", name: "inferred" },
            retType,
          );
          unify(expectedType, { kind: "array", element: retType });
        }
        break;
      }
      case "filter": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        constrain(expr.array, { kind: "array", element: elementType }, locals);
        const fnDef = findFn(expr.fn);
        if (fnDef && fnDef.params.length > 0) {
          unify(fnDef.params[0].type, elementType);
          const capCount = expr.captures?.length ?? 0;
          if (fnDef.params.length - capCount === 2) {
            unify(fnDef.params[1].type, { kind: "primitive", name: "number" });
          }
          if (expr.captures) {
            for (const cap of expr.captures) {
              const p = fnDef.params.find((param) => param.name === cap.key);
              if (p) constrain(cap.value, p.type, locals);
            }
          }
          unify(fnDef.returnType ?? { kind: "primitive", name: "inferred" }, {
            kind: "primitive",
            name: "boolean",
          });
        }
        unify(expectedType, { kind: "array", element: elementType });
        break;
      }
      case "reduce": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        constrain(expr.array, { kind: "array", element: elementType }, locals);
        constrain(expr.initial, expectedType, locals);
        const fnDef = findFn(expr.fn);
        if (fnDef && fnDef.params.length >= 2) {
          unify(fnDef.params[0].type, expectedType);
          unify(fnDef.params[1].type, elementType);
          if (expr.captures) {
            for (const cap of expr.captures) {
              const p = fnDef.params.find((param) => param.name === cap.key);
              if (p) constrain(cap.value, p.type, locals);
            }
          }
          unify(
            fnDef.returnType ?? { kind: "primitive", name: "inferred" },
            expectedType,
          );
        }
        break;
      }
    }
  };

  const constrainStatement = (
    stmt: Statement,
    locals: Map<string, TypeExpr>,
  ): void => {
    switch (stmt.kind) {
      case "assignment": {
        let t = locals.get(stmt.name);
        if (!t) {
          t = { kind: "primitive", name: "inferred" };
          nodeDescriptions.set(t, `variable '${stmt.name}'`);
          locals.set(stmt.name, t);
        }
        constrain(stmt.value, t, locals);
        break;
      }
      case "void_call": {
        const fakeExpr: Value = {
          kind: "call",
          op: stmt.call.op,
          args: stmt.call.args,
        };
        constrain(fakeExpr, { kind: "primitive", name: "inferred" }, locals);
        break;
      }
      case "user_void_call": {
        const fakeExpr: Value = {
          kind: "user_call",
          fn: stmt.fn,
          args: stmt.args,
        };
        constrain(fakeExpr, { kind: "primitive", name: "inferred" }, locals);
        break;
      }
      case "if_else":
        constrain(
          stmt.condition,
          { kind: "primitive", name: "boolean" },
          locals,
        );
        for (const s of stmt.then) constrainStatement(s, locals);
        if (stmt.else) {
          for (const s of stmt.else) constrainStatement(s, locals);
        }
        break;
      case "return":
        constrain(stmt.value, { kind: "primitive", name: "inferred" }, locals);
        break;
    }
  };

  for (const fn of program.functions) {
    for (const p of fn.params) {
      if (p.type.kind === "primitive" && p.type.name === "inferred") {
        nodeDescriptions.set(
          p.type,
          `parameter '${p.name}' in function '${fn.name}'`,
        );
      }
    }
  }

  for (const fn of program.functions) {
    const locals = new Map<string, TypeExpr>();
    for (const p of fn.params) {
      locals.set(p.name, p.type);
    }
    for (const s of fn.body) {
      constrainStatement(s, locals);
    }
    const retType = fn.returnType ?? { kind: "primitive", name: "inferred" };
    constrain(fn.returnValue, retType, locals);
    if (!fn.returnType) {
      (fn as any).returnType = retType;
    }
  }

  for (const fn of program.functions) {
    for (const p of fn.params) {
      (p as any).type = resolveDeep(p.type);
    }
    if (fn.returnType) {
      (fn as any).returnType = resolveDeep(fn.returnType);
    }
  }
};

export const validateFnSemantics = (
  fn: FnDef,
  knownFns: ReadonlySet<string>,
): void => {
  validateUserIdentifier(fn.name, "function", undefined, true);
  const paramNames = new Set<string>();
  for (const p of fn.params) {
    validateUserIdentifier(p.name, "parameter", undefined, true);
    if (paramNames.has(p.name)) {
      throw new Error(`Duplicate parameter '${p.name}' in '${fn.name}'`);
    }
    paramNames.add(p.name);
  }

  const checkValue = (v: Value, inScope: ReadonlySet<string>): void => {
    switch (v.kind) {
      case "string":
      case "number":
      case "boolean":
      case "null":
      case "undefined":
        return;
      case "reference":
        validateUserIdentifier(v.name, "reference", undefined, true);
        if (!inScope.has(v.name) && !knownFns.has(v.name)) {
          throw new Error(`Undefined reference: '${v.name}'`);
        }
        return;
      case "dot_access":
        checkValue(v.base, inScope);
        return;
      case "index_access":
        checkValue(v.base, inScope);
        checkValue(v.index, inScope);
        return;
      case "array":
        v.elements.forEach((e) => checkValue(e, inScope));
        return;
      case "object":
        for (const f of v.fields) {
          if (f.key.startsWith("__arg")) {
            throw new Error(
              `Reserved key '${f.key}' is not permitted in object literals`,
            );
          }
          checkValue(f.value, inScope);
        }
        return;
      case "binary_op":
        checkValue(v.left, inScope);
        checkValue(v.right, inScope);
        return;
      case "unary_op":
        checkValue(v.operand, inScope);
        return;
      case "ternary":
        checkValue(v.condition, inScope);
        checkValue(v.then, inScope);
        checkValue(v.else, inScope);
        return;
      case "call":
        if (v.op === "doc") return;
        validateOpName(v.op);
        for (const a of v.args) {
          if (a.key.startsWith("__arg")) {
            throw new Error(
              `Reserved key '${a.key}' is not permitted in call arguments`,
            );
          }
          checkValue(a.value, inScope);
        }
        return;
      case "user_call":
        validateUserIdentifier(v.fn, "function", undefined, true);
        for (const a of v.args) {
          if (a.key.startsWith("__arg")) {
            throw new Error(
              `Reserved key '${a.key}' is not permitted in call arguments`,
            );
          }
          checkValue(a.value, inScope);
        }
        return;
      case "map":
      case "filter":
        checkValue(v.fn, inScope);
        checkValue(v.array, inScope);
        v.captures?.forEach((c) => {
          validateUserIdentifier(c.key, "variable", undefined, true);
          checkValue(c.value, inScope);
        });
        return;
      case "reduce":
        checkValue(v.fn, inScope);
        checkValue(v.initial, inScope);
        checkValue(v.array, inScope);
        v.captures?.forEach((c) => {
          validateUserIdentifier(c.key, "variable", undefined, true);
          checkValue(c.value, inScope);
        });
        return;
      case "override":
        return;
      case "dag_call":
        checkValue(v.fn, inScope);
        for (const a of v.args) {
          // Allow compiler-generated __argN only when fn is an override expression
          if (a.key.startsWith("__arg") && v.fn.kind !== "override") {
            throw new Error(
              `Reserved key '${a.key}' is not permitted in call arguments`,
            );
          }
          checkValue(a.value, inScope);
        }
        return;
    }
  };

  const checkStatements = (
    stmts: readonly Statement[],
    inScope: Set<string>,
  ): void => {
    for (const stmt of stmts) {
      switch (stmt.kind) {
        case "assignment":
          validateUserIdentifier(stmt.name, "variable", undefined, true);
          if (paramNames.has(stmt.name)) {
            throw new Error(`Cannot reassign parameter '${stmt.name}'`);
          }
          checkValue(stmt.value, inScope);
          inScope.add(stmt.name);
          break;
        case "return":
          checkValue(stmt.value, inScope);
          break;
        case "void_call":
          if (stmt.call.op === "doc") break;
          validateOpName(stmt.call.op);
          for (const a of stmt.call.args) {
            if (a.key.startsWith("__arg")) {
              throw new Error(
                `Reserved key '${a.key}' is not permitted in call arguments`,
              );
            }
            checkValue(a.value, inScope);
          }
          break;
        case "user_void_call":
          validateUserIdentifier(stmt.fn, "function", undefined, true);
          for (const a of stmt.args) {
            if (a.key.startsWith("__arg")) {
              throw new Error(
                `Reserved key '${a.key}' is not permitted in call arguments`,
              );
            }
            checkValue(a.value, inScope);
          }
          break;
        case "if_else": {
          checkValue(stmt.condition, inScope);
          const preScope = new Set(inScope);
          const thenScope = new Set(preScope);
          checkStatements(stmt.then, thenScope);
          const elseScope = new Set(preScope);
          if (stmt.else) {
            checkStatements(stmt.else, elseScope);
          }
          for (const k of thenScope) inScope.add(k);
          for (const k of elseScope) inScope.add(k);
          break;
        }
      }
    }
  };

  const scope = new Set<string>(paramNames);
  checkStatements(fn.body, scope);
  checkValue(fn.returnValue, scope);
};

export const validateProgramSemantics = (
  program: Program,
  roots?: readonly FnDef[],
): void => {
  const knownFns = new Set<string>([
    ...program.functions.map((f) => f.name),
    ...program.imports.flatMap((imp) => imp.names),
  ]);
  checkFnCallCycles(program.functions);
  const fnsByName = new Map(program.functions.map((f) => [f.name, f]));
  const targets: FnDef[] = [];
  if (!roots) {
    targets.push(...program.functions);
  } else {
    const visited = new Set<string>();
    const visit = (fn: FnDef): void => {
      if (visited.has(fn.name)) return;
      visited.add(fn.name);
      targets.push(fn);
      const refs = new Set<string>([
        ...collectFnRefsFromStmts(fn.body),
        ...collectFnRefs(fn.returnValue),
      ]);
      for (const r of refs) {
        const dep = fnsByName.get(r);
        if (dep) visit(dep);
      }
    };
    roots.forEach(visit);
  }
  for (const fn of targets) {
    validateFnSemantics(fn, knownFns);
  }
};

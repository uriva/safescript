import type {
  FnDef,
  ImportDecl,
  Program,
  Statement,
  TypeExpr,
  Value,
} from "./ast.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";
import { builtinUnaryFields } from "./registry.ts";

// Alpha-renaming state: tracks canonical name assignments per function scope.
type RenameState = {
  readonly map: Map<string, string>;
  paramCounter: number;
  varCounter: number;
};

const freshState = (): RenameState => ({
  map: new Map(),
  paramCounter: 0,
  varCounter: 0,
});

const renameParam = (state: RenameState, name: string): string => {
  const canonical = `_p${state.paramCounter++}`;
  state.map.set(name, canonical);
  return canonical;
};

const renameVar = (state: RenameState, name: string): string => {
  const existing = state.map.get(name);
  if (existing !== undefined) return existing;
  const canonical = `_v${state.varCounter++}`;
  state.map.set(name, canonical);
  return canonical;
};

const quote = (s: string): string => JSON.stringify(s);

// --- Serialization helpers ---

const serializeType = (t: TypeExpr): string => {
  switch (t.kind) {
    case "primitive":
      return t.name;
    case "array":
      return `${serializeType(t.element)}[]`;
    case "object":
      return `{${
        t.fields.map((f) => `${quote(f.name)}:${serializeType(f.type)}`).join(
          ",",
        )
      }}`;
  }
};

type ClosureCtx = {
  readonly fnByName: ReadonlyMap<string, FnDef>;
  readonly importByName: ReadonlyMap<string, ImportDecl>;
  readonly constByName: ReadonlyMap<string, Value>;
  readonly fnAliases: Map<string, string>;
  readonly queue: FnDef[];
};

const canonicalFn = (name: string, ctx?: ClosureCtx): string => {
  if (!ctx || !ctx.fnByName.has(name)) return name;
  const existing = ctx.fnAliases.get(name);
  if (existing !== undefined) return existing;
  const alias = `_f${ctx.fnAliases.size}`;
  ctx.fnAliases.set(name, alias);
  ctx.queue.push(ctx.fnByName.get(name)!);
  return alias;
};

const canonicalOp = (opName: string, ctx?: ClosureCtx): string => {
  if (!ctx) return opName;
  const imp = ctx.importByName.get(opName);
  if (!imp) return opName;
  return `import(${quote(imp.hash ?? imp.source)},${quote(opName)})`;
};

const canonicalCallArgs = (
  fnName: string,
  args: ReadonlyArray<{ readonly key: string; readonly value: Value }>,
  state: RenameState,
  ctx?: ClosureCtx,
): string => {
  const targetFn = ctx?.fnByName.get(fnName);
  if (!targetFn) {
    return args.map((a) =>
      `${quote(a.key)}:${serializeValue(a.value, state, ctx)}`
    ).join(",");
  }
  const paramIndex = new Map(targetFn.params.map((p, i) => [p.name, i]));
  return [...args]
    .sort((a, b) =>
      (paramIndex.get(a.key) ?? Number.MAX_SAFE_INTEGER) -
      (paramIndex.get(b.key) ?? Number.MAX_SAFE_INTEGER)
    )
    .map((a) => {
      const idx = paramIndex.get(a.key);
      const canonicalKey = idx !== undefined ? `_p${idx}` : a.key;
      return `${quote(canonicalKey)}:${serializeValue(a.value, state, ctx)}`;
    })
    .join(",");
};

const serializeValue = (
  v: Value,
  state: RenameState,
  ctx?: ClosureCtx,
): string => {
  switch (v.kind) {
    case "string":
      return quote(v.value);
    case "number":
      return String(v.value);
    case "boolean":
      return String(v.value);
    case "null":
      return "null";
    case "undefined":
      return "undefined";
    case "reference": {
      if (state.map.has(v.name)) return state.map.get(v.name)!;
      if (ctx) {
        const constVal = ctx.constByName.get(v.name);
        if (constVal !== undefined) {
          return serializeValue(constVal, freshState(), ctx);
        }
        if (ctx.fnByName.has(v.name)) return canonicalFn(v.name, ctx);
      }
      return v.name;
    }
    case "dot_access":
      return `${serializeValue(v.base, state, ctx)}${v.optional ? "?." : "."}${
        quote(v.field)
      }`;
    case "index_access":
      return `${serializeValue(v.base, state, ctx)}${v.optional ? "?.[" : "["}${
        serializeValue(v.index, state, ctx)
      }]`;
    case "array":
      return `[${
        v.elements.map((e) => serializeValue(e, state, ctx)).join(",")
      }]`;
    case "object":
      return `{${
        v.fields.map((f) =>
          `${quote(f.key)}:${serializeValue(f.value, state, ctx)}`
        ).join(",")
      }}`;
    case "call": {
      const opName = canonicalOp(v.op, ctx);
      return v.args.length === 0
        ? `${opName}()`
        : `${opName}({${
          v.args.map((a) =>
            `${quote(a.key)}:${serializeValue(a.value, state, ctx)}`
          ).join(",")
        }})`;
    }
    case "user_call": {
      const fnName = canonicalFn(v.fn, ctx);
      return v.args.length === 0
        ? `${fnName}()`
        : `${fnName}({${canonicalCallArgs(v.fn, v.args, state, ctx)}})`;
    }
    case "binary_op":
      return `(${serializeValue(v.left, state, ctx)}${v.op}${
        serializeValue(v.right, state, ctx)
      })`;
    case "unary_op":
      return `(${v.op}${serializeValue(v.operand, state, ctx)})`;
    case "ternary":
      return `(${serializeValue(v.condition, state, ctx)}?${
        serializeValue(v.then, state, ctx)
      }:${serializeValue(v.else, state, ctx)})`;
    case "map": {
      const caps = v.captures?.length
        ? `,{${
          v.captures.map((c) =>
            `${quote(c.key)}:${serializeValue(c.value, state, ctx)}`
          ).join(",")
        }}`
        : "";
      return `map(${serializeValue(v.fn, state, ctx)},${
        serializeValue(v.array, state, ctx)
      }${caps})`;
    }
    case "filter": {
      const caps = v.captures?.length
        ? `,{${
          v.captures.map((c) =>
            `${quote(c.key)}:${serializeValue(c.value, state, ctx)}`
          ).join(",")
        }}`
        : "";
      return `filter(${serializeValue(v.fn, state, ctx)},${
        serializeValue(v.array, state, ctx)
      }${caps})`;
    }
    case "reduce": {
      const caps = v.captures?.length
        ? `,{${
          v.captures.map((c) =>
            `${quote(c.key)}:${serializeValue(c.value, state, ctx)}`
          ).join(",")
        }}`
        : "";
      return `reduce(${serializeValue(v.fn, state, ctx)},${
        serializeValue(v.initial, state, ctx)
      },${serializeValue(v.array, state, ctx)}${caps})`;
    }
    case "override": {
      const target = canonicalFn(v.target, ctx);
      const reps = v.replacements.map((r) => {
        const key = ctx
          ? (ctx.fnByName.has(r.key)
            ? canonicalFn(r.key, ctx)
            : canonicalOp(r.key, ctx))
          : r.key;
        const val = canonicalFn(r.value, ctx);
        return `${quote(key)}:${quote(val)}`;
      });
      return `override(${quote(target)},{${reps.join(",")}})`;
    }
    case "dag_call":
      return `${serializeValue(v.fn, state, ctx)}({${
        v.args.map((a) =>
          `${quote(a.key)}:${serializeValue(a.value, state, ctx)}`
        ).join(",")
      }})`;
  }
};

const serializeStatements = (
  stmts: readonly Statement[],
  state: RenameState,
  ctx?: ClosureCtx,
): string =>
  stmts.map((stmt) => {
    switch (stmt.kind) {
      case "assignment": {
        const rhs = serializeValue(stmt.value, state, ctx);
        const canonical = renameVar(state, stmt.name);
        return `${canonical}=${rhs}`;
      }
      case "return": {
        return `return ${serializeValue(stmt.value, state, ctx)}`;
      }
      case "void_call": {
        const opName = canonicalOp(stmt.call.op, ctx);
        return stmt.call.args.length === 0
          ? `${opName}()`
          : `${opName}({${
            stmt.call.args.map((a) =>
              `${quote(a.key)}:${serializeValue(a.value, state, ctx)}`
            ).join(",")
          }})`;
      }
      case "user_void_call": {
        const fnName = canonicalFn(stmt.fn, ctx);
        return stmt.args.length === 0
          ? `${fnName}()`
          : `${fnName}({${canonicalCallArgs(stmt.fn, stmt.args, state, ctx)}})`;
      }
      case "if_else": {
        const cond = serializeValue(stmt.condition, state, ctx);
        const then = serializeStatements(stmt.then, state, ctx);
        const elseStr = stmt.else
          ? ` else{${serializeStatements(stmt.else, state, ctx)}}`
          : "";
        return `if ${cond}{${then}}${elseStr}`;
      }
    }
  }).join(";");

const serializeFn = (
  fn: FnDef,
  state: RenameState,
  ctx?: ClosureCtx,
): string => {
  const params = fn.params.map((p) => {
    const canonical = renameParam(state, p.name);
    const typeStr = serializeType(p.type);
    const defaultStr = p.defaultValue
      ? `=${
        p.defaultValue.kind === "string"
          ? quote(p.defaultValue.value)
          : String(p.defaultValue.value)
      }`
      : "";
    return `${canonical}:${typeStr}${defaultStr}`;
  }).join(",");
  const retType = fn.returnType ? `:${serializeType(fn.returnType)}` : "";
  const body = serializeStatements(fn.body, state, ctx);
  const ret = serializeValue(fn.returnValue, state, ctx);
  const name = canonicalFn(fn.name, ctx);
  return `${name}=(${params})${retType}=>{$${
    body ? `${body};` : ""
  }return ${ret}}`;
};

const serializeImport = (imp: ImportDecl): string => {
  const namesStr = imp.names.length === 1
    ? imp.names[0]
    : `{ ${imp.names.join(", ")} }`;
  const permsStr = imp.perms
    ? ` perms ${serializeValue(imp.perms, freshState())}`
    : "";
  const hashStr = imp.hash ? ` hash ${quote(imp.hash)}` : "";
  return `import ${namesStr} from ${quote(imp.source)}${permsStr}${hashStr}`;
};

const sha256Prefixed = async (text: string): Promise<string> => {
  const encoded = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  const hex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `sha256:${hex}`;
};

export const normalize = (source: string): string => {
  const program = parse(tokenize(source), builtinUnaryFields);
  const imports = program.imports.map(serializeImport);
  const fns = program.functions.map((fn) => serializeFn(fn, freshState()));
  return [...imports, ...fns].join("\n");
};

export const hashProgram = (source: string): Promise<string> =>
  sha256Prefixed(normalize(source));

export const normalizeFunctionClosure = (
  program: Program,
  fnName: string,
): string => {
  const fnByName = new Map(program.functions.map((f) => [f.name, f]));
  if (!fnByName.has(fnName)) {
    throw new Error(`Function '${fnName}' not found in program`);
  }
  const importByName = new Map<string, ImportDecl>(
    program.imports.flatMap((imp) => imp.names.map((name) => [name, imp])),
  );
  const constByName = new Map<string, Value>(
    (program.consts ?? []).map((c) => [c.name, c.value]),
  );
  const ctx: ClosureCtx = {
    fnByName,
    importByName,
    constByName,
    fnAliases: new Map(),
    queue: [],
  };
  canonicalFn(fnName, ctx);

  const drain = (
    index: number,
    acc: readonly string[],
  ): readonly string[] => {
    if (index >= ctx.queue.length) return acc;
    const serialized = serializeFn(ctx.queue[index], freshState(), ctx);
    return drain(index + 1, [...acc, serialized]);
  };

  return drain(0, []).join("\n");
};

export const hashFunctionClosure = (
  program: Program,
  fnName: string,
  salt = "",
): Promise<string> => {
  const normalized = normalizeFunctionClosure(program, fnName);
  return sha256Prefixed(salt ? `${salt}\n${normalized}` : normalized);
};

import type {
  ConstBinding,
  FnDef,
  ImportDecl,
  Program,
  Statement,
  Value,
} from "./ast.ts";
import { tokenize, type Token } from "./lexer.ts";
import { parse, type UserFnMeta } from "./parser.ts";
import { builtinUnaryFields } from "./registry.ts";

export type LoadSource = (
  spec: string,
  fromPath: string,
) => Promise<{ readonly path: string; readonly source: string }>;

const isLocalUnpinnedImport = (imp: ImportDecl): boolean =>
  !imp.hash && (imp.source.startsWith(".") || imp.source.startsWith("/"));

type ModuleExport =
  | {
    readonly kind: "fn";
    readonly internalName: string;
    readonly meta: UserFnMeta;
  }
  | { readonly kind: "const"; readonly value: Value };

type BundledModule = {
  readonly ownFunctions: readonly FnDef[];
  readonly functions: readonly FnDef[];
  readonly imports: readonly ImportDecl[];
  readonly docs: Program["docs"];
  readonly exports: ReadonlyMap<string, ModuleExport>;
};

// Lightweight pre-scan of top-level local unpinned imports so dependencies can
// be bundled first and their function parameter signatures supplied to parse().
const scanLocalImports = (
  tokens: readonly Token[],
): ReadonlyArray<{ readonly names: readonly string[]; readonly source: string }> => {
  const results: Array<{ names: string[]; source: string }> = [];
  let braceDepth = 0;
  let parenDepth = 0;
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
    if (braceDepth !== 0 || parenDepth !== 0 || k !== "import") continue;

    let j = i + 1;
    const names: string[] = [];
    if (tokens[j]?.kind === "{") {
      j++;
      while (j < tokens.length && tokens[j].kind !== "}") {
        if (tokens[j].kind === "ident") {
          const orig = tokens[j].value;
          j++;
          if (tokens[j]?.kind === "as" && tokens[j + 1]?.kind === "ident") {
            names.push(tokens[j + 1].value);
            j += 2;
          } else {
            names.push(orig);
          }
        } else {
          j++;
        }
      }
      if (tokens[j]?.kind === "}") j++;
    } else if (tokens[j]?.kind === "ident") {
      names.push(tokens[j].value);
      j++;
    }
    if (tokens[j]?.kind !== "from" || tokens[j + 1]?.kind !== "string") {
      continue;
    }
    const source = tokens[j + 1].value;
    j += 2;
    if (tokens[j]?.kind === "perms" && tokens[j + 1]?.kind === "{") {
      j += 2;
      let d = 1;
      while (j < tokens.length && d > 0) {
        if (tokens[j].kind === "{") d++;
        else if (tokens[j].kind === "}") d--;
        j++;
      }
    }
    const hasHash = tokens[j]?.kind === "hash";
    if (!hasHash && (source.startsWith(".") || source.startsWith("/"))) {
      results.push({ names, source });
    }
    i = j - 1;
  }
  return results;
};

const rewriteValue = (
  v: Value,
  fnRenames: ReadonlyMap<string, string>,
  constSubs: ReadonlyMap<string, Value>,
  locals: ReadonlySet<string>,
): Value => {
  switch (v.kind) {
    case "string":
    case "number":
    case "boolean":
    case "null":
    case "undefined":
      return v;
    case "reference": {
      if (locals.has(v.name)) return v;
      const constVal = constSubs.get(v.name);
      if (constVal !== undefined) return constVal;
      const renamed = fnRenames.get(v.name);
      return renamed ? { ...v, name: renamed } : v;
    }
    case "dot_access":
      return {
        ...v,
        base: rewriteValue(v.base, fnRenames, constSubs, locals),
      };
    case "index_access":
      return {
        ...v,
        base: rewriteValue(v.base, fnRenames, constSubs, locals),
        index: rewriteValue(v.index, fnRenames, constSubs, locals),
      };
    case "array":
      return {
        ...v,
        elements: v.elements.map((el) =>
          rewriteValue(el, fnRenames, constSubs, locals)
        ),
      };
    case "object":
      return {
        ...v,
        fields: v.fields.map((f) => ({
          ...f,
          value: rewriteValue(f.value, fnRenames, constSubs, locals),
        })),
      };
    case "call":
      return {
        ...v,
        args: v.args.map((a) => ({
          ...a,
          value: rewriteValue(a.value, fnRenames, constSubs, locals),
        })),
      };
    case "user_call":
      return {
        ...v,
        fn: !locals.has(v.fn) ? (fnRenames.get(v.fn) ?? v.fn) : v.fn,
        args: v.args.map((a) => ({
          ...a,
          value: rewriteValue(a.value, fnRenames, constSubs, locals),
        })),
      };
    case "binary_op":
      return {
        ...v,
        left: rewriteValue(v.left, fnRenames, constSubs, locals),
        right: rewriteValue(v.right, fnRenames, constSubs, locals),
      };
    case "unary_op":
      return {
        ...v,
        operand: rewriteValue(v.operand, fnRenames, constSubs, locals),
      };
    case "ternary":
      return {
        ...v,
        condition: rewriteValue(v.condition, fnRenames, constSubs, locals),
        then: rewriteValue(v.then, fnRenames, constSubs, locals),
        else: rewriteValue(v.else, fnRenames, constSubs, locals),
      };
    case "map":
    case "filter":
      return {
        ...v,
        fn: rewriteValue(v.fn, fnRenames, constSubs, locals),
        array: rewriteValue(v.array, fnRenames, constSubs, locals),
        ...(v.captures
          ? {
            captures: v.captures.map((c) => ({
              ...c,
              value: rewriteValue(c.value, fnRenames, constSubs, locals),
            })),
          }
          : {}),
      };
    case "reduce":
      return {
        ...v,
        fn: rewriteValue(v.fn, fnRenames, constSubs, locals),
        initial: rewriteValue(v.initial, fnRenames, constSubs, locals),
        array: rewriteValue(v.array, fnRenames, constSubs, locals),
        ...(v.captures
          ? {
            captures: v.captures.map((c) => ({
              ...c,
              value: rewriteValue(c.value, fnRenames, constSubs, locals),
            })),
          }
          : {}),
      };
    case "override":
      return {
        ...v,
        target: fnRenames.get(v.target) ?? v.target,
        replacements: v.replacements.map((r) => ({
          key: fnRenames.get(r.key) ?? r.key,
          value: fnRenames.get(r.value) ?? r.value,
        })),
      };
    case "dag_call":
      return {
        ...v,
        fn: rewriteValue(v.fn, fnRenames, constSubs, locals),
        args: v.args.map((a) => ({
          ...a,
          value: rewriteValue(a.value, fnRenames, constSubs, locals),
        })),
      };
  }
};

const rewriteStatements = (
  stmts: readonly Statement[],
  fnRenames: ReadonlyMap<string, string>,
  constSubs: ReadonlyMap<string, Value>,
  locals: ReadonlySet<string>,
): { readonly stmts: readonly Statement[]; readonly locals: ReadonlySet<string> } =>
  stmts.reduce<{
    readonly stmts: readonly Statement[];
    readonly locals: ReadonlySet<string>;
  }>(
    (acc, stmt) => {
      switch (stmt.kind) {
        case "assignment": {
          const value = rewriteValue(
            stmt.value,
            fnRenames,
            constSubs,
            acc.locals,
          );
          const nextLocals = new Set([...acc.locals, stmt.name]);
          return {
            stmts: [...acc.stmts, { ...stmt, value }],
            locals: nextLocals,
          };
        }
        case "void_call":
          return {
            stmts: [
              ...acc.stmts,
              {
                ...stmt,
                call: {
                  ...stmt.call,
                  args: stmt.call.args.map((a) => ({
                    ...a,
                    value: rewriteValue(
                      a.value,
                      fnRenames,
                      constSubs,
                      acc.locals,
                    ),
                  })),
                },
              },
            ],
            locals: acc.locals,
          };
        case "user_void_call":
          return {
            stmts: [
              ...acc.stmts,
              {
                ...stmt,
                fn: !acc.locals.has(stmt.fn)
                  ? (fnRenames.get(stmt.fn) ?? stmt.fn)
                  : stmt.fn,
                args: stmt.args.map((a) => ({
                  ...a,
                  value: rewriteValue(a.value, fnRenames, constSubs, acc.locals),
                })),
              },
            ],
            locals: acc.locals,
          };
        case "if_else": {
          const condition = rewriteValue(
            stmt.condition,
            fnRenames,
            constSubs,
            acc.locals,
          );
          const thenRes = rewriteStatements(
            stmt.then,
            fnRenames,
            constSubs,
            acc.locals,
          );
          const elseRes = stmt.else
            ? rewriteStatements(stmt.else, fnRenames, constSubs, acc.locals)
            : null;
          const nextLocals = new Set([
            ...acc.locals,
            ...thenRes.locals,
            ...(elseRes ? elseRes.locals : []),
          ]);
          return {
            stmts: [
              ...acc.stmts,
              {
                ...stmt,
                condition,
                then: thenRes.stmts,
                else: elseRes ? elseRes.stmts : null,
              },
            ],
            locals: nextLocals,
          };
        }
        case "return":
          return {
            stmts: [
              ...acc.stmts,
              {
                ...stmt,
                value: rewriteValue(
                  stmt.value,
                  fnRenames,
                  constSubs,
                  acc.locals,
                ),
              },
            ],
            locals: acc.locals,
          };
      }
    },
    { stmts: [], locals },
  );

const rewriteFn = (
  fn: FnDef,
  fnRenames: ReadonlyMap<string, string>,
  constSubs: ReadonlyMap<string, Value>,
): FnDef => {
  const paramLocals = new Set(fn.params.map((p) => p.name));
  const { stmts: body, locals } = rewriteStatements(
    fn.body,
    fnRenames,
    constSubs,
    paramLocals,
  );
  return {
    ...fn,
    name: fnRenames.get(fn.name) ?? fn.name,
    body,
    returnValue: rewriteValue(fn.returnValue, fnRenames, constSubs, locals),
  };
};

export const bundleProgram = async (
  entrySpec: string,
  loadSource: LoadSource,
  unaryFields: ReadonlyMap<string, string> = builtinUnaryFields,
): Promise<{
  readonly ownFunctions: readonly FnDef[];
  readonly program: Program;
}> => {
  const moduleCache = new Map<string, BundledModule>();
  const claimedFnNames = new Set<string>();
  const counter = { nextMod: 1, nextLambda: 0 };

  const loadModule = async (
    spec: string,
    fromPath: string,
    isEntry: boolean,
    visiting: ReadonlySet<string>,
  ): Promise<BundledModule> => {
    const { path, source } = await loadSource(spec, fromPath);
    if (visiting.has(path)) {
      throw new Error(`Circular import detected: '${spec}'`);
    }
    if (!isEntry) {
      const cached = moduleCache.get(path);
      if (cached) return cached;
    }

    const withModulePath = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.startsWith(`${path}:`)) throw e;
        throw new Error(`${path}: ${msg}`);
      }
    };

    const tokens = withModulePath(() => tokenize(source));
    const scannedLocals = scanLocalImports(tokens);
    const nextVisiting = new Set([...visiting, path]);

    const externalFns = new Map<string, UserFnMeta>();
    const externalConsts = new Map<string, Value>();
    const depBySpec = new Map<string, BundledModule>();
    for (const imp of scannedLocals) {
      const dep = depBySpec.get(imp.source) ??
        await loadModule(imp.source, path, false, nextVisiting);
      depBySpec.set(imp.source, dep);
      imp.names.forEach((name) => {
        const exp = dep.exports.get(name);
        if (exp?.kind === "fn") {
          externalFns.set(name, exp.meta);
        } else if (exp?.kind === "const") {
          externalConsts.set(name, exp.value);
        }
      });
    }

    const rawProgram = withModulePath(() =>
      parse(tokens, unaryFields, externalFns, externalConsts)
    );
    const localImports = rawProgram.imports.filter(isLocalUnpinnedImport);
    const pinnedImports = rawProgram.imports.filter(
      (imp) => !isLocalUnpinnedImport(imp),
    );

    const fnRenames = new Map<string, string>();
    const constSubs = new Map<string, Value>();
    const depFunctionsByName = new Map<string, FnDef>();
    const mergedImports: ImportDecl[] = [...pinnedImports];

    for (const imp of localImports) {
      const dep = depBySpec.get(imp.source) ??
        await loadModule(imp.source, path, false, nextVisiting);
      imp.names.forEach((name) => {
        const exp = dep.exports.get(name);
        if (!exp) {
          throw new Error(`Import '${name}' not found in ${imp.source}`);
        }
        if (exp.kind === "fn") {
          fnRenames.set(name, exp.internalName);
        } else {
          constSubs.set(name, exp.value);
        }
      });
      dep.functions.forEach((fn) => {
        if (!depFunctionsByName.has(fn.name)) {
          depFunctionsByName.set(fn.name, fn);
        }
      });
      mergedImports.push(...dep.imports);
    }

    const modId = isEntry ? 0 : counter.nextMod++;
    rawProgram.functions.forEach((fn) => {
      if (fn.name.startsWith("__lambda_")) {
        fnRenames.set(fn.name, `__lambda_${counter.nextLambda++}`);
      } else if (!isEntry) {
        const chosen = claimedFnNames.has(fn.name)
          ? `m${modId}__${fn.name}`
          : fn.name;
        claimedFnNames.add(chosen);
        if (chosen !== fn.name) {
          fnRenames.set(fn.name, chosen);
        }
      } else {
        claimedFnNames.add(fn.name);
      }
    });

    const rewrittenOwn = rawProgram.functions.map((fn) =>
      rewriteFn(fn, fnRenames, constSubs)
    );

    const exportsMap = new Map<string, ModuleExport>();
    rawProgram.functions.forEach((fn) => {
      if (!fn.name.startsWith("__lambda_")) {
        exportsMap.set(fn.name, {
          kind: "fn",
          internalName: fnRenames.get(fn.name) ?? fn.name,
          meta: {
            names: fn.params.map((p) => p.name),
            hasDefaults: fn.params.some((p) => p.defaultValue !== undefined),
          },
        });
      }
    });
    (rawProgram.consts ?? []).forEach((c: ConstBinding) => {
      exportsMap.set(c.name, { kind: "const", value: c.value });
    });

    const bundled: BundledModule = {
      ownFunctions: rewrittenOwn,
      functions: [...rewrittenOwn, ...depFunctionsByName.values()],
      imports: mergedImports,
      docs: rawProgram.docs,
      exports: exportsMap,
    };
    if (!isEntry) {
      moduleCache.set(path, bundled);
    }
    return bundled;
  };

  const entry = await loadModule(entrySpec, "", true, new Set());
  return {
    ownFunctions: entry.ownFunctions,
    program: {
      imports: entry.imports,
      functions: entry.functions,
      docs: entry.docs,
    },
  };
};

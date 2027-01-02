// Graph IR executor — runs a branded Dag with given param bindings.
//
// Execution state (ExecutionContext, composeLookup, step counter, recursion
// depth) is threaded explicitly through every call so concurrent executions
// never share mutable module-level stacks across awaits.
//
// Uses a synchronous fast path for all pure expressions, pure ops, and pure
// functions so zero Promises/microtasks are allocated unless an async op (e.g.
// HTTP, DB, crypto.subtle) actually returns a Promise.

import { runWithContext } from "../context.ts";
import { syncRunMap } from "../op.ts";
import { MAX_ARRAY_LENGTH, MAX_STRING_LENGTH } from "../ops/pure.ts";
import type { ExecutionContext } from "../types.ts";
import {
  type Dag,
  type EffectNode,
  type GraphNode,
  isGenuineDag,
  type NodeId,
} from "./graph.ts";
import type { OpEntry } from "./registry.ts";

export const MAX_EXECUTION_STEPS = 100_000;
export const MAX_CALL_DEPTH = 64;

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

const UNSET = Symbol("unset");
const EMPTY_STATIC_PARAMS: Record<string, unknown> = Object.freeze({});
const EMPTY_ENV: Map<string, unknown> = new Map();

type NodeCache = unknown[];
type Env = Map<string, unknown>;
type MaybePromise<T> = T | Promise<T>;

const isPromise = (v: unknown): v is Promise<unknown> => v instanceof Promise;

export type ExecOptions = {
  readonly ctx?: ExecutionContext;
  readonly composeLookup?: (name: string) => Dag | undefined;
  readonly steps?: { count: number };
  readonly depth?: number;
  readonly maxSteps?: number;
};

type ExecState = {
  readonly ctx?: ExecutionContext;
  readonly composeLookup?: (name: string) => Dag | undefined;
  readonly steps: { count: number };
  readonly depth: number;
  readonly maxSteps: number;
};

const tickStep = (exec: ExecState): void => {
  exec.steps.count++;
  if (exec.steps.count > exec.maxSteps) {
    throw new Error(
      `Execution step budget exceeded (${exec.maxSteps})`,
    );
  }
};

const defineSafeProp = (
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void => {
  if (key === "then" && typeof value === "function") {
    throw new Error("Function-valued 'then' property (thenable) is forbidden");
  }
  if (key === "__proto__") {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    target[key] = value;
  }
};

const assertNotThenable = (value: unknown): void => {
  if (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  ) {
    throw new Error("Thenable objects are forbidden in Safescript values");
  }
};

const evalFieldValue = (base: unknown, field: string): unknown => {
  if (base === null || base === undefined) return undefined;
  if (Array.isArray(base)) {
    if (field === "length") return base.length;
    if (
      field === "value" ||
      field === "result" ||
      field === "array" ||
      field === "parts"
    ) {
      return base;
    }
    return undefined;
  }
  if (typeof base === "string") {
    if (field === "length") return base.length;
    if (
      field === "text" ||
      field === "result" ||
      field === "value" ||
      field === "encoded" ||
      field === "hash" ||
      field === "bytes"
    ) {
      return base;
    }
    throw new Error(`Cannot access field '${field}' on non-object`);
  }
  if (typeof base === "number") {
    if (
      field === "value" ||
      field === "result" ||
      field === "timestamp" ||
      field === "length"
    ) {
      return base;
    }
    throw new Error(`Cannot access field '${field}' on non-object`);
  }
  if (typeof base === "boolean") {
    if (
      field === "value" ||
      field === "result" ||
      field === "ok"
    ) {
      return base;
    }
    throw new Error(`Cannot access field '${field}' on non-object`);
  }
  if (typeof base !== "object") {
    throw new Error(`Cannot access field '${field}' on non-object`);
  }
  const obj = base as Record<string, unknown>;
  if (
    (field === "value" ||
      field === "result" ||
      field === "obj") &&
    !Object.hasOwn(obj, field)
  ) {
    return obj;
  }
  return Object.hasOwn(obj, field) ? obj[field] : undefined;
};

const evalIndexValue = (
  base: unknown,
  idx: unknown,
  optional: boolean | undefined,
): unknown => {
  if (optional && (base === null || base === undefined)) {
    return undefined;
  }
  if (typeof idx === "string" && FORBIDDEN_KEYS.has(idx)) {
    throw new Error(`Forbidden property access: '${idx}'`);
  }
  if (Array.isArray(base)) {
    if (typeof idx !== "number" || !Number.isInteger(idx)) {
      throw new Error(`Array index must be an integer, got ${typeof idx}`);
    }
    return idx >= 0 && idx < base.length && Object.hasOwn(base, idx)
      ? base[idx]
      : undefined;
  }
  if (
    base !== null && typeof base === "object" && typeof idx === "string"
  ) {
    const obj = base as Record<string, unknown>;
    return Object.hasOwn(obj, idx) ? obj[idx] : undefined;
  }
  throw new Error("Cannot index non-array value");
};

const evalUnaryValue = (op: "-" | "!", v: unknown): unknown => {
  if (op === "!") return !v;
  if (typeof v !== "number") {
    throw new Error(`Unary '-' requires number, got ${typeof v}`);
  }
  return -v;
};

const evalNode = (
  id: NodeId,
  dag: Dag,
  cache: NodeCache,
  env: Env,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown> => {
  const node = dag.nodes[id];
  if (!node) {
    throw new Error(`Internal: invalid NodeId ${id}`);
  }
  if (node.kind === "var_read") {
    tickStep(exec);
    if (!env.has(node.name)) {
      throw new Error(`Undefined reference: '${node.name}'`);
    }
    return env.get(node.name);
  }
  const cached = cache[id];
  if (cached !== UNSET) return cached;
  tickStep(exec);
  const result = computeNode(node, dag, cache, env, registry, exec);
  if (isPromise(result)) {
    return result.then((resolved) => {
      assertNotThenable(resolved);
      cache[id] = resolved;
      return resolved;
    });
  }
  assertNotThenable(result);
  cache[id] = result;
  return result;
};

const computeNode = (
  node: GraphNode,
  dag: Dag,
  cache: NodeCache,
  env: Env,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown> => {
  switch (node.kind) {
    case "param":
      throw new Error(`Internal: param '${node.name}' not bound in cache`);
    case "var_read":
      throw new Error(`Internal: var_read should not reach computeNode`);
    case "literal":
      return node.value;
    case "array": {
      const elems = node.elements;
      if (elems.length > MAX_ARRAY_LENGTH) {
        throw new Error(
          `Array length exceeds maximum allowed (${MAX_ARRAY_LENGTH})`,
        );
      }
      const out: unknown[] = new Array(elems.length);
      for (let i = 0; i < elems.length; i++) {
        const val = evalNode(elems[i], dag, cache, env, registry, exec);
        if (isPromise(val)) {
          return (async () => {
            out[i] = await val;
            for (let j = i + 1; j < elems.length; j++) {
              out[j] = await evalNode(
                elems[j],
                dag,
                cache,
                env,
                registry,
                exec,
              );
            }
            return out;
          })();
        }
        out[i] = val;
      }
      return out;
    }
    case "object": {
      const fields = node.fields;
      const out: Record<string, unknown> = {};
      for (let i = 0; i < fields.length; i++) {
        const f = fields[i];
        const val = evalNode(f.value, dag, cache, env, registry, exec);
        if (isPromise(val)) {
          return (async () => {
            defineSafeProp(out, f.key, await val);
            for (let j = i + 1; j < fields.length; j++) {
              const fj = fields[j];
              const vj = await evalNode(
                fj.value,
                dag,
                cache,
                env,
                registry,
                exec,
              );
              defineSafeProp(out, fj.key, vj);
            }
            return out;
          })();
        }
        defineSafeProp(out, f.key, val);
      }
      return out;
    }
    case "field": {
      if (FORBIDDEN_KEYS.has(node.field)) {
        throw new Error(`Forbidden property access: '${node.field}'`);
      }
      const base = evalNode(node.base, dag, cache, env, registry, exec);
      if (isPromise(base)) {
        return base.then((b) => evalFieldValue(b, node.field));
      }
      return evalFieldValue(base, node.field);
    }
    case "index": {
      const base = evalNode(node.base, dag, cache, env, registry, exec);
      if (isPromise(base)) {
        return base.then((b) => {
          if (node.optional && (b === null || b === undefined)) {
            return undefined;
          }
          const idx = evalNode(node.index, dag, cache, env, registry, exec);
          return isPromise(idx)
            ? idx.then((iv) => evalIndexValue(b, iv, node.optional))
            : evalIndexValue(b, idx, node.optional);
        });
      }
      if (node.optional && (base === null || base === undefined)) {
        return undefined;
      }
      const idx = evalNode(node.index, dag, cache, env, registry, exec);
      if (isPromise(idx)) {
        return idx.then((iv) => evalIndexValue(base, iv, node.optional));
      }
      return evalIndexValue(base, idx, node.optional);
    }
    case "binary": {
      if (node.op === "&&") {
        const l = evalNode(node.left, dag, cache, env, registry, exec);
        if (isPromise(l)) {
          return l.then((lv) =>
            !lv ? lv : evalNode(node.right, dag, cache, env, registry, exec)
          );
        }
        if (!l) return l;
        return evalNode(node.right, dag, cache, env, registry, exec);
      }
      if (node.op === "||") {
        const l = evalNode(node.left, dag, cache, env, registry, exec);
        if (isPromise(l)) {
          return l.then((lv) =>
            lv ? lv : evalNode(node.right, dag, cache, env, registry, exec)
          );
        }
        if (l) return l;
        return evalNode(node.right, dag, cache, env, registry, exec);
      }
      if (node.op === "??") {
        const l = evalNode(node.left, dag, cache, env, registry, exec);
        if (isPromise(l)) {
          return l.then((lv) =>
            !isNullish(lv)
              ? lv
              : evalNode(node.right, dag, cache, env, registry, exec)
          );
        }
        if (!isNullish(l)) return l;
        return evalNode(node.right, dag, cache, env, registry, exec);
      }
      const l = evalNode(node.left, dag, cache, env, registry, exec);
      if (isPromise(l)) {
        return l.then((lv) => {
          const r = evalNode(node.right, dag, cache, env, registry, exec);
          return isPromise(r)
            ? r.then((rv) => evalBinary(node.op, lv, rv))
            : evalBinary(node.op, lv, r);
        });
      }
      const r = evalNode(node.right, dag, cache, env, registry, exec);
      if (isPromise(r)) {
        return r.then((rv) => evalBinary(node.op, l, rv));
      }
      return evalBinary(node.op, l, r);
    }
    case "unary": {
      const v = evalNode(node.operand, dag, cache, env, registry, exec);
      if (isPromise(v)) {
        return v.then((vv) => evalUnaryValue(node.op, vv));
      }
      return evalUnaryValue(node.op, v);
    }
    case "ternary": {
      const c = evalNode(node.cond, dag, cache, env, registry, exec);
      if (isPromise(c)) {
        return c.then((cv) =>
          evalNode(cv ? node.then : node.else, dag, cache, env, registry, exec)
        );
      }
      return evalNode(c ? node.then : node.else, dag, cache, env, registry, exec);
    }
    case "op":
      return evalOp(node, dag, cache, env, registry, exec);
    case "compose":
      return evalCompose(node, dag, cache, env, registry, exec);
    case "dagvalue":
      return node.dag;
    case "apply": {
      const innerDag = evalNode(node.fn, dag, cache, env, registry, exec);
      if (isPromise(innerDag)) {
        return (async () => {
          const d = await innerDag;
          if (!isGenuineDag(d)) {
            throw new Error(
              `apply: fn expression did not evaluate to a valid Dag (got ${typeof d})`,
            );
          }
          const argMap: Record<string, unknown> = {};
          for (const a of node.args) {
            const val = await evalNode(a.value, dag, cache, env, registry, exec);
            defineSafeProp(argMap, a.key, val);
          }
          return executeDagInternal(d, argMap, registry, {
            ...exec,
            depth: exec.depth + 1,
          });
        })();
      }
      if (!isGenuineDag(innerDag)) {
        throw new Error(
          `apply: fn expression did not evaluate to a valid Dag (got ${typeof innerDag})`,
        );
      }
      const argMap: Record<string, unknown> = {};
      for (let i = 0; i < node.args.length; i++) {
        const a = node.args[i];
        const val = evalNode(a.value, dag, cache, env, registry, exec);
        if (isPromise(val)) {
          return (async () => {
            defineSafeProp(argMap, a.key, await val);
            for (let j = i + 1; j < node.args.length; j++) {
              const aj = node.args[j];
              defineSafeProp(
                argMap,
                aj.key,
                await evalNode(aj.value, dag, cache, env, registry, exec),
              );
            }
            return executeDagInternal(innerDag, argMap, registry, {
              ...exec,
              depth: exec.depth + 1,
            });
          })();
        }
        defineSafeProp(argMap, a.key, val);
      }
      return executeDagInternal(innerDag, argMap, registry, {
        ...exec,
        depth: exec.depth + 1,
      });
    }
  }
};

const runMapOrFilter = (
  label: "__map" | "__filter",
  innerDag: unknown,
  arr: unknown,
  capEntries: ReadonlyArray<readonly [string, unknown]>,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown[]> => {
  if (!isGenuineDag(innerDag)) {
    const opName = label === "__map" ? "map" : "filter";
    throw new Error(
      `${opName}() first argument did not evaluate to a valid function Dag`,
    );
  }
  if (!Array.isArray(arr)) {
    const opName = label === "__map" ? "map" : "filter";
    const actualDesc = arr === null
      ? "null"
      : typeof arr === "object"
      ? `object with keys [${
        Object.keys(arr as Record<string, unknown>).join(", ")
      }]`
      : typeof arr;
    throw new Error(
      `${opName}() expects an array as its second argument, got ${actualDesc}`,
    );
  }
  if (arr.length > MAX_ARRAY_LENGTH) {
    throw new Error(
      `Array length exceeds maximum allowed (${MAX_ARRAY_LENGTH})`,
    );
  }
  const nonCapArity = innerDag.params.length - capEntries.length;
  if (nonCapArity !== 1 && nonCapArity !== 2) {
    throw new Error(
      `${label} fn '${innerDag.label}' must take 1 or 2 parameters, got ${nonCapArity}`,
    );
  }
  const pname = innerDag.params[0].name;
  const idxName = nonCapArity === 2 ? innerDag.params[1].name : null;
  const buildIterArgs = (
    el: unknown,
    idx: number,
  ): Record<string, unknown> => {
    const callArgs: Record<string, unknown> = {};
    for (let c = 0; c < capEntries.length; c++) {
      defineSafeProp(callArgs, capEntries[c][0], capEntries[c][1]);
    }
    defineSafeProp(callArgs, pname, el);
    if (idxName !== null) defineSafeProp(callArgs, idxName, idx);
    return callArgs;
  };
  const nextExec: ExecState = { ...exec, depth: exec.depth + 1 };

  if (label === "__map") {
    const out: unknown[] = new Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const r = executeDagInternal(
        innerDag,
        buildIterArgs(arr[i], i),
        registry,
        nextExec,
      );
      if (isPromise(r)) {
        const pending: Promise<unknown>[] = [r];
        try {
          for (let j = i + 1; j < arr.length; j++) {
            const rj = executeDagInternal(
              innerDag,
              buildIterArgs(arr[j], j),
              registry,
              nextExec,
            );
            pending.push(isPromise(rj) ? rj : Promise.resolve(rj));
          }
        } catch (err) {
          for (const p of pending) p.catch(() => {});
          throw err;
        }
        return Promise.all(pending).then((rest) => {
          for (let k = 0; k < rest.length; k++) out[i + k] = rest[k];
          return out;
        });
      }
      out[i] = r;
    }
    return out;
  }

  // __filter
  const flags: unknown[] = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const r = executeDagInternal(
      innerDag,
      buildIterArgs(arr[i], i),
      registry,
      nextExec,
    );
    if (isPromise(r)) {
      const pending: Promise<unknown>[] = [r];
      try {
        for (let j = i + 1; j < arr.length; j++) {
          const rj = executeDagInternal(
            innerDag,
            buildIterArgs(arr[j], j),
            registry,
            nextExec,
          );
          pending.push(isPromise(rj) ? rj : Promise.resolve(rj));
        }
      } catch (err) {
        for (const p of pending) p.catch(() => {});
        throw err;
      }
      return Promise.all(pending).then((rest) => {
        for (let k = 0; k < rest.length; k++) flags[i + k] = rest[k];
        return arr.filter((_, idx) => Boolean(flags[idx]));
      });
    }
    flags[i] = r;
  }
  const kept: unknown[] = [];
  for (let i = 0; i < arr.length; i++) {
    if (flags[i]) kept.push(arr[i]);
  }
  return kept;
};

const runReduce = (
  innerDag: unknown,
  init: unknown,
  arr: unknown,
  capEntries: ReadonlyArray<readonly [string, unknown]>,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown> => {
  if (!isGenuineDag(innerDag)) {
    throw new Error(
      "reduce() first argument did not evaluate to a valid function Dag",
    );
  }
  if (!Array.isArray(arr)) {
    const actualDesc = arr === null
      ? "null"
      : typeof arr === "object"
      ? `object with keys [${
        Object.keys(arr as Record<string, unknown>).join(", ")
      }]`
      : typeof arr;
    throw new Error(
      `reduce() expects an array as its third argument, got ${actualDesc}`,
    );
  }
  if (arr.length > MAX_ARRAY_LENGTH) {
    throw new Error(
      `Array length exceeds maximum allowed (${MAX_ARRAY_LENGTH})`,
    );
  }
  const expectedArity = 2 + capEntries.length;
  if (innerDag.params.length !== expectedArity) {
    throw new Error(
      `reduce fn '${innerDag.label}' must take 2 parameters, got ${innerDag.params.length}`,
    );
  }
  const p0 = innerDag.params[0].name;
  const p1 = innerDag.params[1].name;
  const nextExec: ExecState = { ...exec, depth: exec.depth + 1 };

  let acc = init;
  for (let i = 0; i < arr.length; i++) {
    const callArgs: Record<string, unknown> = {};
    for (let c = 0; c < capEntries.length; c++) {
      defineSafeProp(callArgs, capEntries[c][0], capEntries[c][1]);
    }
    defineSafeProp(callArgs, p0, acc);
    defineSafeProp(callArgs, p1, arr[i]);
    const nextAcc = executeDagInternal(innerDag, callArgs, registry, nextExec);
    if (isPromise(nextAcc)) {
      return (async () => {
        let a = await nextAcc;
        for (let j = i + 1; j < arr.length; j++) {
          const ca: Record<string, unknown> = {};
          for (let c = 0; c < capEntries.length; c++) {
            defineSafeProp(ca, capEntries[c][0], capEntries[c][1]);
          }
          defineSafeProp(ca, p0, a);
          defineSafeProp(ca, p1, arr[j]);
          a = await executeDagInternal(innerDag, ca, registry, nextExec);
        }
        return a;
      })();
    }
    acc = nextAcc;
  }
  return acc;
};

const invokeRegistryOp = (
  entry: OpEntry,
  resolvedStaticParams: Record<string, unknown>,
  dynamicParams: Record<string, unknown>,
  exec: ExecState,
): MaybePromise<unknown> => {
  if (entry.runWithExec) {
    const execCtx = {
      ctx: exec.ctx,
      steps: exec.steps,
      depth: exec.depth,
      maxSteps: exec.maxSteps,
    };
    return exec.ctx
      ? runWithContext(exec.ctx, () => entry.runWithExec!(dynamicParams, execCtx))
      : entry.runWithExec(dynamicParams, execCtx);
  }
  const dagOp = entry.create(resolvedStaticParams);
  const syncFn = syncRunMap.get(dagOp.run);
  if (syncFn) {
    return syncFn(dynamicParams);
  }
  return exec.ctx
    ? runWithContext(exec.ctx, () => Promise.resolve(dagOp.run(dynamicParams)))
    : dagOp.run(dynamicParams);
};

const evalOp = (
  node: Extract<GraphNode, { kind: "op" }>,
  dag: Dag,
  cache: NodeCache,
  env: Env,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown> => {
  if (node.label === "__map" || node.label === "__filter") {
    const fnArg = node.args.find((a) => a.key === "fn");
    const arrArg = node.args.find((a) => a.key === "array");
    if (!fnArg || !arrArg) {
      throw new Error(`${node.label} missing required args`);
    }
    const innerDag = evalNode(fnArg.value, dag, cache, env, registry, exec);
    const arr = isPromise(innerDag)
      ? null
      : evalNode(arrArg.value, dag, cache, env, registry, exec);
    const capArgs = node.args.filter((a) => a.key.startsWith("cap:"));
    if (isPromise(innerDag) || isPromise(arr)) {
      return (async () => {
        const d = await innerDag;
        const a = isPromise(innerDag)
          ? await evalNode(arrArg.value, dag, cache, env, registry, exec)
          : await arr;
        const capEntries: Array<readonly [string, unknown]> = [];
        for (const ca of capArgs) {
          capEntries.push([
            ca.key.slice(4),
            await evalNode(ca.value, dag, cache, env, registry, exec),
          ]);
        }
        return runMapOrFilter(node.label as "__map" | "__filter", d, a, capEntries, registry, exec);
      })();
    }
    const capEntries: Array<readonly [string, unknown]> = [];
    for (let i = 0; i < capArgs.length; i++) {
      const ca = capArgs[i];
      const val = evalNode(ca.value, dag, cache, env, registry, exec);
      if (isPromise(val)) {
        return (async () => {
          capEntries.push([ca.key.slice(4), await val]);
          for (let j = i + 1; j < capArgs.length; j++) {
            const cj = capArgs[j];
            capEntries.push([
              cj.key.slice(4),
              await evalNode(cj.value, dag, cache, env, registry, exec),
            ]);
          }
          return runMapOrFilter(
            node.label as "__map" | "__filter",
            innerDag,
            arr,
            capEntries,
            registry,
            exec,
          );
        })();
      }
      capEntries.push([ca.key.slice(4), val]);
    }
    return runMapOrFilter(
      node.label as "__map" | "__filter",
      innerDag,
      arr,
      capEntries,
      registry,
      exec,
    );
  }
  if (node.label === "__reduce") {
    const fnArg = node.args.find((a) => a.key === "fn");
    const initArg = node.args.find((a) => a.key === "initial");
    const arrArg = node.args.find((a) => a.key === "array");
    if (!fnArg || !initArg || !arrArg) {
      throw new Error("reduce missing required args");
    }
    const capArgs = node.args.filter((a) => a.key.startsWith("cap:"));
    const innerDag = evalNode(fnArg.value, dag, cache, env, registry, exec);
    if (isPromise(innerDag)) {
      return (async () => {
        const d = await innerDag;
        const init = await evalNode(initArg.value, dag, cache, env, registry, exec);
        const arr = await evalNode(arrArg.value, dag, cache, env, registry, exec);
        const capEntries: Array<readonly [string, unknown]> = [];
        for (const ca of capArgs) {
          capEntries.push([
            ca.key.slice(4),
            await evalNode(ca.value, dag, cache, env, registry, exec),
          ]);
        }
        return runReduce(d, init, arr, capEntries, registry, exec);
      })();
    }
    const init = evalNode(initArg.value, dag, cache, env, registry, exec);
    if (isPromise(init)) {
      return (async () => {
        const iv = await init;
        const arr = await evalNode(arrArg.value, dag, cache, env, registry, exec);
        const capEntries: Array<readonly [string, unknown]> = [];
        for (const ca of capArgs) {
          capEntries.push([
            ca.key.slice(4),
            await evalNode(ca.value, dag, cache, env, registry, exec),
          ]);
        }
        return runReduce(innerDag, iv, arr, capEntries, registry, exec);
      })();
    }
    const arr = evalNode(arrArg.value, dag, cache, env, registry, exec);
    if (isPromise(arr)) {
      return (async () => {
        const av = await arr;
        const capEntries: Array<readonly [string, unknown]> = [];
        for (const ca of capArgs) {
          capEntries.push([
            ca.key.slice(4),
            await evalNode(ca.value, dag, cache, env, registry, exec),
          ]);
        }
        return runReduce(innerDag, init, av, capEntries, registry, exec);
      })();
    }
    const capEntries: Array<readonly [string, unknown]> = [];
    for (let i = 0; i < capArgs.length; i++) {
      const ca = capArgs[i];
      const val = evalNode(ca.value, dag, cache, env, registry, exec);
      if (isPromise(val)) {
        return (async () => {
          capEntries.push([ca.key.slice(4), await val]);
          for (let j = i + 1; j < capArgs.length; j++) {
            const cj = capArgs[j];
            capEntries.push([
              cj.key.slice(4),
              await evalNode(cj.value, dag, cache, env, registry, exec),
            ]);
          }
          return runReduce(innerDag, init, arr, capEntries, registry, exec);
        })();
      }
      capEntries.push([ca.key.slice(4), val]);
    }
    return runReduce(innerDag, init, arr, capEntries, registry, exec);
  }
  if (node.label === "len" || node.label === "length") {
    const valArg = node.args.find((a) => a.key === "value") ?? node.args[0];
    if (!valArg) {
      const sv = (node.staticArgs.find((a) => a.key === "value") ??
        node.staticArgs[0])?.value;
      return Array.isArray(sv) || typeof sv === "string" ? sv.length : 0;
    }
    const val = evalNode(valArg.value, dag, cache, env, registry, exec);
    if (isPromise(val)) {
      return val.then((v) =>
        Array.isArray(v) || typeof v === "string" ? v.length : 0
      );
    }
    return Array.isArray(val) || typeof val === "string" ? val.length : 0;
  }

  const entry = registry.get(node.label);
  if (!entry) throw new Error(`Unknown op: '${node.label}'`);

  // Fast path: ops with no static fields or custom static resolution (almost all pure & host ops)
  if (entry.staticFields.size === 0 && !entry.resolveStaticParams) {
    const dynamicParams: Record<string, unknown> = {};
    for (let i = 0; i < node.staticArgs.length; i++) {
      const a = node.staticArgs[i];
      defineSafeProp(dynamicParams, a.key, a.value);
    }
    for (let i = 0; i < node.args.length; i++) {
      const a = node.args[i];
      const val = evalNode(a.value, dag, cache, env, registry, exec);
      if (isPromise(val)) {
        return (async () => {
          defineSafeProp(dynamicParams, a.key, await val);
          for (let j = i + 1; j < node.args.length; j++) {
            const aj = node.args[j];
            defineSafeProp(
              dynamicParams,
              aj.key,
              await evalNode(aj.value, dag, cache, env, registry, exec),
            );
          }
          return invokeRegistryOp(entry, EMPTY_STATIC_PARAMS, dynamicParams, exec);
        })();
      }
      defineSafeProp(dynamicParams, a.key, val);
    }
    return invokeRegistryOp(entry, EMPTY_STATIC_PARAMS, dynamicParams, exec);
  }

  // Full path for ops with staticFields / resolveStaticParams (e.g. httpRequest, getSecret)
  const staticParams: Record<string, unknown> = {};
  const dynamicKeys = new Set<string>();
  const dynamicParams: Record<string, unknown> = {};
  for (const a of node.staticArgs) {
    if (
      entry.staticFields.has(a.key) ||
      (entry.resolveStaticParams && (a.key === "url" || a.key === "subdomain"))
    ) {
      defineSafeProp(staticParams, a.key, a.value);
    }
    defineSafeProp(dynamicParams, a.key, a.value);
  }

  const finishStaticOp = (): MaybePromise<unknown> => {
    const resolvedStaticParams = entry.resolveStaticParams
      ? entry.resolveStaticParams(staticParams, dynamicKeys)
      : staticParams;
    for (const f of entry.staticFields) {
      const sv = resolvedStaticParams[f];
      if (sv === undefined || sv === "") {
        throw new Error(`Op '${node.label}' missing static field '${f}'`);
      }
    }
    return invokeRegistryOp(entry, resolvedStaticParams, dynamicParams, exec);
  };

  for (let i = 0; i < node.args.length; i++) {
    const a = node.args[i];
    if (entry.staticFields.has(a.key)) {
      throw new Error(
        `Static field '${a.key}' on op '${node.label}' must be a literal`,
      );
    }
    if (entry.resolveStaticParams && a.key === "subdomain") {
      dynamicKeys.add("subdomain");
    }
    const val = evalNode(a.value, dag, cache, env, registry, exec);
    if (isPromise(val)) {
      return (async () => {
        defineSafeProp(dynamicParams, a.key, await val);
        for (let j = i + 1; j < node.args.length; j++) {
          const aj = node.args[j];
          if (entry.staticFields.has(aj.key)) {
            throw new Error(
              `Static field '${aj.key}' on op '${node.label}' must be a literal`,
            );
          }
          if (entry.resolveStaticParams && aj.key === "subdomain") {
            dynamicKeys.add("subdomain");
          }
          defineSafeProp(
            dynamicParams,
            aj.key,
            await evalNode(aj.value, dag, cache, env, registry, exec),
          );
        }
        return finishStaticOp();
      })();
    }
    defineSafeProp(dynamicParams, a.key, val);
  }
  return finishStaticOp();
};

const evalCompose = (
  node: Extract<GraphNode, { kind: "compose" }>,
  dag: Dag,
  cache: NodeCache,
  env: Env,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown> => {
  const innerDag = node.dag ?? (() => {
    if (!exec.composeLookup) {
      throw new Error("Internal: compose registry not bound");
    }
    const found = exec.composeLookup(node.label);
    if (!found) throw new Error(`Unknown function: '${node.label}'`);
    return found;
  })();
  if (!isGenuineDag(innerDag)) {
    throw new Error(`compose target '${node.label}' is not a valid Dag`);
  }
  const args: Record<string, unknown> = {};
  for (let i = 0; i < node.args.length; i++) {
    const a = node.args[i];
    const val = evalNode(a.value, dag, cache, env, registry, exec);
    if (isPromise(val)) {
      return (async () => {
        defineSafeProp(args, a.key, await val);
        for (let j = i + 1; j < node.args.length; j++) {
          const aj = node.args[j];
          defineSafeProp(
            args,
            aj.key,
            await evalNode(aj.value, dag, cache, env, registry, exec),
          );
        }
        return executeDagInternal(innerDag, args, registry, {
          ...exec,
          depth: exec.depth + 1,
        });
      })();
    }
    defineSafeProp(args, a.key, val);
  }
  return executeDagInternal(innerDag, args, registry, {
    ...exec,
    depth: exec.depth + 1,
  });
};

const isNullish = (v: unknown): boolean => v === null || v === undefined;

const evalBinary = (op: string, left: unknown, right: unknown): unknown => {
  if (op === "+") {
    if (typeof left === "number" && typeof right === "number") {
      return left + right;
    }
    const isPrimStr = (v: unknown) =>
      typeof v === "string" || typeof v === "number" || typeof v === "boolean";
    if (
      (typeof left === "string" && isPrimStr(right)) ||
      (isPrimStr(left) && typeof right === "string")
    ) {
      const sl = String(left);
      const sr = String(right);
      if (sl.length + sr.length > MAX_STRING_LENGTH) {
        throw new Error(
          `String concatenation exceeds maximum string length (${MAX_STRING_LENGTH})`,
        );
      }
      return sl + sr;
    }
    throw new Error(`Cannot apply '+' to ${typeof left} and ${typeof right}`);
  }
  if (op === "==" || op === "!=") {
    const eq = (isNullish(left) && isNullish(right)) || left === right;
    return op === "==" ? eq : !eq;
  }
  if (typeof left === "string" && typeof right === "string") {
    if (op === "<") return left < right;
    if (op === ">") return left > right;
    if (op === "<=") return left <= right;
    if (op === ">=") return left >= right;
  }
  if (typeof left !== "number" || typeof right !== "number") {
    if (op === "&&") {
      return Boolean(left) && Boolean(right);
    }
    if (op === "||") {
      return Boolean(left) || Boolean(right);
    }
    if (op === "??") {
      return isNullish(left) ? right : left;
    }
    throw new Error(
      `Cannot apply '${op}' to ${typeof left} and ${typeof right}`,
    );
  }
  switch (op) {
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return left / right;
    case "%":
      return left % right;
    case "<":
      return left < right;
    case ">":
      return left > right;
    case "<=":
      return left <= right;
    case ">=":
      return left >= right;
    default:
      throw new Error(`Unknown binary op: '${op}'`);
  }
};

const runEffects = (
  effects: readonly EffectNode[],
  startIdx: number,
  dag: Dag,
  cache: NodeCache,
  env: Env,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<void> => {
  for (let i = startIdx; i < effects.length; i++) {
    const e = effects[i];
    tickStep(exec);
    switch (e.kind) {
      case "assign": {
        const v = evalNode(e.value, dag, cache, env, registry, exec);
        if (isPromise(v)) {
          return v.then((val) => {
            env.set(e.name, val);
            return runEffects(effects, i + 1, dag, cache, env, registry, exec);
          });
        }
        env.set(e.name, v);
        break;
      }
      case "void_op": {
        const fakeNode: GraphNode = {
          kind: "op",
          label: e.label,
          staticArgs: e.staticArgs,
          args: e.args,
        };
        const r = evalOp(fakeNode, dag, cache, env, registry, exec);
        if (isPromise(r)) {
          return r.then(() =>
            runEffects(effects, i + 1, dag, cache, env, registry, exec)
          );
        }
        break;
      }
      case "void_compose": {
        const fakeNode: GraphNode = {
          kind: "compose",
          label: e.label,
          dag: e.dag,
          args: e.args,
        };
        const r = evalCompose(fakeNode, dag, cache, env, registry, exec);
        if (isPromise(r)) {
          return r.then(() =>
            runEffects(effects, i + 1, dag, cache, env, registry, exec)
          );
        }
        break;
      }
      case "if_else": {
        const c = evalNode(e.cond, dag, cache, env, registry, exec);
        if (isPromise(c)) {
          return c.then((cv) => {
            const branchRes = cv
              ? runEffects(e.then, 0, dag, cache, env, registry, exec)
              : e.else
              ? runEffects(e.else, 0, dag, cache, env, registry, exec)
              : undefined;
            if (isPromise(branchRes)) {
              return branchRes.then(() =>
                runEffects(effects, i + 1, dag, cache, env, registry, exec)
              );
            }
            return runEffects(effects, i + 1, dag, cache, env, registry, exec);
          });
        }
        const branchRes = c
          ? runEffects(e.then, 0, dag, cache, env, registry, exec)
          : e.else
          ? runEffects(e.else, 0, dag, cache, env, registry, exec)
          : undefined;
        if (isPromise(branchRes)) {
          return branchRes.then(() =>
            runEffects(effects, i + 1, dag, cache, env, registry, exec)
          );
        }
        break;
      }
    }
  }
};

const executeDagInternal = (
  dag: Dag,
  args: Record<string, unknown>,
  registry: ReadonlyMap<string, OpEntry>,
  exec: ExecState,
): MaybePromise<unknown> => {
  if (!isGenuineDag(dag)) {
    throw new Error("Refusing to execute unbranded or forged Dag");
  }
  if (exec.depth > MAX_CALL_DEPTH) {
    throw new Error(
      `Maximum call recursion depth (${MAX_CALL_DEPTH}) exceeded`,
    );
  }
  tickStep(exec);
  const cache: NodeCache = new Array(dag.nodes.length).fill(UNSET);
  const env: Env = dag.effects.length > 0 ? new Map() : EMPTY_ENV;
  for (let i = 0; i < dag.params.length; i++) {
    const param = dag.params[i];
    const name = param.name;
    const hasNamed = Object.hasOwn(args, name);
    const hasPos = Object.hasOwn(args, `__arg${i}`);
    const isDestructuredSingleObj =
      dag.params.length === 1 &&
      name === "dparam0" &&
      !hasNamed &&
      !hasPos &&
      typeof args === "object" &&
      args !== null &&
      !Array.isArray(args) &&
      Object.keys(args).length > 0;
    const rawVal = hasNamed && args[name] !== undefined
      ? args[name]
      : hasPos && args[`__arg${i}`] !== undefined
      ? args[`__arg${i}`]
      : isDestructuredSingleObj
      ? args
      : undefined;
    const resolvedVal = rawVal !== undefined
      ? rawVal
      : param.defaultValue
      ? param.defaultValue.value
      : (hasNamed || hasPos)
      ? undefined
      : (() => {
        throw new Error(`Missing argument: '${name}'`);
      })();
    assertNotThenable(resolvedVal);
    cache[i] = resolvedVal;
  }
  if (dag.effects.length > 0) {
    const effRes = runEffects(
      dag.effects,
      0,
      dag,
      cache,
      env,
      registry,
      exec,
    );
    if (isPromise(effRes)) {
      return effRes.then(() =>
        evalNode(dag.output, dag, cache, env, registry, exec)
      );
    }
  }
  return evalNode(dag.output, dag, cache, env, registry, exec);
};

export const executeDag = (
  dag: Dag,
  args: Record<string, unknown>,
  registry: ReadonlyMap<string, OpEntry>,
  options?: ExecOptions,
): Promise<unknown> => {
  try {
    const res = executeDagInternal(dag, args, registry, {
      ctx: options?.ctx,
      composeLookup: options?.composeLookup,
      steps: options?.steps ?? { count: 0 },
      depth: options?.depth ?? 0,
      maxSteps: options?.maxSteps ?? MAX_EXECUTION_STEPS,
    });
    return isPromise(res) ? res : Promise.resolve(res);
  } catch (err) {
    return Promise.reject(err);
  }
};

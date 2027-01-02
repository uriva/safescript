// Top-level interpreter — lowers the entry fn into a Graph IR Dag, then runs
// it under the supplied ExecutionContext. User-fn dispatch (compose nodes)
// resolves through a per-call lookup threaded explicitly through executeDag
// (concurrency-safe across interleaved awaits).
//
// External imports MUST be pre-resolved by the host via resolveImports() using
// an explicit FetchSource; interpret() never performs implicit filesystem I/O.

import type { Program } from "./ast.ts";
import type { OpEntry } from "./registry.ts";
import type { ExecutionContext } from "../types.ts";
import { runWithContext } from "../context.ts";
import { builtinRegistry } from "./registry.ts";
import { buildDag, type Dag, type FnMap } from "./graph.ts";
import { executeDag } from "./graphExec.ts";
import { validateProgramSemantics } from "./parser.ts";

export type InterpretOptions = {
  readonly maxSteps?: number;
  readonly steps?: { count: number };
  readonly depth?: number;
};

type CompiledProgram = {
  readonly fnCount: number;
  readonly importCount: number;
  readonly fns: FnMap;
  readonly validatedFns: Set<string>;
  readonly validatedImportRegistries: WeakSet<ReadonlyMap<string, OpEntry>>;
  readonly buildCache: Map<string, Dag>;
  readonly noReps: Map<string, string>;
  readonly lookup: (name: string) => Dag | undefined;
};

const compiledProgramCache = new WeakMap<Program, CompiledProgram>();

const getCompiledProgram = (program: Program): CompiledProgram => {
  const existing = compiledProgramCache.get(program);
  if (
    existing &&
    existing.fnCount === program.functions.length &&
    existing.importCount === program.imports.length
  ) {
    return existing;
  }
  const fns: FnMap = new Map(program.functions.map((f) => [f.name, f]));
  const buildCache = new Map<string, Dag>();
  const noReps = new Map<string, string>();
  const lookup = (name: string): Dag | undefined => {
    const cached = buildCache.get(`${name}|`);
    if (cached) return cached;
    const fn = fns.get(name);
    if (!fn) return undefined;
    return buildDag(fn, fns, noReps, buildCache);
  };
  const compiled: CompiledProgram = {
    fnCount: program.functions.length,
    importCount: program.imports.length,
    fns,
    validatedFns: new Set(),
    validatedImportRegistries: new WeakSet(),
    buildCache,
    noReps,
    lookup,
  };
  compiledProgramCache.set(program, compiled);
  return compiled;
};

export const interpret = (
  program: Program,
  functionName: string,
  args: Record<string, unknown>,
  ctx: ExecutionContext,
  registry: ReadonlyMap<string, OpEntry> = builtinRegistry,
  sourcePathOrOptions: string | InterpretOptions = "",
  options?: InterpretOptions,
): Promise<unknown> => {
  const resolvedOptions = typeof sourcePathOrOptions === "object"
    ? sourcePathOrOptions
    : options;
  const compiled = getCompiledProgram(program);
  const entry = compiled.fns.get(functionName);
  if (!entry) throw new Error(`Function '${functionName}' not found`);
  if (!compiled.validatedFns.has(functionName)) {
    validateProgramSemantics(program, [entry]);
    compiled.validatedFns.add(functionName);
  }

  if (
    program.imports.length > 0 &&
    !compiled.validatedImportRegistries.has(registry)
  ) {
    for (const imp of program.imports) {
      for (const name of imp.names) {
        if (!compiled.fns.has(name) && !registry.has(name)) {
          throw new Error(
            `Unresolved import '${name}' from "${imp.source}" — resolve imports explicitly via resolveImports() before calling interpret()`,
          );
        }
      }
    }
    compiled.validatedImportRegistries.add(registry);
  }

  const entryDag = compiled.buildCache.get(`${functionName}|`) ??
    buildDag(entry, compiled.fns, compiled.noReps, compiled.buildCache);

  return runWithContext(ctx, () =>
    executeDag(entryDag, args, registry, {
      ctx,
      composeLookup: compiled.lookup,
      steps: resolvedOptions?.steps,
      depth: resolvedOptions?.depth,
      maxSteps: resolvedOptions?.maxSteps,
    }));
};

import type { LabelShape, Manifest, OpTag } from "./types.ts";
import { add, zero } from "./lang/complexity.ts";

const unionSets = <T>(...sets: ReadonlySet<T>[]): ReadonlySet<T> =>
  new Set(sets.flatMap((s) => [...s]));

const mergeFlowMaps = (
  a?: ReadonlyMap<string, ReadonlySet<string>>,
  b?: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> | undefined => {
  if (!a && !b) return undefined;
  const out = new Map<string, Set<string>>();
  for (const m of [a, b]) {
    if (!m) continue;
    for (const [k, vs] of m) {
      const existing = out.get(k);
      if (existing) {
        for (const v of vs) existing.add(v);
      } else {
        out.set(k, new Set(vs));
      }
    }
  }
  return out;
};

export const mergeManifests = (
  from: Manifest,
  into: Manifest,
): Manifest => {
  const dataFlow = mergeFlowMaps(from.dataFlow, into.dataFlow);
  const explicitDataFlow = mergeFlowMaps(
    from.explicitDataFlow,
    into.explicitDataFlow,
  );
  const returnSources = from.returnSources || into.returnSources
    ? unionSets<string>(
      from.returnSources ?? new Set<string>(),
      into.returnSources ?? new Set<string>(),
    )
    : undefined;
  const complexity = from.complexity || into.complexity
    ? add(from.complexity ?? zero, into.complexity ?? zero)
    : undefined;
  const complexityParams = from.complexityParams || into.complexityParams
    ? [
      ...new Set([
        ...(from.complexityParams ?? []),
        ...(into.complexityParams ?? []),
      ]),
    ]
    : undefined;
  return {
    tags: unionSets(from.tags, into.tags),
    hosts: unionSets(from.hosts, into.hosts),
    ...(from.emits || into.emits
      ? { emits: unionSets(from.emits ?? new Set(), into.emits ?? new Set()) }
      : {}),
    ...(into.emitsShape ?? from.emitsShape
      ? { emitsShape: into.emitsShape ?? from.emitsShape }
      : {}),
    ...(dataFlow ? { dataFlow } : {}),
    ...(explicitDataFlow ? { explicitDataFlow } : {}),
    ...(returnSources ? { returnSources } : {}),
    ...(complexity ? { complexity } : {}),
    ...(complexityParams ? { complexityParams } : {}),
    memoryBytes: from.memoryBytes + into.memoryBytes,
    runtimeMs: from.runtimeMs + into.runtimeMs,
    diskBytes: from.diskBytes + into.diskBytes,
  };
};

export const makeManifest = (
  tags: readonly OpTag[],
  resources: { memoryBytes: number; runtimeMs: number; diskBytes: number },
  hosts?: readonly string[],
  emits?: readonly string[],
  emitsShape?: LabelShape,
): Manifest => {
  return {
    tags: new Set(tags),
    hosts: new Set(hosts ?? []),
    emits: new Set(emits ?? []),
    ...(emitsShape ? { emitsShape } : {}),
    memoryBytes: resources.memoryBytes,
    runtimeMs: resources.runtimeMs,
    diskBytes: resources.diskBytes,
  };
};

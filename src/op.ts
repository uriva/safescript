import { z } from "zod/v4";
import type { DagOp, LabelShape, OpTag } from "./types.ts";
import { makeManifest } from "./manifest.ts";

export const op = <
  I extends z.ZodObject<z.ZodRawShape>,
  O extends z.ZodType,
>({
  input,
  output,
  tags,
  resources,
  run,
  hosts,
  emits,
  emitsShape,
}: {
  input: I;
  output: O;
  tags: readonly OpTag[];
  resources: { memoryBytes: number; runtimeMs: number; diskBytes: number };
  run: (input: z.infer<I>) => Promise<z.infer<O>>;
  hosts?: readonly string[];
  emits?: readonly string[];
  emitsShape?: LabelShape;
}): DagOp<I, O> => ({
  _tag: "dag-op",
  inputSchema: input,
  outputSchema: output,
  manifest: makeManifest(tags, resources, hosts, emits, emitsShape),
  run,
});

// Maps an unmodified syncOp's `run` function to its synchronous implementation.
// Keying by the exact `run` function reference ensures that if a host wraps
// `{ ...dagOp, run: guardedRun }`, graphExec never bypasses the custom wrapper.
// deno-lint-ignore no-explicit-any
export const syncRunMap = new WeakMap<
  (...args: any[]) => any,
  (input: any) => any
>();

export const syncOp = <
  I extends z.ZodObject<z.ZodRawShape>,
  O extends z.ZodType,
>({
  input,
  output,
  tags,
  resources,
  run,
  hosts,
  emits,
  emitsShape,
}: {
  input: I;
  output: O;
  tags: readonly OpTag[];
  resources: { memoryBytes: number; runtimeMs: number; diskBytes: number };
  run: (input: z.infer<I>) => z.infer<O>;
  hosts?: readonly string[];
  emits?: readonly string[];
  emitsShape?: LabelShape;
}): DagOp<I, O> => {
  const asyncRun = (inp: z.infer<I>): Promise<z.infer<O>> => {
    try {
      return Promise.resolve(run(inp));
    } catch (err) {
      return Promise.reject(err);
    }
  };
  syncRunMap.set(asyncRun, run);
  return {
    _tag: "dag-op",
    inputSchema: input,
    outputSchema: output,
    manifest: makeManifest(tags, resources, hosts, emits, emitsShape),
    run: asyncRun,
  };
};

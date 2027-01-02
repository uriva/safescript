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
}): DagOp<I, O> => ({
  _tag: "dag-op",
  inputSchema: input,
  outputSchema: output,
  manifest: makeManifest(tags, resources, hosts, emits, emitsShape),
  run: (inp) => {
    try {
      return Promise.resolve(run(inp));
    } catch (err) {
      return Promise.reject(err);
    }
  },
  runSync: run,
});

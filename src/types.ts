import { z } from "zod/v4";
import type { ComplexityExpr } from "./lang/complexity.ts";

export type OpTag =
  | "pure"
  | "crypto"
  | "network"
  | "time"
  | "random"
  | "loop"
  | "disk";

export type LabelShape =
  | { readonly kind: "record"; readonly prefix: string }
  | { readonly kind: "array"; readonly element: LabelShape }
  | {
    readonly kind: "object";
    readonly fields: Readonly<Record<string, LabelShape>>;
  };

export type Manifest = {
  readonly tags: ReadonlySet<OpTag>;
  readonly hosts: ReadonlySet<string>;
  // Labels this op's output carries regardless of its inputs, as opaque
  // `kind:id` strings (e.g. `viewer:alice`, `owner:bob`). The analyzer
  // unions these with input-derived labels at every call site; it never
  // interprets them. Optional so existing manifests keep working.
  readonly emits?: ReadonlySet<string>;
  // Optional structured label shape for field-sensitive taint projection
  // (e.g. `{ kind: "object", fields: { items: { kind: "array", element: { kind: "record", prefix: "db:customers" } } } }`).
  // Accessing `.company` on a `record` emits `<prefix>.company`, while passing
  // the unprojected record or indexing dynamically emits `<prefix>.*`.
  readonly emitsShape?: LabelShape;
  // Optional non-parameter sink data flows preserved across pinned imports
  // (maps `host:<h>` to labels such as `secret:*`, `db:*`, `owner:*`).
  readonly dataFlow?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly explicitDataFlow?: ReadonlyMap<string, ReadonlySet<string>>;
  // Optional non-parameter return taint labels preserved across pinned imports
  // (kept separate from `emits` so host/env/db-column labels don't pollute `effects`).
  readonly returnSources?: ReadonlySet<string>;
  // Optional symbolic complexity expression and parameter names preserved
  // across pinned imports so callers substitute actual argument sizes.
  readonly complexity?: ComplexityExpr;
  readonly complexityParams?: readonly string[];
  readonly memoryBytes: number;
  readonly runtimeMs: number;
  readonly diskBytes: number;
};

export type DagOp<
  I extends z.ZodObject<z.ZodRawShape>,
  O extends z.ZodType,
> = {
  readonly _tag: "dag-op";
  readonly inputSchema: I;
  readonly outputSchema: O;
  readonly manifest: Manifest;
  readonly run: (input: z.infer<I>) => Promise<z.infer<O>>;
  readonly runSync?: (input: z.infer<I>) => z.infer<O>;
};

export type ExecutionContext = {
  readonly fetch: typeof globalThis.fetch;
  readonly hostHeaders?: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
};

export type ResourceBounds = {
  readonly memoryBytes: number;
  readonly runtimeMs: number;
  readonly diskBytes: number;
};

export const emptyManifest: Manifest = {
  tags: new Set(),
  hosts: new Set(),
  emits: new Set(),
  memoryBytes: 0,
  runtimeMs: 0,
  diskBytes: 0,
};

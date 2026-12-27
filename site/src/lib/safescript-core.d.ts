export type ComplexityTerm = {
  readonly coeff: number;
  readonly vars: readonly string[];
};

export type ComplexityExpr = {
  readonly terms: readonly ComplexityTerm[];
};

export type Param = {
  readonly name: string;
  readonly type: unknown;
};

export type FnDef = {
  readonly name: string;
  readonly params: readonly Param[];
};

export type Program = {
  readonly functions: readonly FnDef[];
};

export type Signature = {
  readonly name: string;
  readonly params: readonly Param[];
  readonly returnType: unknown;
  readonly hosts: ReadonlySet<string>;
  readonly envReads: ReadonlySet<string>;
  readonly effects: ReadonlySet<string>;
  readonly explicitDataFlow: ReadonlyMap<string, ReadonlySet<string>>;
  readonly dataFlow: ReadonlyMap<string, ReadonlySet<string>>;
  readonly sources: ReadonlySet<string>;
  readonly memoryBytes: number;
  readonly runtimeMs: number;
  readonly diskBytes: number;
  readonly complexity: ComplexityExpr;
};

export type PolicyViolation =
  | {
      readonly kind: "hosts";
      readonly allowed: ReadonlySet<string>;
      readonly requested: ReadonlySet<string>;
    }
  | {
      readonly kind: "complexity";
      readonly allowed: number;
      readonly requested: number;
    };

export type ExecutionContext = {
  readonly fetch: typeof globalThis.fetch;
  readonly hostHeaders?: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
};

export type Token = {
  readonly kind: string;
  readonly value: string;
  readonly line: number;
  readonly col: number;
};

export const tokenize: (source: string) => Token[];
export const parse: (
  tokens: Token[],
  unaryFields?: ReadonlyMap<string, string>,
) => Program;
export const builtinUnaryFields: ReadonlyMap<string, string>;
export const computeSignature: (program: Program, fnName: string) => Signature;
export const checkSignatureAgainstPolicy: (
  sig: Signature,
  paramToSecret: ReadonlyMap<string, string>,
  hostsBySecret: ReadonlyMap<string, ReadonlySet<string>>,
  maxComplexityDegree?: number,
) => PolicyViolation[];
export const complexityMaxDegree: (sig: Signature) => number;
export const complexityToString: (expr: ComplexityExpr) => string;
export const interpret: (
  program: Program,
  functionName: string,
  args: Record<string, unknown>,
  ctx: ExecutionContext,
) => Promise<unknown>;

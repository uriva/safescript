export { op } from "./src/op.ts";
export { compose } from "./src/compose.ts";
export { execute } from "./src/execute.ts";
export { getContext, setContextRunner } from "./src/context.ts";
export type { ContextRunner } from "./src/context.ts";
export type {
  DagOp,
  ExecutionContext,
  LabelShape,
  Manifest,
  OpTag,
  ResourceBounds,
} from "./src/types.ts";
export { emptyManifest } from "./src/types.ts";

// Built-in ops
export {
  arrayAppend,
  arrayConcat,
  arrayIncludes,
  arrayJoin,
  base64urlDecode,
  base64urlEncode,
  buildMultipartBody,
  doc,
  indexBy,
  jsonParse,
  jsonStringify,
  merge,
  objectKeys,
  pick,
  sha256,
  stringConcat,
  stringEndsWith,
  stringSlice,
  stringStartsWith,
  stringStringify,
  stringTrim,
  stringUpper,
  toString,
  typeOf,
  urlEncode,
} from "./src/ops/pure.ts";
export {
  aesDecrypt,
  aesEncrypt,
  aesGenerateKey,
  ed25519PublicFromPrivate,
  ed25519Sign,
  generateEd25519KeyPair,
  generateHybridKemKeyPair,
  generateHybridSignKeyPair,
  generateX25519KeyPair,
  hybridKemDecapsulate,
  hybridKemEncapsulate,
  hybridKemPublicFromPrivate,
  hybridSign,
  hybridSignPublicFromPrivate,
  hybridVerify,
  tryAesDecrypt,
  x25519DeriveKey,
  x25519PublicFromPrivate,
} from "./src/ops/crypto.ts";
export { defaultHttpTimeoutMs, httpRequest } from "./src/ops/io.ts";
export { literal, randomBytes, timestamp } from "./src/ops/source.ts";

// Language
export { tokenize } from "./src/lang/lexer.ts";
export { parse } from "./src/lang/parser.ts";
export { interpret } from "./src/lang/interpreter.ts";
export type { InterpretOptions } from "./src/lang/interpreter.ts";
export { builtinRegistry, builtinUnaryFields } from "./src/lang/registry.ts";
export type { OpEntry } from "./src/lang/registry.ts";
export {
  checkSignatureAgainstPolicy,
  checkSignatureAgainstRelation,
  complexityMaxDegree,
  computeSignature,
  hostAllowed,
} from "./src/lang/signature.ts";
export type {
  ComplexityPolicyViolation,
  HostPolicyViolation,
  LabelFlowRelation,
  LabelPolicyViolation,
  PolicyViolation,
  Signature,
} from "./src/lang/signature.ts";
export {
  add,
  complexityEquals,
  complexityToString,
  constant,
  multiply,
  one,
  variable,
  zero,
} from "./src/lang/complexity.ts";
export type { ComplexityExpr, ComplexityTerm } from "./src/lang/complexity.ts";
export { hashProgram, normalize } from "./src/lang/normalize.ts";
export { resolveImports } from "./src/lang/resolve.ts";
export type { FetchSource } from "./src/lang/resolve.ts";
export type {
  DocAnnotation,
  FnDef,
  ImportDecl,
  OpCall,
  Program,
  Statement,
  TypeExpr,
} from "./src/lang/ast.ts";
export { toTypescript } from "./src/lang/toTypescript.ts";
export type { ToTypescriptOptions } from "./src/lang/toTypescript.ts";
export { toPython } from "./src/lang/toPython.ts";

/**
 * Safescript — a Turing-incomplete, statically verified language and in-process
 * runtime for AI agents with static host, secret, and column-level data-flow
 * proofs.
 *
 * Browser-portable entrypoint: runs in Deno, Node, Cloudflare Workers, and
 * browsers with zero Node builtin imports. For concurrent Node/Deno servers
 * that need `AsyncLocalStorage` context isolation, import `./node`.
 *
 * @module
 */
export { op } from "./src/op.ts";
export { compose } from "./src/compose.ts";
export { execute } from "./src/execute.ts";
export {
  createGuardOps,
  createHttpHandler,
  createRuntime,
  hostOp,
  secretOp,
} from "./src/runtime.ts";
export type {
  BodyFieldSchema,
  GuardOps,
  HttpAuthOutcome,
  HttpHandler,
  HttpRoute,
  PolicyCheckResult,
  RuntimePolicy,
  SafeScriptRuntime,
} from "./src/runtime.ts";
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
  arrayReverse,
  arraySortBy,
  base64Decode,
  base64DecodedSize,
  base64Encode,
  base64urlDecode,
  base64urlEncode,
  buildMultipartBody,
  dateIso,
  doc,
  indexBy,
  jsonParse,
  jsonStringify,
  len,
  mathAbs,
  mathCeil,
  mathFloor,
  mathMax,
  mathMin,
  mathPow,
  mathRound,
  merge,
  objectEntries,
  objectFromEntries,
  objectKeys,
  objectValues,
  parseNumber,
  parseUrl,
  pick,
  range,
  sha256,
  stringConcat,
  stringEndsWith,
  stringRegex,
  stringRegexReplace,
  stringSlice,
  stringStartsWith,
  stringStringify,
  stringTrim,
  stringUpper,
  toString,
  tryJsonParse,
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
  hmacSha256,
  hybridKemDecapsulate,
  hybridKemEncapsulate,
  hybridKemPublicFromPrivate,
  hybridSign,
  hybridSignPublicFromPrivate,
  hybridVerify,
  timingSafeEqual,
  tryAesDecrypt,
  x25519DeriveKey,
  x25519PublicFromPrivate,
} from "./src/ops/crypto.ts";
export { defaultHttpTimeoutMs, httpRequest } from "./src/ops/io.ts";
export { literal, randomBytes, timestamp } from "./src/ops/source.ts";

// Language
export { tokenize } from "./src/lang/lexer.ts";
export { parse } from "./src/lang/parser.ts";
export { bundleProgram } from "./src/lang/bundle.ts";
export type { LoadSource } from "./src/lang/bundle.ts";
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
export {
  hashFunctionClosure,
  hashProgram,
  normalize,
  normalizeFunctionClosure,
} from "./src/lang/normalize.ts";
export { resolveImports } from "./src/lang/resolve.ts";
export type { FetchSource } from "./src/lang/resolve.ts";
export type {
  ConstBinding,
  DocAnnotation,
  FnDef,
  ImportDecl,
  OpCall,
  Program,
  Statement,
  TypeExpr,
  Value,
} from "./src/lang/ast.ts";
export { toTypescript } from "./src/lang/toTypescript.ts";
export type { ToTypescriptOptions } from "./src/lang/toTypescript.ts";
export { toPython } from "./src/lang/toPython.ts";

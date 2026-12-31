import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(dir, "..");
const repoRoot = path.resolve(siteDir, "..");
const outfile = path.join(siteDir, "src", "lib", "safescript-core.mjs");

await build({
  stdin: {
    contents: [
      "export {",
      "  tokenize,",
      "  parse,",
      "  builtinRegistry,",
      "  builtinUnaryFields,",
      "  computeSignature,",
      "  checkSignatureAgainstPolicy,",
      "  hostAllowed,",
      "  hostOp,",
      "  complexityMaxDegree,",
      "  complexityToString,",
      "  interpret,",
      "} from './mod.ts';",
    ].join("\n"),
    resolveDir: repoRoot,
    loader: "ts",
    sourcefile: "safescript-core-entry.ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  treeShaking: true,
  nodePaths: [path.join(siteDir, "node_modules")],
  outfile,
  logLevel: "info",
});

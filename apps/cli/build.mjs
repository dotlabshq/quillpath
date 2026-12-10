/* global URL */
// One file for npm: dist/quillpath.js, with the npm packages left as imports (installed with it).
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/quillpath.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: Object.keys(pkg.dependencies ?? {}),
  banner: { js: "" },
  logLevel: "info",
});

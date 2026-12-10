// Bundles the api for the image: dist/main.js holds this repository's code (api, core, db);
// every npm package stays an import and comes from node_modules in the image (the libsql
// client loads a native module, and the Flect SDK imports its client by name at run time).
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: "linked",
  logLevel: "info",
  plugins: [
    {
      name: "npm-packages-external",
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => {
          if (args.kind === "entry-point" || args.path.startsWith("@quillpath/")) return undefined;
          return { path: args.path, external: true };
        });
      },
    },
  ],
});

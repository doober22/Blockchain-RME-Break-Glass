import { build } from "esbuild";
import { fileURLToPath } from "node:url";

await build({
  entryPoints: [fileURLToPath(new URL("./browser-entry.ts", import.meta.url))],
  outfile: fileURLToPath(new URL("./dist/browser.js", import.meta.url)),
  bundle: true, platform: "browser", format: "iife", target: "es2022",
  minify: true, sourcemap: false, legalComments: "none",
});
console.log("Built local frontend wallet bundle.");

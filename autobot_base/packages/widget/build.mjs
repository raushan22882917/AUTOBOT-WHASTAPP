import { build } from "esbuild";
import { copyFileSync, mkdirSync, statSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

mkdirSync("dist", { recursive: true });
for (const [entry, out] of [["src/loader.ts", "dist/widget.js"], ["src/embed.ts", "dist/embed.js"]]) {
  await build({ entryPoints: [entry], outfile: out, bundle: true, minify: true, format: "iife", target: "es2020", legalComments: "none" });
}
copyFileSync("src/embed.css", "dist/embed.css");
for (const f of ["widget.js", "embed.js", "embed.css"]) {
  const b = readFileSync(`dist/${f}`);
  console.log(`${f}: ${statSync(`dist/${f}`).size} B, ${gzipSync(b).length} B gz`);
}

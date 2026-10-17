import { defineConfig } from "tsup";
export default defineConfig({ entry: ["src/index.ts"], format: ["esm"], target: "node22", outDir: "dist", noExternal: [/^@agentbase\//],
  // Some bundled CommonJS dependencies call require() on Node built-ins; provide it in the ESM output.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });

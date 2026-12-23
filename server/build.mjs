import { build } from 'esbuild';

// Bundles the server, @taproot/shared included, into one ESM file for
// production; dev and tests run the TypeScript source through tsx/vitest.
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  // native addon: loads its .node binary from its own package directory
  external: ['better-sqlite3'],
  // bundled CommonJS dependencies still call require() for Node builtins
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});

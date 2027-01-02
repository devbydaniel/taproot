import { build } from 'esbuild';
import { chmodSync, readFileSync } from 'node:fs';

// Bundles the CLI with all its dependencies into one file that runs with plain
// node. Its version is the repo's: CLI and server are released together.
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
const outfile = 'dist/tap.mjs';
await build({
  entryPoints: ['src/index.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  define: { 'process.env.TAP_VERSION': JSON.stringify(version) },
  banner: { js: '#!/usr/bin/env node' },
});
chmodSync(outfile, 0o755);

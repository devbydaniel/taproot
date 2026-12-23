import { fileURLToPath } from 'node:url';

// The server package root. Resolved from this file, which sits one level below
// it both as source (src/paths.ts) and inside the bundle (dist/index.mjs), so
// every path on disk is derived from here — never from a nested module's own
// import.meta.url, which the bundle would move.
export const serverRoot = fileURLToPath(new URL('..', import.meta.url));

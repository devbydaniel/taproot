import { homedir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { createApi } from './api.js';
import { run } from './cli.js';
import { UserError } from './errors.js';
import { pickWithFzf } from './fzf.js';

const { env } = process;

// `tap refs Paul | head` closes the pipe before everything is written
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
  process.exit(0);
});

process.exitCode = await run(process.argv.slice(2), {
  api() {
    const url = env.TAPROOT_URL;
    if (!url || !URL.canParse(url)) {
      throw new UserError(
        'Set TAPROOT_URL to the address of your Taproot, e.g. https://notes.example.com',
      );
    }
    return createApi({ url, token: env.TAPROOT_API_TOKEN });
  },
  pick: pickWithFzf,
  stateDir: join(
    env.XDG_STATE_HOME || join(homedir(), '.local', 'state'),
    'taproot',
  ),
  readStdin: () => text(process.stdin),
  print: (line) => void process.stdout.write(`${line}\n`),
  warn: (line) => void process.stderr.write(`${line}\n`),
  // filled in by build.mjs
  version: process.env.TAP_VERSION ?? 'development',
});

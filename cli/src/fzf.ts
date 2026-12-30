import { spawn } from 'node:child_process';
import { UserError } from './errors.js';

export interface PickOptions {
  /** lines above the list: what it shows and the keys */
  header: string;
  /** one `key<TAB>label` line per row */
  rows: string;
  /** keys that close the list besides Enter */
  keys: string[];
  query?: string;
  /** start on this row (0-based) */
  position?: number;
  /** arguments of the tap command that prints the right side for a row's key */
  preview?: string[];
  /** arguments of the tap command that prints the rows for what is typed */
  reload?: string[];
}

export interface Picked {
  /** '' for Enter */
  pressed: string;
  query: string;
  /** null when the list had nothing to select */
  key: string | null;
}

/** Shows a list; null when the user leaves with Ctrl-C. */
export type Pick = (options: PickOptions) => Promise<Picked | null>;

/** After typing stops for this long, fzf asks for the search results. */
const TYPING_PAUSE_S = 0.15;

const shellQuote = (text: string): string =>
  `'${text.replaceAll("'", "'\\''")}'`;

/** This program with other arguments, as a shell command for fzf to run. */
const ownCommand = (args: string[]): string =>
  [process.execPath, ...process.execArgv, process.argv[1]!, ...args]
    .map(shellQuote)
    .join(' ');

function fzfArgs(options: PickOptions): string[] {
  const { header, keys, query, position, preview, reload } = options;
  const args = [
    '--ansi',
    '--exact',
    '--no-sort',
    '--no-multi',
    '--height=100%',
    '--layout=reverse',
    '--delimiter=\t',
    '--with-nth=2..',
    '--print-query',
    `--header=${header}`,
    `--expect=${keys.join(',')}`,
  ];
  if (query) args.push(`--query=${query}`);
  if (position) args.push(`--bind=load:pos(${position + 1})`);
  if (preview) {
    args.push(
      `--preview=${ownCommand(preview)} {1}`,
      '--preview-window=right,50%,wrap',
    );
  }
  if (reload) {
    args.push(
      '--disabled',
      // fzf stops the previous command when more is typed
      `--bind=change:reload(sleep ${TYPING_PAUSE_S}; ${ownCommand(reload)} {q})`,
    );
  }
  return args;
}

export const pickWithFzf: Pick = (options) =>
  new Promise((resolve, reject) => {
    const fzf = spawn('fzf', fzfArgs(options), {
      stdio: ['pipe', 'pipe', 'inherit'],
      // our commands' output goes through a pipe, but ends up on the screen
      env: { ...process.env, SHELL: '/bin/sh', FORCE_COLOR: '1' },
    });
    let output = '';
    fzf.stdout.setEncoding('utf8');
    fzf.stdout.on('data', (chunk: string) => (output += chunk));
    fzf.on('error', () =>
      reject(new UserError('-i needs fzf, e.g. from `brew install fzf`.')),
    );
    fzf.on('close', (code) => {
      // 0: selected, 1: nothing to select, 130: left with Ctrl-C
      if (code === 130) return resolve(null);
      if (code !== 0 && code !== 1) {
        return reject(new UserError(`fzf failed (exit code ${code}).`));
      }
      const [query = '', pressed = '', row = ''] = output.split('\n');
      resolve({ query, pressed, key: row.split('\t')[0] || null });
    });
    // fzf may be gone before it has read everything
    fzf.stdin.on('error', () => undefined);
    fzf.stdin.end(options.rows);
  });

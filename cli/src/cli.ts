import { isDailyTitle, TASK_STATES, todayTitle } from '@taproot/shared';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { addNote } from './add.js';
import type { Api, TaskFilter } from './api.js';
import { browse } from './browse.js';
import { UserError } from './errors.js';
import type { Pick } from './fzf.js';
import { createLastNotes } from './lastNotes.js';
import { createOutbox } from './outbox.js';
import { formatSections } from './render.js';
import { buildRows, formatPreview, formatRows } from './rows.js';
import { resolveFilter, resolveTitles } from './titles.js';
import { loadView, SEARCH_LIMIT, type View } from './views.js';

const HELP = `tap: Taproot in the terminal

  tap add <text>        add a note to today's page
    -u, --under         nest it under the last note; -uu one level deeper
    -p, --page <page>   add it to another page
    -                   as the last word: read an indented list from stdin
  tap today             today's page and what links to it
  tap refs <page>       blocks that link to a page
      --since <date>    leave out journal days before this one (YYYY-MM-DD)
  tap tasks             open tasks
      --state <state>   ${TASK_STATES.join(', ')}, open, closed or all
  tap search <words>    blocks that contain all words

For today, refs, tasks and search:
  -i, --interactive     split screen: a list to narrow, with a preview

For refs, tasks and search:
  -w, --with <page>     only blocks that also link to this page; repeat it to
                        allow several pages

  -h, --help            this text
  -v, --version         the version

Settings, as environment variables:
  TAPROOT_URL           where your Taproot runs, e.g. https://notes.example.com
  TAPROOT_API_TOKEN     the same value as on the server`;

const FILTER_OPTIONS = {
  with: { type: 'string', short: 'w', multiple: true },
} as const;
const LIST_OPTIONS = {
  ...FILTER_OPTIONS,
  interactive: { type: 'boolean', short: 'i' },
} as const;

export interface CliContext {
  /** created on first use, so that help works without any settings */
  api: () => Api;
  pick: Pick;
  stateDir: string;
  readStdin: () => Promise<string>;
  print: (text: string) => void;
  /** for what isn't the result: problems and notices */
  warn: (text: string) => void;
  version: string;
  now?: Date;
}

/** Run one command and return the exit code. */
export async function run(argv: string[], ctx: CliContext): Promise<number> {
  const [name = 'help', ...args] = argv;
  try {
    const command = COMMANDS[name];
    if (!command)
      throw new UserError(`Unknown command “${name}”. See tap --help`);
    return (await command(args, ctx)) ?? 0;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    ctx.warn(error.message);
    return 1;
  }
}

type Command = (
  args: string[],
  ctx: CliContext,
) => void | Promise<number | void>;

const help: Command = (_args, ctx) => {
  ctx.print(HELP);
};
const version: Command = (_args, ctx) => {
  ctx.print(ctx.version);
};

const COMMANDS: Partial<Record<string, Command>> = {
  help,
  '--help': help,
  '-h': help,
  '--version': version,
  '-v': version,
  add,
  today,
  refs,
  tasks,
  search,
  __preview: preview,
  __search: searchRows,
};

/** parseArgs, with its complaints as UserErrors. */
function parse<T extends ParseArgsOptionsConfig>(args: string[], options: T) {
  try {
    return parseArgs({ args, options, allowPositionals: true });
  } catch (error) {
    throw new UserError(`${(error as Error).message}\nSee tap --help`);
  }
}

async function add(args: string[], ctx: CliContext): Promise<number> {
  const { values, positionals } = parse(args, {
    under: { type: 'boolean', short: 'u', multiple: true },
    page: { type: 'string', short: 'p' },
  });
  // stdin only when asked for: in a script, it can be open without an end
  const readsList = positionals.at(-1) === '-';
  const words = readsList ? positionals.slice(0, -1) : positionals;
  const result = await addNote(
    {
      api: ctx.api(),
      outbox: createOutbox(ctx.stateDir),
      lastNotes: createLastNotes(ctx.stateDir),
      today: todayTitle(ctx.now),
    },
    {
      text: words.join(' '),
      outline: readsList ? await ctx.readStdin() : '',
      page: values.page,
      under: values.under?.length ?? 0,
    },
  );
  ctx.print(result.message);
  result.notices.forEach(ctx.warn);
  if (!result.problem) return 0;
  ctx.warn(result.problem.message);
  return 1;
}

async function today(args: string[], ctx: CliContext): Promise<void> {
  const { values, positionals } = parse(args, {
    interactive: LIST_OPTIONS.interactive,
  });
  noMoreWords(positionals);
  await show(ctx, {
    view: () => ({ type: 'page', title: todayTitle(ctx.now) }),
    empty: 'Nothing on today’s page yet.',
    interactive: values.interactive,
  });
}

async function refs(args: string[], ctx: CliContext): Promise<void> {
  const { values, positionals } = parse(args, {
    ...LIST_OPTIONS,
    since: { type: 'string' },
  });
  const { since } = values;
  if (positionals.length === 0)
    throw new UserError('Which page? tap refs <page>');
  if (since !== undefined && !isDailyTitle(since)) {
    throw new UserError('--since takes a date like 2026-12-31.');
  }
  const typed = positionals.join(' ');
  await show(ctx, {
    view: async (api) => {
      const [title] = await resolveTitles(api, [typed]);
      return { type: 'refs', title: title!, since };
    },
    nested: true,
    empty: 'No references.',
    ...values,
  });
}

async function tasks(args: string[], ctx: CliContext): Promise<void> {
  const { values, positionals } = parse(args, {
    ...LIST_OPTIONS,
    state: { type: 'string' },
  });
  noMoreWords(positionals);
  const state = taskFilter(values.state ?? 'open');
  await show(ctx, {
    view: () => ({ type: 'tasks', state }),
    empty: 'No tasks.',
    ...values,
  });
}

function taskFilter(typed: string): TaskFilter {
  const lower = typed.toLowerCase();
  if (lower === 'open' || lower === 'closed' || lower === 'all') return lower;
  const state = TASK_STATES.find((known) => known.toLowerCase() === lower);
  if (state) return state;
  throw new UserError(
    `Unknown state “${typed}”. There are ${TASK_STATES.join(', ')}, open, closed and all.`,
  );
}

async function search(args: string[], ctx: CliContext): Promise<void> {
  const { values, positionals } = parse(args, LIST_OPTIONS);
  const query = positionals.join(' ');
  if (!query && !values.interactive) {
    throw new UserError('Search for what? tap search <words>');
  }
  await show(ctx, {
    view: () => ({ type: 'search' }),
    query,
    empty: 'Nothing found.',
    ...values,
  });
}

function noMoreWords(positionals: string[]): void {
  if (positionals.length > 0) {
    throw new UserError(`Unexpected “${positionals[0]}”. See tap --help`);
  }
}

interface ShowOptions {
  view: (api: Api) => View | Promise<View>;
  query?: string;
  with?: string[];
  interactive?: boolean;
  nested?: boolean;
  /** what to say when there is nothing to show */
  empty: string;
}

/** Print a view, or open it as a split screen. */
async function show(ctx: CliContext, options: ShowOptions): Promise<void> {
  const api = ctx.api();
  await sendWaitingNotes(ctx, api);
  const view = await options.view(api);
  const filter = await resolveFilter(api, options.with ?? []);
  const { query } = options;
  if (options.interactive) {
    await browse(api, ctx.pick, { view, filter, query });
    return;
  }
  const sections = await loadView(api, view, { query, filter });
  if (sections.length === 0) {
    ctx.warn(options.empty);
    return;
  }
  const nested = options.nested ?? view.type === 'page';
  ctx.print(await formatSections(api, sections, nested));
  const count = sections.reduce((sum, { items }) => sum + items.length, 0);
  if (view.type === 'search' && count >= SEARCH_LIMIT) {
    ctx.warn('There may be more. Add words to narrow the search.');
  }
}

/** Before reading, so that notes written offline are part of the answer. */
async function sendWaitingNotes(ctx: CliContext, api: Api): Promise<void> {
  const outbox = createOutbox(ctx.stateDir);
  const { notices, problem } = await outbox.flush(api);
  notices.forEach(ctx.warn);
  if (!problem) return;
  const count = await outbox.count();
  ctx.warn(
    `${count} ${count === 1 ? 'note is' : 'notes are'} waiting on this computer to be sent.`,
  );
  throw problem;
}

// ---------------------------------------------------------------------------
// Called by fzf, not by people: the right side of the split screen, and the
// rows of a search while typing.
// ---------------------------------------------------------------------------

async function preview(args: string[], ctx: CliContext): Promise<void> {
  const [key] = args;
  if (!key) return;
  try {
    ctx.print(await formatPreview(ctx.api(), key));
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    // printed as the preview, so that it is seen
    ctx.print(error.message);
  }
}

async function searchRows(args: string[], ctx: CliContext): Promise<void> {
  const { values, positionals } = parse(args, FILTER_OPTIONS);
  const api = ctx.api();
  const sections = await loadView(
    api,
    { type: 'search' },
    { query: positionals.join(' '), filter: values.with },
  );
  ctx.print(formatRows(await buildRows(api, sections)));
}

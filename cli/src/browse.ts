import {
  collectAssignedReferenceTitles,
  isOpenTaskState,
  parseTask,
} from '@taproot/shared';
import type { Api } from './api.js';
import type { Pick, Picked, PickOptions } from './fzf.js';
import { buildRows, formatRows, type Row } from './rows.js';
import { loadView, type Item, type View } from './views.js';

const KEYS = 'enter follow · esc back · ^x done · ^f filter';
const ALL = 'all';

interface Screen {
  view: View;
  filter: string[];
  query: string;
  /** the row to return to */
  key: string | null;
}

const screenFor = (view: View, filter: string[] = [], query = ''): Screen => ({
  view,
  filter,
  query,
  key: null,
});

const viewName = (view: View): string => {
  switch (view.type) {
    case 'page':
      return view.title;
    case 'refs':
      return `References to ${view.title}`;
    case 'tasks':
      return `Tasks (${view.state})`;
    case 'search':
      return 'Search';
    case 'block':
      return `Links and references of “${view.text}”`;
  }
};

/**
 * The split screen: a list to narrow, the selected block next to it. Enter
 * follows a block to a new list, Esc goes back to the previous one.
 */
export async function browse(
  api: Api,
  pick: Pick,
  start: { view: View; filter: string[]; query?: string },
): Promise<void> {
  const screens = [screenFor(start.view, start.filter, start.query)];
  let message = '';
  while (screens.length > 0) {
    const screen = screens.at(-1)!;
    const rows = await loadRows(api, screen);
    const picked = await pick(screenOptions(screen, rows, message));
    if (!picked) return;
    message = '';
    screen.query = picked.query;
    screen.key = picked.key;
    if (picked.pressed === 'esc') {
      screens.pop();
      continue;
    }
    const outcome = await act(api, pick, screen, rows, picked);
    if (typeof outcome === 'string') message = outcome;
    else if (outcome) screens.push(screenFor(outcome));
  }
}

/** Do what the key stands for; returns where to go or what to say, if any. */
async function act(
  api: Api,
  pick: Pick,
  screen: Screen,
  rows: Row[],
  { pressed, key }: Picked,
): Promise<View | string | undefined> {
  // in a search, fzf has loaded other rows by now
  const current =
    screen.view.type === 'search' ? await loadRows(api, screen) : rows;
  if (pressed === 'ctrl-f') {
    await chooseFilter(api, pick, screen, current);
    return undefined;
  }
  const item = current.find((row) => row.key === key)?.item;
  if (!item) return undefined;
  return pressed === 'ctrl-x' ? toggleTask(api, item) : follow(api, item);
}

function screenOptions(
  screen: Screen,
  rows: Row[],
  message: string,
): PickOptions {
  const { view, filter, query, key } = screen;
  return {
    header: header(screen, message),
    rows: formatRows(rows),
    keys: ['esc', 'ctrl-x', 'ctrl-f'],
    query,
    position: Math.max(
      rows.findIndex((row) => row.key === key),
      0,
    ),
    preview: ['__preview'],
    ...(view.type === 'search' && {
      reload: ['__search', ...filter.map((title) => `--with=${title}`), '--'],
    }),
  };
}

const loadRows = async (api: Api, { view, query, filter }: Screen) =>
  buildRows(api, await loadView(api, view, { query, filter }));

function header({ view, filter }: Screen, message: string): string {
  const name =
    viewName(view) + (filter.length > 0 ? ` · with ${filter.join(', ')}` : '');
  return [name, message, KEYS].filter(Boolean).join('\n');
}

/** What Enter leads to, or a message when the block leads nowhere. */
async function follow(api: Api, item: Item): Promise<View | string> {
  if (item.type === 'page') return { type: 'page', title: item.title };
  const { id, text } = item.node;
  const view: View = { type: 'block', id, text };
  const items = (await loadView(api, view)).flatMap((section) => section.items);
  const [only] = items;
  if (!only) return 'This block has no links or references.';
  // a list with one page on it would only be a detour
  if (items.length === 1 && only.type === 'page') {
    return { type: 'page', title: only.title };
  }
  return view;
}

async function toggleTask(api: Api, item: Item): Promise<string> {
  const task = item.type === 'block' ? parseTask(item.node.text) : null;
  if (item.type === 'page' || !task) return 'This is not a task.';
  const state = isOpenTaskState(task.state) ? 'DONE' : 'TODO';
  await api.setTaskState(item.node.id, state);
  return `${state}: ${task.rest}`;
}

/** Pick one of the pages the listed blocks link to, like the app's filter. */
async function chooseFilter(
  api: Api,
  pick: Pick,
  screen: Screen,
  rows: Row[],
): Promise<void> {
  // while a filter is on, the list lacks what the other choices would show
  const all =
    screen.filter.length > 0
      ? await loadRows(api, { ...screen, filter: [] })
      : rows;
  const titles = collectAssignedReferenceTitles(
    all.flatMap(({ item }) => (item.type === 'block' ? [item.node.text] : [])),
    'title' in screen.view ? screen.view.title : '',
  );
  const picked = await pick({
    header: 'Show only blocks that link to',
    rows: [`${ALL}\tEverything`, ...titles.map((t) => `page:${t}\t${t}`)].join(
      '\n',
    ),
    keys: ['esc'],
  });
  if (!picked?.key || picked.pressed === 'esc') return;
  screen.filter = picked.key === ALL ? [] : [picked.key.replace(/^page:/, '')];
}

import {
  extractBlockReferences,
  extractPageReferences,
  matchesAssignedReferenceFilter,
  OPEN_TASK_STATES,
  parseTask,
  type TaskState,
} from '@taproot/shared';
import type { Api, BlockNode, RefGroup, TaskFilter } from './api.js';
import { RejectedError, UserError } from './errors.js';

/** What a list shows. Lists are loaded again from this, e.g. after an edit. */
export type View =
  | { type: 'page'; title: string }
  | { type: 'refs'; title: string; since?: string }
  | { type: 'tasks'; state: TaskFilter }
  | { type: 'search' }
  /** what a block links to and what references it */
  | { type: 'block'; id: string; text: string };

export type Item =
  | { type: 'page'; title: string }
  | { type: 'block'; node: BlockNode; pageTitle: string };

export interface Section {
  heading: string;
  items: Item[];
  /** the page's own outline rather than single blocks from elsewhere */
  outline?: boolean;
}

export interface ViewOptions {
  /** search terms, for the search view */
  query?: string;
  /** only blocks linking one of these pages; empty shows all */
  filter?: string[];
}

export const SEARCH_LIMIT = 100;

const blockItems = (nodes: BlockNode[], pageTitle: string): Item[] =>
  nodes.map((node) => ({ type: 'block', node, pageTitle }));

const pageItems = (titles: string[]): Item[] =>
  titles.map((title) => ({ type: 'page', title }));

const refSections = (groups: RefGroup[]): Section[] =>
  groups.map(({ pageTitle, blocks }) => ({
    heading: pageTitle,
    items: blockItems(blocks, pageTitle),
  }));

/** Load a view, leaving out what doesn't match the filter. */
export async function loadView(
  api: Api,
  view: View,
  { query = '', filter = [] }: ViewOptions = {},
): Promise<Section[]> {
  const sections = await loadSections(api, view, query, filter);
  const selected = new Set(filter);
  const title = 'title' in view ? view.title : '';
  const matches = (node: BlockNode): boolean =>
    matchesAssignedReferenceFilter(node.text, title, selected);
  const filterItem = (item: Item, outline?: boolean): Item[] => {
    if (selected.size === 0) return [item];
    if (item.type === 'page') return [];
    if (!outline) return matches(item.node) ? [item] : [];
    return pruneOutline(item.node, matches).map((node) => ({ ...item, node }));
  };
  return sections
    .map((section) => ({
      ...section,
      items: section.items.flatMap((item) => filterItem(item, section.outline)),
    }))
    .filter((section) => section.items.length > 0);
}

/** Matching blocks with all that is below them, and the blocks leading there. */
function pruneOutline(
  node: BlockNode,
  matches: (node: BlockNode) => boolean,
): BlockNode[] {
  if (matches(node)) return [node];
  const children = (node.children ?? []).flatMap((child) =>
    pruneOutline(child, matches),
  );
  return children.length > 0 ? [{ ...node, children }] : [];
}

function loadSections(
  api: Api,
  view: View,
  query: string,
  filter: string[],
): Promise<Section[]> {
  switch (view.type) {
    case 'page':
      return loadPage(api, view.title);
    case 'refs':
      return api
        .pageRefs(view.title, view.since)
        .then(({ groups }) => refSections(groups));
    case 'tasks':
      return loadTasks(api, view.state, filter);
    case 'search':
      return loadSearch(api, query, filter);
    case 'block':
      return loadBlock(api, view.id);
  }
}

async function loadPage(api: Api, title: string): Promise<Section[]> {
  const page = await api.page(title);
  if (!page) return [];
  return [
    { heading: title, items: blockItems(page.blocks, title), outline: true },
    ...refSections(page.linkedRefs),
  ];
}

const isOpenFilter = (state: TaskFilter): boolean =>
  state === 'open' || (OPEN_TASK_STATES as readonly string[]).includes(state);

const hasState = (node: BlockNode, state: TaskState): boolean =>
  parseTask(node.text)?.state === state;

async function loadTasks(
  api: Api,
  state: TaskFilter,
  filter: string[],
): Promise<Section[]> {
  if (isOpenFilter(state)) {
    const { groups } = await api.tasks();
    return groups.map(({ pageTitle, tasks }) => ({
      heading: pageTitle,
      items: blockItems(
        state === 'open'
          ? tasks
          : tasks.filter((task) => hasState(task, state as TaskState)),
        pageTitle,
      ),
    }));
  }
  // the server lists closed tasks per page only
  if (filter.length === 0) {
    throw new UserError(`--state ${state} needs a page: --with <page>`);
  }
  const lists = await Promise.all(
    filter.map((title) => api.pageTasks(title, state)),
  );
  const tasksByPage = new Map<string, Map<string, BlockNode>>();
  for (const { pageTitle, tasks } of lists.flatMap((list) => list.groups)) {
    const known = tasksByPage.get(pageTitle) ?? new Map<string, BlockNode>();
    for (const task of tasks) known.set(task.id, task);
    tasksByPage.set(pageTitle, known);
  }
  return [...tasksByPage].map(([heading, tasks]) => ({
    heading,
    items: blockItems([...tasks.values()], heading),
  }));
}

async function loadSearch(
  api: Api,
  query: string,
  filter: string[],
): Promise<Section[]> {
  if (query.trim() === '') return [];
  // The server cuts the results off, so let it search for the filter's titles
  // too: filtering only what came back would miss older matches.
  const queries =
    filter.length > 0 ? filter.map((title) => `${query} ${title}`) : [query];
  const answers = await Promise.all(
    queries.map((q) => api.search(q, SEARCH_LIMIT)),
  );
  const seen = new Set<string>();
  const sections: Section[] = [
    {
      heading: 'Pages',
      items: filter.length > 0 ? [] : pageItems(answers[0]!.pageMatches),
    },
  ];
  for (const result of answers.flatMap((answer) => answer.results)) {
    if (seen.has(result.blockId)) continue;
    seen.add(result.blockId);
    const node: BlockNode = { id: result.blockId, text: result.text };
    const items = blockItems([node], result.pageTitle);
    // newest first, so only neighbours share a heading
    const previous = sections.at(-1)!;
    if (previous.heading === result.pageTitle) previous.items.push(...items);
    else sections.push({ heading: result.pageTitle, items });
  }
  return sections;
}

async function loadBlock(api: Api, id: string): Promise<Section[]> {
  const [{ block }, { groups }] = await Promise.all([
    api.block(id),
    api.blockRefs(id),
  ]);
  const referenced = await Promise.all(
    extractBlockReferences(block.text).map((target) =>
      api.block(target).catch(ignoreRejected),
    ),
  );
  return [
    {
      heading: 'Links to',
      items: pageItems(extractPageReferences(block.text)),
    },
    ...referenced.flatMap((target) =>
      target ? refSections([{ ...target, blocks: [target.block] }]) : [],
    ),
    ...refSections(groups),
  ];
}

/** For blocks that no longer exist: the reference to them stays in the text. */
export function ignoreRejected(error: unknown): null {
  if (error instanceof RejectedError) return null;
  throw error;
}

import { nanoid } from 'nanoid';
import type { Api, InputNode } from './api.js';
import { UnreachableError, UserError } from './errors.js';
import type { LastNotes } from './lastNotes.js';
import type { Outbox } from './outbox.js';
import { parseOutline } from './outline.js';
import { resolveTitles } from './titles.js';

export interface AddOptions {
  text: string;
  /** an indented list: the notes themselves, or below `text` if there is one */
  outline: string;
  page?: string;
  /** nest under the last note (1), or one level deeper for each further one */
  under: number;
}

export interface AddContext {
  api: Api;
  outbox: Outbox;
  lastNotes: LastNotes;
  /** today's page, by the clock of this computer like in the app */
  today: string;
}

export interface AddResult {
  message: string;
  notices: string[];
  /** the note is safe, but the user has to do something to get it sent */
  problem: UserError | null;
}

export async function addNote(
  { api, outbox, lastNotes, today }: AddContext,
  { text, outline, page: typedPage, under }: AddOptions,
): Promise<AddResult> {
  if (typedPage !== undefined && under > 0) {
    throw new UserError('Use either --page or --under.');
  }
  const blocks = buildBlocks(text, outline);
  const parents = (await lastNotes.read()).slice(0, under);
  if (parents.length < under) {
    throw new UserError(
      parents.length === 0
        ? 'There is no last note to add this under.'
        : `The last note is only ${parents.length} deep.`,
    );
  }
  const page = typedPage && (await findPage(api, typedPage));
  const parent = parents.at(-1);

  await outbox.add({
    day: today,
    ...(page && { page }),
    ...(parent && { parentBlockId: parent.id }),
    blocks,
  });
  const last = blocks.at(-1)!;
  await lastNotes.write([...parents, { id: last.id, text: last.text }]);

  const { notices, problem } = await outbox.flush(api);
  if (problem) {
    return {
      message:
        'Saved on this computer. The next tap command sends it to Taproot.',
      notices,
      problem: problem instanceof UnreachableError ? null : problem,
    };
  }
  const place = parent ? `under “${parent.text}”` : `to ${page ?? today}`;
  return { message: `Added ${place}`, notices, problem: null };
}

function buildBlocks(text: string, outline: string): InputNode[] {
  const title = text.replace(/\s+/g, ' ').trim();
  const listed = parseOutline(outline);
  const blocks = title
    ? [{ id: nanoid(), text: title, children: listed }]
    : listed;
  if (blocks.length === 0) throw new UserError('The note is empty.');
  return blocks;
}

/** Offline, take the title as typed: sending the note checks it again. */
async function findPage(api: Api, typed: string): Promise<string> {
  try {
    return (await resolveTitles(api, [typed]))[0]!;
  } catch (error) {
    if (error instanceof UnreachableError) return typed.trim();
    throw error;
  }
}

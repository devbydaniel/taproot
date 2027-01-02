import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { Api, InputNode } from './api.js';
import { RejectedError, UserError } from './errors.js';

/** A note as it was written, with everything needed to send it later. */
export interface Note {
  /** the day it was written: its page, or where it goes if the target is gone */
  day: string;
  page?: string;
  parentBlockId?: string;
  blocks: InputNode[];
}

export interface FlushResult {
  /** what the user should know about notes that were sent */
  notices: string[];
  /** why notes are still here; null when all were sent */
  problem: UserError | null;
}

/**
 * Notes on their way to the server, one file each. Every note is written here
 * first and removed once the server confirmed it, so none is lost. Sending one
 * twice is harmless, because its blocks already have their ids.
 */
export function createOutbox(stateDir: string) {
  const dir = join(stateDir, 'outbox');

  async function pending(): Promise<string[]> {
    try {
      const names = await readdir(dir);
      return names.filter((name) => name.endsWith('.json')).sort();
    } catch {
      return [];
    }
  }

  async function add(note: Note): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // the names sort by time; a clock that stood still or went back must not
    // put a note before the one it belongs under
    const newest = Number.parseInt((await pending()).at(-1) ?? '0', 10);
    const time = Math.max(Date.now(), newest + 1);
    const name = `${time}-${note.blocks[0]!.id}.json`;
    const draft = join(dir, `${name}.tmp`);
    await writeFile(draft, JSON.stringify(note), { mode: 0o600 });
    await rename(draft, join(dir, name));
  }

  async function read(name: string): Promise<Note | null> {
    try {
      return JSON.parse(await readFile(join(dir, name), 'utf8')) as Note;
    } catch (error) {
      // another tap command has just sent it
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new UserError(`${join(dir, name)} can't be read.`);
    }
  }

  /** Send everything, oldest first; stops at the first note that can't go. */
  async function flush(api: Api): Promise<FlushResult> {
    const notices: string[] = [];
    try {
      for (const name of await pending()) {
        const note = await read(name);
        if (!note) continue;
        const notice = await send(api, note);
        await rm(join(dir, name), { force: true });
        if (notice) notices.push(notice);
      }
      return { notices, problem: null };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return { notices, problem: error };
    }
  }

  return { add, flush, count: async () => (await pending()).length };
}
export type Outbox = ReturnType<typeof createOutbox>;

async function send(api: Api, note: Note): Promise<string | null> {
  const { day, page, parentBlockId, blocks } = note;
  const toDay = async (reason: string) => {
    await api.append({ date: day, blocks });
    return `“${blocks[0]!.text}” is on ${day}, because ${reason}.`;
  };
  if (page !== undefined) {
    // the server would create a page for a misspelled title
    const { page: found } = await api.pageRefs(page);
    if (!found) return toDay(`there is no page “${page}”`);
    await api.append({ page, blocks });
    return null;
  }
  if (parentBlockId === undefined) {
    await api.append({ date: day, blocks });
    return null;
  }
  try {
    await api.append({ parentBlockId, blocks });
    return null;
  } catch (error) {
    if (!(error instanceof RejectedError) || error.status !== 404) throw error;
    return toDay('the note above it no longer exists');
  }
}

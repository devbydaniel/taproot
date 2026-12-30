import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface LastNote {
  id: string;
  text: string;
}

/**
 * The note added last and the ones it is nested under, outermost first: what
 * `tap add -u` (under the first) and `-uu` (under the second) refer to.
 */
export function createLastNotes(stateDir: string) {
  const file = join(stateDir, 'last.json');
  return {
    async read(): Promise<LastNote[]> {
      try {
        return JSON.parse(await readFile(file, 'utf8')) as LastNote[];
      } catch {
        return [];
      }
    },
    async write(notes: LastNote[]): Promise<void> {
      await mkdir(stateDir, { recursive: true, mode: 0o700 });
      await writeFile(file, JSON.stringify(notes), { mode: 0o600 });
    },
  };
}
export type LastNotes = ReturnType<typeof createLastNotes>;

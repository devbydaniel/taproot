import { isDailyTitle } from '@taproot/shared';
import type { Api } from './api.js';
import { UserError } from './errors.js';

const MAX_SUGGESTIONS = 5;

/** The existing page meant by what was typed: exact, else ignoring case. */
function matchTitle(titles: string[], typed: string): string {
  const wanted = typed.trim().toLowerCase();
  const found =
    titles.find((title) => title === typed.trim()) ??
    titles.find((title) => title.toLowerCase() === wanted);
  if (found !== undefined) return found;
  const similar = titles
    .filter((title) => title.toLowerCase().includes(wanted))
    .slice(0, MAX_SUGGESTIONS);
  throw new UserError(
    `There is no page “${typed}”.` +
      (similar.length > 0 ? ` Similar: ${similar.join(', ')}` : ''),
  );
}

export async function resolveTitles(
  api: Api,
  typed: string[],
): Promise<string[]> {
  if (typed.length === 0) return [];
  const titles = (await api.overview()).pages.map((page) => page.title);
  return typed.map((title) => matchTitle(titles, title));
}

/** Titles for --with, which filters like the app: by pages, not by days. */
export async function resolveFilter(
  api: Api,
  typed: string[],
): Promise<string[]> {
  const day = typed.find(isDailyTitle);
  if (day) throw new UserError(`--with takes a page, not a day (${day}).`);
  return resolveTitles(api, typed);
}

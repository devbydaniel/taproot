import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi as createServerApi } from '../../server/src/app.js';
import { createAuth } from '../../server/src/auth/auth.js';
import { createStore, type Store } from '../../server/src/core/db.js';
import { applyOps } from '../../server/src/core/ops.js';
import { listPages } from '../../server/src/core/queries.js';
import { createApi, type Api, type InputNode } from './api.js';
import { run } from './cli.js';
import type { Pick, Picked, PickOptions } from './fzf.js';

const TODAY = '2026-12-31';
const NOW = new Date(2026, 11, 31, 12);
const URL_BASE = 'http://taproot.test';
const TOKEN = 'token-for-the-tests';

/** How the connection behaves; `lost-answer` applies a write but fails. */
type Network = 'up' | 'down' | 'lost-answer' | 'login-page';

let store: Store;
let stateDir: string;
let network: Network;
let token: string;
let api: Api;

beforeEach(async () => {
  store = createStore(':memory:');
  stateDir = await mkdtemp(join(tmpdir(), 'tap-test-'));
  network = 'up';
  token = TOKEN;
  api = connect();
});

afterEach(() => rm(stateDir, { recursive: true }));

function connect(): Api {
  const auth = createAuth(store, { password: 'secret', apiToken: TOKEN });
  const server = createServerApi(store, () => undefined, null, undefined, auth);
  return createApi({
    url: URL_BASE,
    token,
    fetch: async (input, init) => {
      if (network === 'down') throw new TypeError('fetch failed');
      if (network === 'login-page') {
        return new Response('<html>', {
          headers: { 'content-type': 'text/html' },
        });
      }
      const url = (input as string).replace(`${URL_BASE}/api`, '');
      const res = await server.request(url, init);
      if (network === 'lost-answer' && init?.method === 'POST') {
        throw new TypeError('socket hang up');
      }
      return res;
    },
  });
}

interface Options {
  stdin?: string;
  pick?: Pick;
  now?: Date;
}

async function tap(args: string[], options: Options = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(args, {
    api: () => api,
    pick: options.pick ?? (() => Promise.reject(new Error('no fzf here'))),
    stateDir,
    readStdin: () => Promise.resolve(options.stdin ?? ''),
    print: (text) => out.push(text),
    warn: (text) => err.push(text),
    version: '1.2.3',
    now: options.now ?? NOW,
  });
  return { code, out: plain(out.join('\n')), err: err.join('\n') };
}

/** Without colours, whatever the environment of the test run forces. */
// eslint-disable-next-line no-control-regex -- matches escape sequences
const plain = (text: string) => text.replace(/\u001b\[\d+m/g, '');

let nextId = 0;
const node = (text: string, ...children: InputNode[]): InputNode => ({
  id: `test-block-${String(nextId++).padStart(8, '0')}`,
  text,
  children,
});

async function write(page: string, ...blocks: InputNode[]) {
  await api.append({ page, blocks });
}

const waiting = async () => {
  try {
    return (await readdir(join(stateDir, 'outbox'))).length;
  } catch {
    return 0;
  }
};

const pageTitles = () => listPages(store).map((page) => page.title);

describe('tap add', () => {
  it('nests notes under the last one, and deeper with -uu', async () => {
    expect(await tap(['add', 'Call', 'with', 'Paul'])).toEqual({
      code: 0,
      out: `Added to ${TODAY}`,
      err: '',
    });
    await tap(['add', '-u', 'wants the summary first']);
    const deeper = await tap(['add', '-uu', 'max. one page']);
    expect(deeper.out).toBe('Added under “wants the summary first”');
    await tap(['add', '-u', 'TODO Send draft']);
    await tap(['add', 'Something else']);
    expect((await tap(['today'])).out).toBe(
      [
        TODAY,
        '- Call with Paul',
        '  - wants the summary first',
        '    - max. one page',
        '  - TODO Send draft',
        '- Something else',
      ].join('\n'),
    );
  });

  it('refuses to nest deeper than the last note', async () => {
    expect((await tap(['add', '-u', 'x'])).code).toBe(1);
    await tap(['add', 'Top']);
    const result = await tap(['add', '-uu', 'x']);
    expect(result).toMatchObject({
      code: 1,
      err: 'The last note is only 1 deep.',
    });
    expect(await waiting()).toBe(0);
  });

  it('reads an indented list, alone or below a text', async () => {
    const stdin = '- a\n\t- b\n\n    * c\n  d\n- e - f\n';
    await tap(['add', '-'], { stdin });
    await tap(['add', 'Title', '-'], { stdin: 'one\ntwo' });
    expect((await tap(['today'])).out).toBe(
      [
        TODAY,
        '- a',
        '  - b',
        '  - c',
        '  - d',
        '- e - f',
        '- Title',
        '  - one',
        '  - two',
      ].join('\n'),
    );
  });

  it('adds to an existing page, whatever the case, and creates none', async () => {
    await write('Homelab', node('servers'));
    const added = await tap(['add', '-p', 'homelab', 'new disk']);
    expect(added.out).toBe('Added to Homelab');
    const missing = await tap(['add', '-p', 'home', 'x']);
    expect(missing).toMatchObject({
      code: 1,
      err: 'There is no page “home”. Similar: Homelab',
    });
    expect(pageTitles()).not.toContain('home');
    expect(await waiting()).toBe(0);
  });

  it('refuses an empty note', async () => {
    expect((await tap(['add'])).code).toBe(1);
    expect((await tap(['add', '-'], { stdin: '\n \n' })).code).toBe(1);
  });
});

describe('notes written offline', () => {
  it('are sent in order with the next command, to the day they are from', async () => {
    network = 'down';
    const saved = await tap(['add', 'Late idea']);
    expect(saved).toMatchObject({ code: 0, err: '' });
    expect(saved.out).toContain('Saved on this computer');
    await tap(['add', '-u', 'with a detail']);
    const unread = await tap(['today']);
    expect(unread.code).toBe(1);
    expect(unread.err).toContain('2 notes are waiting');

    network = 'up';
    const nextDay = new Date(2027, 0, 1, 9);
    await tap(['add', 'Morning'], { now: nextDay });
    expect(await waiting()).toBe(0);
    expect((await tap(['today'])).out).toBe(
      `${TODAY}\n- Late idea\n  - with a detail`,
    );
    expect((await tap(['today'], { now: nextDay })).out).toBe(
      '2027-01-01\n- Morning',
    );
  });

  it('keep their order when the clock goes back', async () => {
    network = 'down';
    vi.spyOn(Date, 'now').mockReturnValueOnce(2_000_000_000_000);
    await tap(['add', 'Parent']);
    await tap(['add', '-u', 'child']);
    network = 'up';
    expect((await tap(['today'])).out).toBe(`${TODAY}\n- Parent\n  - child`);
  });

  it('are not doubled when only the answer got lost', async () => {
    network = 'lost-answer';
    await tap(['add', 'Once']);
    expect(await waiting()).toBe(1);
    network = 'up';
    expect((await tap(['today'])).out).toBe(`${TODAY}\n- Once`);
    expect(await waiting()).toBe(0);
  });

  it('go to the day page when their target is gone or never existed', async () => {
    await tap(['add', 'Parent']);
    const parent = (await api.page(TODAY))!.blocks[0]!.id;
    network = 'down';
    await tap(['add', '-u', 'child']);
    await tap(['add', '-p', 'Tpyo', 'for a page']);
    network = 'up';
    await createServerApi(store, () => undefined).request(
      `/agent/block/${parent}`,
      { method: 'DELETE' },
    );
    const result = await tap(['today']);
    expect(result.out).toBe(`${TODAY}\n- child\n- for a page`);
    expect(result.err).toContain('the note above it no longer exists');
    expect(result.err).toContain('there is no page “Tpyo”');
    expect(pageTitles()).not.toContain('Tpyo');
  });

  it('are kept when the server refuses the token or something else answers', async () => {
    token = 'wrong';
    api = connect();
    const refused = await tap(['add', 'a']);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('TAPROOT_API_TOKEN');
    token = TOKEN;
    api = connect();
    network = 'login-page';
    expect((await tap(['add', 'b'])).err).toContain('not from Taproot');
    expect(await waiting()).toBe(2);
    network = 'up';
    expect((await tap(['today'])).out).toBe(`${TODAY}\n- a\n- b`);
  });
});

describe('reading', () => {
  it('today creates no page and shows what links to it', async () => {
    expect((await tap(['today'])).err).toBe('Nothing on today’s page yet.');
    expect(pageTitles()).not.toContain(TODAY);
    await write('Homelab', node(`TODO Replace the disk [[${TODAY}]]`));
    expect((await tap(['today'])).out).toBe(
      `Homelab\n- TODO Replace the disk [[${TODAY}]]`,
    );
  });

  it('refs filters by page and by day', async () => {
    await write('2026-11-30', node('Old [[Paul]] [[Core]]'));
    await write('2026-12-30', node('New [[Paul]] #Core', node('detail')));
    await write('2026-12-29', node('Lunch [[Paul]]'));
    const all = await tap(['refs', 'paul']);
    expect(all.out).toContain('Lunch');
    const some = await tap(
      'refs Paul --with core --since 2026-12-01'.split(' '),
    );
    expect(some.out).toBe('2026-12-30\n- New [[Paul]] #Core\n  - detail');
    expect((await tap(['refs', 'Pual'])).code).toBe(1);
    expect(pageTitles()).not.toContain('Pual');
    expect((await tap(['refs', 'Paul', '--since', 'monday'])).code).toBe(1);
  });

  it('tasks filters by state and page', async () => {
    await write(
      'Plan',
      node('TODO a [[Paul]]', node('note')),
      node('WAIT b [[Paul]]'),
      node('WAIT c [[Sam]]'),
      node('DONE d [[Paul]] [[Sam]]'),
      node('DROP e [[Sam]]'),
    );
    const list = async (...args: string[]) =>
      (await tap(['tasks', ...args])).out.split('\n').slice(1);
    expect(await list()).toHaveLength(3);
    expect(await list('--state', 'wait', '--with', 'Paul')).toEqual([
      '- WAIT b [[Paul]]',
    ]);
    expect(await list('--state', 'closed', '-w', 'Paul', '-w', 'Sam')).toEqual([
      '- DONE d [[Paul]] [[Sam]]',
      '- DROP e [[Sam]]',
    ]);
    expect((await tap(['tasks', '--state', 'done'])).err).toContain('--with');
    expect((await tap(['tasks', '--state', 'nope'])).code).toBe(1);
  });

  it('search finds pages and blocks', async () => {
    await write('Roadmap', node('goals'));
    await write('2026-12-30', node('roadmap with [[Paul]]'), node('roadmap'));
    const found = await tap(['search', 'roadmap']);
    expect(found.out).toContain('Pages\n- [[Roadmap]]');
    const filtered = await tap(['search', 'roadmap', '--with', 'Paul']);
    expect(filtered.out).toBe('2026-12-30\n- roadmap with [[Paul]]');
    expect((await tap(['search', 'nothing like it'])).err).toBe(
      'Nothing found.',
    );
  });

  it('shows referenced blocks in place and drops control characters', async () => {
    const target = node('the plan');
    await write('A', target);
    await write(
      TODAY,
      node(`see ((${target.id})) \u001b[2J ((gone-block-id))`),
    );
    expect((await tap(['today'])).out).toBe(
      `${TODAY}\n- see the plan  [2J ((gone-block-id))`,
    );
  });
});

describe('the split screen', () => {
  /** Plays back what the user does, and records what each list showed. */
  function user(...steps: ((rows: string[]) => Partial<Picked> | null)[]): {
    pick: Pick;
    seen: PickOptions[];
  } {
    const seen: PickOptions[] = [];
    return {
      seen,
      pick: (options) => {
        seen.push(options);
        const step = steps[seen.length - 1];
        if (!step) throw new Error('more lists than expected');
        const picked = step(options.rows.split('\n'));
        return Promise.resolve(
          picked && { pressed: '', query: '', key: null, ...picked },
        );
      },
    };
  }
  const select =
    (text: string, pressed = '') =>
    (rows: string[]) => ({
      pressed,
      key: rows.find((row) => row.includes(text))!.split('\t')[0]!,
    });
  const back = () => ({ pressed: 'esc' });
  const labels = ({ rows }: PickOptions) =>
    plain(rows)
      .split('\n')
      .map((row) => row.split('\t')[1]);

  it('follows links and goes back to the same row', async () => {
    await write('Paul', node('a colleague'));
    await write('2026-12-29', node('Lunch [[Paul]]'));
    await write(TODAY, node('First'), node('Call', node('with [[Paul]]')));
    const { pick, seen } = user(select('with'), back, back);
    await tap(['today', '-i'], { pick });
    expect(labels(seen[0]!)).toEqual(['First', 'Call', '  with [[Paul]]']);
    expect(labels(seen[1]!)).toEqual([
      'a colleague',
      'with [[Paul]]  2026-12-31',
      'Lunch [[Paul]]  2026-12-29',
    ]);
    expect(seen[2]!.position).toBe(2);
  });

  it('lists links and references of a block that has several', async () => {
    const target = node('Decision [[Core]]');
    await write(TODAY, target);
    await write('2026-12-30', node(`because of ((${target.id}))`));
    const { pick, seen } = user(select('Decision'), () => null);
    await tap(['refs', 'Core', '-i'], { pick });
    expect(labels(seen[1]!)).toEqual([
      '[[Core]]',
      'because of Decision Core  2026-12-30',
    ]);
  });

  it('completes and reopens tasks', async () => {
    await write('Plan', node('NEXT ship it [[Core]]'));
    const { pick, seen } = user(select('ship', 'ctrl-x'), back);
    await tap(['tasks', '-i'], { pick });
    expect(seen[1]!.rows).toBe('');
    expect(seen[1]!.header).toContain('DONE: ship it');
    const again = user(select('ship', 'ctrl-x'), back);
    await tap(['refs', 'Core', '-i'], { pick: again.pick });
    expect(labels(again.seen[1]!)).toEqual(['TODO ship it [[Core]]  Plan']);
  });

  it('filters by a linked page and clears the filter', async () => {
    await write(TODAY, node('a [[Paul]] [[Core]]'), node('b [[Paul]] [[Web]]'));
    const press = () => ({ pressed: 'ctrl-f' });
    const { pick, seen } = user(
      press,
      select('Web'),
      press,
      select('Everything'),
      back,
    );
    await tap(['refs', 'Paul', '-i'], { pick });
    expect(labels(seen[1]!)).toEqual(['Everything', 'Core', 'Web']);
    expect(labels(seen[2]!)).toEqual(['b [[Paul]] [[Web]]  2026-12-31']);
    expect(labels(seen[3]!)).toEqual(['Everything', 'Core', 'Web']);
    expect(labels(seen[4]!)).toHaveLength(2);
  });

  it('searches while typing and acts on what was found last', async () => {
    await write('2026-12-30', node('alpha [[Core]]'), node('beta [[Paul]]'));
    const beta = (await api.search('beta', 1)).results[0]!.blockId;
    const { pick, seen } = user(
      () => ({ query: 'beta', key: `block:${beta}` }),
      back,
      back,
    );
    await tap(['search', '-i', 'alpha'], { pick });
    expect(labels(seen[0]!)).toEqual(['alpha [[Core]]  2026-12-30']);
    expect(seen[1]!.header).toContain('Paul');
    expect(seen[2]).toMatchObject({
      query: 'beta',
      reload: ['__search', '--'],
    });
    const typed = await tap(['__search', '--with=Paul', '--', 'beta']);
    expect(typed.out).toContain('beta [[Paul]]');
  });

  it('previews a block with its parents and everything below', async () => {
    const child = node('wants the summary', node('one page'));
    await write(TODAY, node('Call', child, node('sibling')));
    expect((await tap(['__preview', `block:${child.id}`])).out).toBe(
      `${TODAY}\n\n- Call\n  - wants the summary\n    - one page`,
    );
    expect((await tap(['__preview', `page:${TODAY}`])).out).toContain(
      '- sibling\n\n0 references',
    );
  });

  it('previews the messages of a chat', async () => {
    const chat = node('Slope');
    const { id } = chat;
    await write(TODAY, chat);
    applyOps(store, [
      { type: 'set_kind', id, kind: 'chat' },
      {
        type: 'add_chat_message',
        id: 'm1',
        blockId: id,
        role: 'user',
        text: 'How\nmuch?',
      },
    ]);
    expect((await tap(['__preview', `block:${id}`])).out).toContain(
      '- (chat) Slope\n\nYou\nHow\nmuch?',
    );
  });
});

describe('tap', () => {
  it('explains itself without settings', async () => {
    api = undefined as never;
    expect((await tap([])).out).toContain('tap add <text>');
    expect((await tap(['--version'])).out).toBe('1.2.3');
    expect((await tap(['nope'])).code).toBe(1);
    expect((await tap(['refs', '--nope'])).code).toBe(1);
  });
});

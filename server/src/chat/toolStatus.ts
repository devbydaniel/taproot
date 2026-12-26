const MAX_DETAIL_LENGTH = 80;

/** Argument names that best describe a tool call, in order of preference. */
const DETAIL_KEYS = [
  'command',
  'path',
  'file_path',
  'url',
  'query',
  'pattern',
  'name',
  'action',
];

/**
 * A tool call as one line of markdown, e.g. bash `ls src/`: its name and the
 * argument that says most about it. `args` is JSON, possibly cut off.
 */
export function describeToolCall(name: string, args: string): string {
  const detail = toolDetail(args);
  return detail === '' ? name : `${name} \`${detail.replaceAll('`', "'")}\``;
}

function toolDetail(args: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(args);
  } catch {
    return '';
  }
  if (typeof parsed !== 'object' || parsed === null) return '';
  const fields = new Map<string, unknown>(Object.entries(parsed));
  const value = [
    ...DETAIL_KEYS.map((key) => fields.get(key)),
    ...fields.values(),
  ].find((candidate) => typeof candidate === 'string');
  if (typeof value !== 'string') return '';
  const [firstLine = '', ...more] = value.trim().split('\n');
  const line = firstLine.replace(/\s+/g, ' ').trim();
  if (line.length > MAX_DETAIL_LENGTH)
    return `${line.slice(0, MAX_DETAIL_LENGTH - 1)}…`;
  return more.length > 0 ? `${line} …` : line;
}

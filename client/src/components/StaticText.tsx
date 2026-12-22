import {
  dailyDisplayLabel,
  findAngleTokens,
  parseTask,
  parseRecurrenceRule,
  parseTimeToken,
  segmentText,
} from '@taproot/shared';
import { Clock, Hash, Repeat } from 'lucide-react';
import { useLocation } from 'wouter';
import { api } from '@/lib/api';
import { useReferencedBlock } from '@/lib/blockRefs';
import { referencedText } from '@/lib/blockText';
import { useRightPane } from '@/lib/rightPane';
import { shouldOpenInRightPane } from '@/lib/rightPaneGesture';
import { cn } from '@/lib/utils';
import { TaskStateChip } from './TaskStateChip';

function faviconUrl(url: string): string | null {
  try {
    return `${new URL(url).origin}/favicon.ico`;
  } catch {
    return null;
  }
}

/** External URL as a clickable link, prefixed by the site's favicon when it loads. */
function UrlLink({ url }: { url: string }) {
  const favicon = faviconUrl(url);
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => event.stopPropagation()}
      className="cursor-pointer break-all text-link hover:underline"
    >
      {favicon && (
        <img
          src={favicon}
          alt=""
          className="mr-1 inline size-4 align-text-bottom"
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
        />
      )}
      {url}
    </a>
  );
}

/** Which pill a `<...>` token gets, if any: recurrence rules and task times. */
function pillKind(content: string): 'recurrence' | 'time' | null {
  if (parseRecurrenceRule(content)) return 'recurrence';
  if (parseTimeToken(content)) return 'time';
  return null;
}

/**
 * Plain text run; <every ...> recurrence and <HH:MM> time tokens render as
 * muted pills, raw text on hover. Other angle brackets stay prose.
 */
function TextRun({ value }: { value: string }) {
  const tokens = findAngleTokens(value, pillKind);
  if (tokens.length === 0) return <span>{value}</span>;
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const token of tokens) {
    if (token.from > last) parts.push(value.slice(last, token.from));
    const raw = value.slice(token.from, token.to);
    const Icon = token.value === 'time' ? Clock : Repeat;
    const label = raw.slice(1, -1).trim();
    parts.push(
      <span
        key={token.from}
        title={raw}
        className="mx-0.5 inline-flex select-none items-center gap-1 rounded-sm bg-muted px-1 align-[2px] text-[11px] leading-4 text-muted-foreground/80"
      >
        <Icon className="h-2.5 w-2.5" strokeWidth={2.5} />
        {token.value === 'time' ? label.replace('-', '–') : label}
      </span>,
    );
    last = token.to;
  }
  if (last < value.length) parts.push(value.slice(last));
  return <span>{parts}</span>;
}

/** How many ((references)) deep references render inside references. */
const MAX_REF_DEPTH = 3;

/**
 * A ((block reference)): the referenced block's live text, inline. Clicking
 * zooms into the block (Shift: side pane); page links inside stay links.
 * A referenced task keeps its state chip, in front of the link: it changes
 * the referenced task's state.
 * `chain` holds the blocks this one renders inside of — the host block, then
 * the enclosing references — so a cycle stops instead of recursing.
 */
function BlockRef({ id, chain }: { id: string; chain: readonly string[] }) {
  const [, navigate] = useLocation();
  const { open } = useRightPane();
  const target = useReferencedBlock(id);

  const openBlock = (
    event: React.MouseEvent | React.KeyboardEvent,
    openOnRight: boolean,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (openOnRight) open({ kind: 'block', id });
    else navigate(`/b/${id}`);
  };

  let content: React.ReactNode;
  let task: ReturnType<typeof parseTask> = null;
  if (target === 'missing') {
    content = <span className="italic">block not found</span>;
  } else if (
    target === 'loading' ||
    chain.includes(id) ||
    chain.length > MAX_REF_DEPTH
  ) {
    content = '…';
  } else {
    task = parseTask(target.text);
    const text = referencedText(target);
    content =
      text.trim() === '' ? (
        <span className="italic">empty block</span>
      ) : (
        <StaticText
          text={text}
          refChain={[...chain, id]}
          className={cn(
            task?.state === 'DONE' && 'text-muted-foreground line-through',
            task?.state === 'DROP' && 'text-muted-foreground',
          )}
        />
      );
  }

  const link = (
    <span
      data-blockref={id}
      role="link"
      tabIndex={0}
      title={target === 'missing' ? `((${id}))` : 'Block reference'}
      onClick={(event) => openBlock(event, shouldOpenInRightPane(event))}
      onKeyDown={(event) => {
        if (event.key === 'Enter') openBlock(event, false);
      }}
      className={cn(
        'cursor-pointer border-b border-link/50 transition-colors hover:bg-accent',
        typeof target === 'string' && 'text-muted-foreground',
      )}
    >
      {content}
    </span>
  );
  if (!task) return link;
  return (
    <>
      <TaskStateChip blockId={id} state={task.state} />
      {link}
    </>
  );
}

/**
 * Rendered block text: page and block references and URLs become clickable,
 * markup hidden. `refChain`: the block references this text renders inside of.
 */
export function StaticText({
  text,
  className,
  refChain = [],
}: {
  text: string;
  className?: string;
  refChain?: readonly string[];
}) {
  const [, navigate] = useLocation();
  const { open } = useRightPane();

  if (text === '') {
    // invisible placeholder keeps empty rows clickable at full height
    return <span className={cn('select-none opacity-0', className)}>·</span>;
  }

  const openPage = async (event: React.MouseEvent, title: string) => {
    const openOnRight = shouldOpenInRightPane(event);
    event.preventDefault();
    event.stopPropagation();
    const page = await api.pageByTitle(title);
    if (openOnRight) open({ kind: 'page', id: page.id });
    else navigate(`/p/${page.id}`);
  };

  return (
    <span className={className}>
      {segmentText(text).map((segment, index) => {
        if (segment.type === 'text')
          return <TextRun key={index} value={segment.value} />;
        if (segment.type === 'url')
          return <UrlLink key={index} url={segment.url} />;
        if (segment.type === 'blockref')
          return <BlockRef key={index} id={segment.id} chain={refChain} />;
        if (segment.type === 'tag') {
          return (
            <a
              key={index}
              href={`/p/${encodeURIComponent(segment.title)}`}
              onClick={(event) => void openPage(event, segment.title)}
              title={segment.raw}
              className="mx-0.5 inline-flex cursor-pointer select-none items-center gap-0.5 rounded-sm bg-muted px-1 align-[1px] text-[11px] leading-4 text-muted-foreground/80 hover:bg-accent hover:text-accent-foreground"
            >
              <Hash className="h-2.5 w-2.5" strokeWidth={2.5} />
              {segment.title}
            </a>
          );
        }
        // daily links display as Today/Tomorrow/"Wed, Jul 15"; the stored
        // text keeps the ISO title, hover reveals it
        const daily = dailyDisplayLabel(segment.title);
        return (
          <a
            key={index}
            href={`/p/${encodeURIComponent(segment.title)}`}
            onClick={(event) => void openPage(event, segment.title)}
            title={daily ? segment.title : undefined}
            className="cursor-pointer text-link hover:underline"
          >
            {daily ?? segment.title}
          </a>
        );
      })}
    </span>
  );
}

import {
  bucketTasks,
  dailyDisplayLabel,
  daysUntilWeekday,
  isDailyTitle,
  isOpenTaskState,
  parseTask,
  shiftDailyTitle,
  taskDueDate,
  taskHasPageLink,
  taskTime,
  todayTitle,
  type TaskListItem,
} from '@taproot/shared';
import { useHotkey } from '@tanstack/react-hotkeys';
import { FileText, FolderInput, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'wouter';
import {
  assignTaskToPage,
  rescheduleTask,
  setTaskState,
  toggleTaskCheckbox,
} from '@/actions';
import { BlockContent } from '@/components/BlockContent';
import { BulletLink } from '@/components/Bullet';
import { PageShell } from '@/components/layout/PageShell';
import { TaskDatePill } from '@/components/TaskDatePill';
import {
  dateGroups,
  DEFAULT_TAB,
  EMPTY_TAB,
  TabBar,
  TABS,
  type TabId,
} from '@/components/TaskTabs';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import { api } from '@/lib/api';
import { installMergedBlocks } from '@/lib/offline/sync';
import { cn } from '@/lib/utils';
import { useStore } from '@/store';

type PickerKind = 'date' | 'assign';

/** Keyboard-cursor state threaded to the rows; rows are addressed by block id. */
interface Selection {
  selectedId: string | null;
  picker: PickerKind | null;
  select: (id: string) => void;
  openPicker: (id: string, picker: PickerKind) => void;
  closePicker: () => void;
}

export function TasksView() {
  const [items, setItems] = useState<TaskListItem[] | null>(null);
  const remoteEpoch = useStore((s) => s.remoteEpoch);
  const blocks = useStore((s) => s.blocks);
  const [, navigate] = useLocation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerKind | null>(null);
  // the active tab lives in the URL (?tab=next), so reloads and links keep it
  const [searchParams, setSearchParams] = useSearchParams();
  const tab =
    TABS.find((option) => option.id === searchParams.get('tab'))?.id ??
    DEFAULT_TAB;
  const selectTab = (id: TabId) => {
    setSelectedId(null);
    setPicker(null);
    setSearchParams(id === DEFAULT_TAB ? {} : { tab: id }, { replace: true });
  };
  // every task that has been in the inbox during this visit stays there, so
  // a page link, a date and a state can all be set before it moves on;
  // leaving the view unmounts it and the next visit buckets everything afresh
  const [keptInInbox, setKeptInInbox] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  useEffect(() => {
    let cancelled = false;
    void api.getTasks().then((data) => {
      if (cancelled) return;
      installMergedBlocks([
        ...(data.blocks ?? data.tasks.map((item) => item.block)),
        ...(data.referencedBlocks ?? []),
      ]);
      setItems(data.tasks);
    });
    return () => {
      cancelled = true;
    };
  }, [remoteEpoch]);

  // re-derive state/date/link facts from the live store copy so a reschedule
  // or a state change moves the row between tabs immediately; the fetch only
  // controls membership. A completed task keeps the open state it was
  // fetched with, so it stays in place, struck through, until the refetch.
  const buckets = useMemo(() => {
    if (!items) return null;
    const triaged = new Set<string>();
    const live = items.flatMap((item) => {
      const block = blocks[item.block.id];
      if (!block) return [];
      const liveState = parseTask(block.text)?.state;
      const state =
        liveState && isOpenTaskState(liveState) ? liveState : item.state;
      const dueDate = taskDueDate(block.text);
      const hasPageLink = taskHasPageLink(block.text);
      const kept =
        keptInInbox.has(block.id) &&
        (dueDate !== null || hasPageLink || state !== 'TODO');
      if (kept) triaged.add(block.id);
      return [
        {
          ...item,
          block,
          // a kept task buckets as untriaged so it holds its inbox slot; the
          // row renders from block text, so its new state, date and link
          // still show
          state: kept ? 'TODO' : state,
          dueDate: kept ? null : dueDate,
          hasPageLink: kept ? false : hasPageLink,
          time: taskTime(block.text),
        },
      ];
    });
    return { ...bucketTasks(live, todayTitle()), triaged };
  }, [items, blocks, keptInInbox]);

  // tasks join the kept set the first time they show up in the inbox
  useEffect(() => {
    if (!buckets) return;
    const fresh = buckets.inbox.filter(
      (item) => !keptInInbox.has(item.block.id),
    );
    if (fresh.length === 0) return;
    setKeptInInbox(
      new Set([...keptInInbox, ...fresh.map((item) => item.block.id)]),
    );
  }, [buckets, keptInInbox]);

  // the active tab's rows in render order; the keyboard cursor walks them
  const orderedIds = useMemo(
    () => (buckets ? buckets[tab].map((item) => item.block.id) : []),
    [buckets, tab],
  );

  // auto-advance: when the selected row leaves the list (assigned away,
  // completed + refetched, deleted), move the cursor to the row that took its
  // former place instead of dropping the selection
  const prevOrderedRef = useRef<string[]>([]);
  useEffect(() => {
    const prev = prevOrderedRef.current;
    prevOrderedRef.current = orderedIds;
    if (selectedId === null || orderedIds.includes(selectedId)) return;
    const index = prev.indexOf(selectedId);
    const next =
      index === -1
        ? null
        : (orderedIds[Math.min(index, orderedIds.length - 1)] ?? null);
    setSelectedId(next);
    setPicker(null);
  }, [orderedIds, selectedId]);

  const move = (delta: 1 | -1) => {
    if (orderedIds.length === 0) return;
    const index = selectedId === null ? -1 : orderedIds.indexOf(selectedId);
    const next =
      index === -1
        ? delta === 1
          ? 0
          : orderedIds.length - 1
        : Math.min(Math.max(index + delta, 0), orderedIds.length - 1);
    setSelectedId(orderedIds[next]!);
  };

  const withSelected = (fn: (id: string) => void) => () => {
    if (selectedId !== null) fn(selectedId);
  };

  // While a picker popover is open its own keyboard handling wins (the
  // calendar focuses buttons, which the hotkey library does not treat as
  // inputs), so everything except Escape is disabled instead of guarded.
  const idle = { enabled: picker === null };
  useHotkey('J', () => move(1), idle);
  useHotkey('ArrowDown', () => move(1), idle);
  useHotkey('K', () => move(-1), idle);
  useHotkey('ArrowUp', () => move(-1), idle);
  useHotkey(
    'T',
    withSelected((id) => rescheduleTask(id, todayTitle())),
    idle,
  );
  useHotkey(
    'W',
    withSelected((id) =>
      rescheduleTask(
        id,
        shiftDailyTitle(todayTitle(), daysUntilWeekday(1, new Date())),
      ),
    ),
    idle,
  );
  useHotkey(
    'S',
    withSelected(() => setPicker('date')),
    idle,
  );
  useHotkey(
    'A',
    withSelected(() => setPicker('assign')),
    idle,
  );
  useHotkey('X', withSelected(toggleTaskCheckbox), idle);
  useHotkey('D', withSelected(toggleTaskCheckbox), idle);
  useHotkey(
    'N',
    withSelected((id) => setTaskState(id, 'NEXT')),
    idle,
  );
  useHotkey(
    'H',
    withSelected((id) => setTaskState(id, 'WAIT')),
    idle,
  );
  useHotkey(
    'M',
    withSelected((id) => setTaskState(id, 'MAYB')),
    idle,
  );
  useHotkey('1', () => selectTab('inbox'), idle);
  useHotkey('2', () => selectTab('overdue'), idle);
  useHotkey('3', () => selectTab('today'), idle);
  useHotkey('4', () => selectTab('next'), idle);
  useHotkey('5', () => selectTab('upcoming'), idle);
  useHotkey('6', () => selectTab('waiting'), idle);
  useHotkey('7', () => selectTab('maybe'), idle);
  useHotkey(
    'Enter',
    withSelected((id) => navigate(`/b/${id}`)),
    idle,
  );
  // single owner of Escape: the popovers preventDefault their own close
  useHotkey('Escape', () => {
    if (picker !== null) setPicker(null);
    else setSelectedId(null);
  });

  const selection: Selection = {
    selectedId,
    picker,
    select: setSelectedId,
    openPicker: (id, kind) => {
      setSelectedId(id);
      setPicker(kind);
    },
    closePicker: () => setPicker(null),
  };

  if (!buckets) return null;
  const counts = Object.fromEntries(
    TABS.map(({ id }) => [
      id,
      buckets[id].length - (id === 'inbox' ? buckets.triaged.size : 0),
    ]),
  ) as Record<TabId, number>;
  const count = TABS.reduce((sum, { id }) => sum + buckets[id].length, 0);
  const rows = buckets[tab];

  return (
    <PageShell crumbs={[{ label: 'Tasks' }]}>
      <p className="mb-4 text-sm text-muted-foreground">
        {count} open {count === 1 ? 'task' : 'tasks'}
        {tab === 'inbox' &&
          buckets.triaged.size > 0 &&
          ` · ${buckets.triaged.size} triaged`}
      </p>
      <TabBar active={tab} counts={counts} onSelect={selectTab} />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {count === 0
            ? 'Nothing open. Start a bullet with “TODO ” anywhere and it will show up here.'
            : EMPTY_TAB[tab]}
        </p>
      ) : tab === 'upcoming' || tab === 'waiting' || tab === 'maybe' ? (
        dateGroups(rows, todayTitle()).map((group) => (
          <section key={group.key} className="mb-4">
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">
              {group.label}
            </h3>
            <TaskRows items={group.items} selection={selection} />
          </section>
        ))
      ) : (
        <TaskRows
          items={rows}
          selection={selection}
          triaged={tab === 'inbox' ? buckets.triaged : undefined}
          showAge={tab === 'inbox' || tab === 'next'}
        />
      )}
    </PageShell>
  );
}

function TaskRows({
  items,
  selection,
  triaged,
  showAge = false,
}: {
  items: TaskListItem[];
  selection: Selection;
  /** rows already triaged in the inbox, kept in place until the next visit */
  triaged?: ReadonlySet<string>;
  showAge?: boolean;
}) {
  return items.map((item) => (
    <TaskRow
      key={item.block.id}
      item={item}
      selection={selection}
      showAge={showAge}
      triaged={triaged?.has(item.block.id) ?? false}
    />
  ));
}

function ageLabel(createdAt: number): string | null {
  const days = Math.floor((Date.now() - createdAt) / 86_400_000);
  if (days < 2) return null;
  return days < 14 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

function TaskRow({
  item,
  selection,
  showAge,
  triaged = false,
}: {
  item: TaskListItem;
  selection: Selection;
  showAge: boolean;
  triaged?: boolean;
}) {
  const id = item.block.id;
  const selected = selection.selectedId === id;
  const picker = selected ? selection.picker : null;
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const age = showAge ? ageLabel(item.block.createdAt) : null;

  return (
    <Popover
      open={picker === 'assign'}
      onOpenChange={(open) => {
        if (!open) selection.closePicker();
      }}
    >
      <PopoverAnchor asChild>
        <div
          ref={rowRef}
          data-selected={selected || undefined}
          onClick={() => selection.select(id)}
          className={cn(
            'group -mx-2 flex items-start gap-1.5 rounded-md px-2 py-[3px]',
            selected && 'bg-accent',
          )}
        >
          <BulletLink
            blockId={id}
            ctx={{ pageId: item.block.pageId, rootParentId: null }}
          />
          <div
            className={cn('min-w-0 flex-1 leading-6', triaged && 'opacity-60')}
          >
            <BlockContent block={item.block} />
            {age && (
              <span
                title="Age of this task"
                className="ml-2 rounded-sm bg-muted px-1 py-0.5 text-[11px] text-muted-foreground/80"
              >
                {age}
              </span>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            title="Assign to page"
            onClick={(event) => {
              event.stopPropagation();
              selection.openPicker(id, 'assign');
            }}
            className={cn(
              'mt-[1px] shrink-0 text-muted-foreground/50 opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100',
              selected && 'opacity-100',
            )}
          >
            <FolderInput />
          </Button>
          <TaskDatePill
            block={item.block}
            open={picker === 'date'}
            onOpenChange={(open) =>
              open ? selection.openPicker(id, 'date') : selection.closePicker()
            }
          />
          <Link
            href={`/p/${item.page.id}`}
            className="mt-[3px] max-w-32 shrink-0 truncate text-xs text-muted-foreground hover:text-link hover:underline"
          >
            {dailyDisplayLabel(item.page.title) ?? item.page.title}
          </Link>
        </div>
      </PopoverAnchor>
      <PopoverContent
        className="w-72 p-0"
        align="end"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <AssignPageCommand
          onPick={(title) => {
            selection.closePicker();
            assignTaskToPage(id, title);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Page picker for filing a task under a page; daily pages are excluded —
 * scheduling owns those. Typing an unknown title offers creation; the server
 * auto-creates the page when the wikilink lands. */
function AssignPageCommand({ onPick }: { onPick: (title: string) => void }) {
  const [query, setQuery] = useState('');
  const allPages = useStore((s) => s.pages);
  const pages = allPages.filter((p) => !isDailyTitle(p.title));
  const trimmed = query.trim();
  const showCreate =
    trimmed !== '' &&
    !pages.some((p) => p.title.toLowerCase() === trimmed.toLowerCase());

  return (
    <Command>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Assign to page…"
      />
      <CommandList>
        <CommandEmpty>No pages.</CommandEmpty>
        {pages.map((page) => (
          <CommandItem
            key={page.id}
            value={page.title}
            onSelect={() => onPick(page.title)}
          >
            <FileText className="text-muted-foreground" />
            <span className="truncate">{page.title}</span>
          </CommandItem>
        ))}
        {showCreate && (
          <CommandItem
            forceMount
            value={`create:${trimmed}`}
            onSelect={() => onPick(trimmed)}
          >
            <Plus className="text-muted-foreground" />
            <span className="truncate">Create page “{trimmed}”</span>
          </CommandItem>
        )}
      </CommandList>
    </Command>
  );
}

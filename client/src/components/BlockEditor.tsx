import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  startCompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import {
  cycleTaskState,
  findOpenPageReference,
  findPageReferences,
  formatPageTag,
  shiftDailyTitle,
  suggestDailyTitles,
  withTaskState,
} from '@taproot/shared';
import { useEffect, useRef } from 'react';
import * as actions from '@/actions';
import {
  blockReferences,
  makeBlockReferenceCompletionSource,
} from '@/lib/blockRefEditor';
import { useOpenChat, type OpenChat } from '@/lib/chats';
import { siblingsOf, type OutlineCtx } from '@/lib/outline';
import { cn } from '@/lib/utils';
import { useStore } from '@/store';
import { MobileBlockToolbar } from './MobileBlockToolbar';

interface Props {
  blockId: string;
  ctx: OutlineCtx;
  /**
   * 'title' = the zoomed block rendered as a page heading;
   * 'ref' = text-only editing in a linked-references row — structural keys
   * (split/indent/outdent/delete/neighbor-nav/collapse) are disabled because
   * the source page is only partially loaded in the store
   */
  variant?: 'block' | 'title' | 'ref';
  /** must match the store's focused.origin — see FocusTarget */
  origin?: string;
  className?: string;
}

function pageReferenceCompletionSource(
  context: CompletionContext,
): CompletionResult | null {
  const reference = findOpenPageReference(
    context.state.doc.toString(),
    context.pos,
  );
  if (!reference) return null;
  const raw = reference.query;
  const query = raw.toLowerCase();
  const applyTitle =
    reference.type === 'tag'
      ? (title: string) => formatPageTag(title)
      : (title: string) => `${title}]]`;
  // natural-language dates ("tomorrow", "next wed", "in 3 days") resolve to
  // daily-page links; they rank above title matches and shadow duplicates.
  // A direct #tag only suggests existing pages, while #[[ retains link parity.
  const dateOptions =
    reference.type === 'link'
      ? suggestDailyTitles(raw).map((suggestion) => ({
          label: suggestion.title,
          detail: suggestion.label,
          apply: applyTitle(suggestion.title),
        }))
      : [];
  const dateTitles = new Set(dateOptions.map((option) => option.label));
  const titles = useStore.getState().pages.map((page) => page.title);
  const options = [
    ...dateOptions,
    ...titles
      .filter(
        (title) =>
          title.toLowerCase().includes(query) && !dateTitles.has(title),
      )
      .slice(0, 12)
      .map((title) => ({ label: title, apply: applyTitle(title) })),
  ];
  if (options.length === 0) return null;
  return { from: reference.from, options, filter: false };
}

interface SlashEnv {
  /** the block's text without the command, e.g. a chat's title */
  rest: string;
  openChat: OpenChat;
}

interface SlashCommand {
  name: string;
  detail: string;
  run: (blockId: string, origin: string | undefined, env: SlashEnv) => void;
}

/**
 * Slash commands: a block whose text starts with `/…` (up to the cursor)
 * offers block-level transformations. Add future commands here.
 */
const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: 'draw', detail: 'insert a drawing', run: actions.convertToDrawing },
  { name: 'write', detail: 'write a document', run: actions.convertToDoc },
  {
    name: 'chat',
    detail: 'chat with the assistant',
    run: (blockId, _origin, env) => {
      actions.convertToChat(blockId, env.rest);
      env.openChat(blockId, { focusComposer: true });
    },
  },
];

function makeSlashCompletionSource(
  blockId: string,
  origin: string | undefined,
  openChat: () => OpenChat,
) {
  return (context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/^\/[a-zA-Z]*$/);
    if (!match) return null;
    const query = context.state
      .sliceDoc(match.from + 1, context.pos)
      .toLowerCase();
    const options = SLASH_COMMANDS.filter((cmd) =>
      cmd.name.startsWith(query),
    ).map((cmd) => ({
      label: `/${cmd.name}`,
      detail: cmd.detail,
      apply: (
        view: EditorView,
        _completion: unknown,
        from: number,
        to: number,
      ) => {
        const doc = view.state.doc.toString();
        const rest = (doc.slice(0, from) + doc.slice(to)).trim();
        cmd.run(blockId, origin, { rest, openChat: openChat() });
      },
    }));
    if (options.length === 0) return null;
    return { from: match.from, filter: false, options };
  };
}

/** paste etc. must never introduce newlines — a block is a single line */
const singleLine = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.newDoc.sliceString(0).includes('\n')) return tr;
  const changes: { from: number; to: number; insert: string }[] = [];
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    changes.push({
      from: fromA,
      to: toA,
      insert: inserted.toString().replace(/\n+/g, ' '),
    });
  });
  return [{ changes }];
});

export function BlockEditor({
  blockId,
  ctx,
  variant = 'block',
  origin,
  className,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // the editor is built once per block; slash commands read the latest
  const openChat = useOpenChat();
  const openChatRef = useRef(openChat);
  useEffect(() => {
    openChatRef.current = openChat;
  }, [openChat]);
  const focused = useStore((s) => s.focused);
  const canIndent = useStore((s) => {
    const block = s.blocks[blockId];
    if (!block) return false;
    return (
      siblingsOf(s.blocks, block).findIndex((item) => item.id === blockId) > 0
    );
  });
  const canOutdent = useStore((s) => {
    const block = s.blocks[blockId];
    return Boolean(
      block?.parentId &&
      block.parentId !== ctx.rootParentId &&
      s.blocks[block.parentId],
    );
  });

  const indent = () => {
    const view = viewRef.current;
    if (view) actions.indentBlock(blockId, view.state.selection.main.head, ctx);
  };
  const outdent = () => {
    const view = viewRef.current;
    if (view)
      actions.outdentBlock(blockId, view.state.selection.main.head, ctx);
  };

  const insertPageRef = () => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(view.state.replaceSelection('[['), {
      userEvent: 'input.type',
      scrollIntoView: true,
    });
    view.focus();
    startCompletion(view);
  };

  // as /chat: the block becomes the chat, its text the chat's title
  const startChat = () => {
    const view = viewRef.current;
    if (!view) return;
    actions.convertToChat(blockId, view.state.doc.toString().trim());
    openChat(blockId, { focusComposer: true });
  };

  const addTodo = () => {
    const view = viewRef.current;
    if (!view) return;
    const old = view.state.doc.toString();
    const next = withTaskState(old, 'TODO');
    if (next === old) return;
    const { anchor, head } = view.state.selection.main;
    const shift = (position: number) =>
      Math.max(0, Math.min(next.length, position + next.length - old.length));
    view.dispatch({
      changes: { from: 0, to: old.length, insert: next },
      selection: { anchor: shift(anchor), head: shift(head) },
    });
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // only the outline variant may change tree structure or move focus
    const structural = variant === 'block';

    const boundaryMove = (view: EditorView, dir: -1 | 1): boolean => {
      if (completionStatus(view.state) === 'active') return false;
      const selection = view.state.selection.main;
      if (!selection.empty) return false;
      const moved = view.moveVertically(selection, dir > 0);
      if (moved.head !== selection.head) return false; // still inside this block's wrapped lines
      return actions.focusNeighbor(
        blockId,
        dir,
        ctx,
        dir > 0 ? 'start' : 'end',
      );
    };

    // Alt-↑/↓ on a YYYY-MM-DD page reference reschedules it by a day;
    // the updateListener turns the edit into a normal update_text op
    const shiftDateAtCursor = (view: EditorView, days: number): boolean => {
      if (completionStatus(view.state) === 'active') return false;
      const head = view.state.selection.main.head;
      for (const reference of findPageReferences(view.state.doc.toString())) {
        if (head < reference.from || head > reference.to) continue;
        const shifted = shiftDailyTitle(reference.title, days);
        if (!shifted) return false;
        view.dispatch({
          changes: {
            from: reference.titleFrom,
            to: reference.titleTo,
            insert: shifted,
          },
          selection: {
            anchor: Math.min(
              head,
              reference.titleFrom +
                shifted.length +
                (reference.to - reference.titleTo),
            ),
          },
        });
        return true;
      }
      return false;
    };

    const editKeymap = Prec.highest(
      keymap.of([
        {
          key: 'Enter',
          run: (view) => {
            if (completionStatus(view.state) === 'active')
              return acceptCompletion(view);
            if (variant === 'title') {
              view.contentDOM.blur();
              return true;
            }
            // in refs Enter must be consumed: falling through would insert
            // a space via the singleLine filter
            if (!structural) return true;
            // fallback for a dismissed completion popup
            const slash = SLASH_COMMANDS.find(
              (cmd) => view.state.doc.toString().trim() === `/${cmd.name}`,
            );
            if (slash) {
              slash.run(blockId, origin, {
                rest: '',
                openChat: openChatRef.current,
              });
              return true;
            }
            // Enter on an empty bullet outdents instead of splitting
            if (
              view.state.doc.length === 0 &&
              actions.outdentBlock(blockId, 0, ctx)
            ) {
              return true;
            }
            actions.splitBlock(blockId, view.state.selection.main.head, ctx);
            return true;
          },
        },
        {
          key: 'Tab',
          run: (view) => {
            if (completionStatus(view.state) === 'active')
              return acceptCompletion(view);
            if (!structural) return true;
            actions.indentBlock(blockId, view.state.selection.main.head, ctx);
            return true;
          },
        },
        {
          key: 'Shift-Tab',
          run: (view) => {
            if (!structural) return true;
            actions.outdentBlock(blockId, view.state.selection.main.head, ctx);
            return true;
          },
        },
        {
          key: 'Backspace',
          run: (view) => {
            const selection = view.state.selection.main;
            if (!structural || !selection.empty || selection.head !== 0)
              return false;
            return actions.deleteEmptyBlock(blockId, ctx);
          },
        },
        {
          key: 'Alt-ArrowUp',
          run: (view) => shiftDateAtCursor(view, 1),
        },
        {
          key: 'Alt-ArrowDown',
          run: (view) => shiftDateAtCursor(view, -1),
        },
        {
          key: 'ArrowUp',
          run: (view) => (structural ? boundaryMove(view, -1) : false),
        },
        {
          key: 'ArrowDown',
          run: (view) => (variant === 'ref' ? false : boundaryMove(view, 1)),
        },
        {
          key: 'ArrowLeft',
          run: (view) => {
            if (!structural) return false;
            const selection = view.state.selection.main;
            if (!selection.empty || selection.head !== 0) return false;
            return actions.focusNeighbor(blockId, -1, ctx, 'end');
          },
        },
        {
          key: 'ArrowRight',
          run: (view) => {
            if (!structural) return false;
            const selection = view.state.selection.main;
            if (!selection.empty || selection.head !== view.state.doc.length)
              return false;
            return actions.focusNeighbor(blockId, 1, ctx, 'start');
          },
        },
        {
          key: 'Mod-ArrowUp',
          run: (view) => {
            if (completionStatus(view.state) === 'active') return false;
            if (variant === 'title') return false;
            // refs ignore collapsed state — consume to avoid Cmd-↑ scroll
            if (structural) actions.setCollapsed(blockId, true);
            return true; // consume even on leaf blocks (no Cmd-↑ scroll)
          },
        },
        {
          key: 'Mod-ArrowDown',
          run: (view) => {
            if (completionStatus(view.state) === 'active') return false;
            if (variant === 'title') return false;
            if (structural) actions.setCollapsed(blockId, false);
            return true;
          },
        },
        {
          // cycle task state: plain → TODO → DONE → plain (NEXT/WAIT/MAYB → DONE)
          key: 'Mod-Enter',
          run: (view) => {
            const old = view.state.doc.toString();
            const next = cycleTaskState(old);
            const head = view.state.selection.main.head;
            const anchor = Math.max(
              0,
              Math.min(next.length, head + (next.length - old.length)),
            );
            view.dispatch({
              changes: { from: 0, to: old.length, insert: next },
              selection: { anchor },
            });
            return true;
          },
        },
        {
          key: 'Escape',
          run: (view) => {
            if (completionStatus(view.state) === 'active') return false;
            view.contentDOM.blur();
            return true;
          },
        },
      ]),
    );

    const view = new EditorView({
      state: EditorState.create({
        doc: useStore.getState().blocks[blockId]?.text ?? '',
        extensions: [
          editKeymap,
          history(),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          autocompletion({
            override: [
              pageReferenceCompletionSource,
              makeBlockReferenceCompletionSource(blockId),
              ...(structural
                ? [
                    makeSlashCompletionSource(
                      blockId,
                      origin,
                      () => openChatRef.current,
                    ),
                  ]
                : []),
            ],
          }),
          blockReferences,
          EditorView.lineWrapping,
          singleLine,
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              actions.updateText(blockId, update.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            blur: () => {
              actions.flushText();
              setTimeout(() => {
                const state = useStore.getState();
                const active = document.activeElement;
                if (
                  state.focused?.blockId === blockId &&
                  state.focused.origin === origin &&
                  !active?.closest('.cm-editor')
                ) {
                  state.setFocus(null);
                }
              }, 0);
            },
          }),
        ],
      }),
      parent: container,
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // ctx/variant are stable for the lifetime of a mounted block row
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockId]);

  // focus + cursor placement, re-applied whenever a new focus target is set
  useEffect(() => {
    const view = viewRef.current;
    if (!view || focused?.blockId !== blockId || focused.origin !== origin)
      return;
    const length = view.state.doc.length;
    const anchor =
      focused.cursor === 'start'
        ? 0
        : focused.cursor === 'end'
          ? length
          : Math.min(focused.cursor, length);
    view.focus();
    view.dispatch({ selection: { anchor } });
  }, [focused, blockId, origin]);

  return (
    <>
      <div
        ref={containerRef}
        className={cn(
          'w-full',
          variant === 'title' && 'text-lg font-semibold',
          className,
        )}
      />
      {variant === 'block' && (
        <MobileBlockToolbar
          canIndent={canIndent}
          canOutdent={canOutdent}
          onIndent={indent}
          onOutdent={outdent}
          onAddTodo={addTodo}
          onInsertPageRef={insertPageRef}
          onStartChat={startChat}
        />
      )}
    </>
  );
}

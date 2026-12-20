import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete';
import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import {
  findBlockReferences,
  findOpenBlockReference,
  formatBlockReference,
  plainText,
} from '@taproot/shared';
import { api } from '@/lib/api';
import { lookUpBlock } from '@/lib/blockRefs';
import { referencedText, resolveBlockText } from '@/lib/blockText';
import { useStore } from '@/store';

// ---------------------------------------------------------------------------
// ((block references)) in the block editor: completion after `((`, and each
// reference shown as its block's text — an atomic widget, so the cursor
// steps over it and Backspace deletes it whole.
// ---------------------------------------------------------------------------

const MAX_LABEL = 80;

const truncate = (text: string) =>
  text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL)}…` : text;

/** What a reference shows in the editor; null while the block isn't loaded. */
function referenceLabel(id: string): string | null {
  const text = resolveBlockText(id);
  if (text === undefined) return null;
  return truncate(plainText(text, resolveBlockText).trim() || 'empty block');
}

class BlockRefWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly label: string | null,
  ) {
    super();
  }

  override eq(other: BlockRefWidget) {
    return other.id === this.id && other.label === this.label;
  }

  toDOM() {
    const span = document.createElement('span');
    span.className = 'border-b border-link/50 text-foreground';
    if (this.label === null) span.classList.add('text-muted-foreground');
    span.textContent = this.label ?? formatBlockReference('…');
    span.title = formatBlockReference(this.id);
    return span;
  }
}

/** a referenced block arrived in the store or changed: rebuild the labels */
const refreshLabels = StateEffect.define<null>();

function buildDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const reference of findBlockReferences(state.doc.toString())) {
    builder.add(
      reference.from,
      reference.to,
      Decoration.replace({
        widget: new BlockRefWidget(reference.id, referenceLabel(reference.id)),
      }),
    );
  }
  return builder.finish();
}

const referenceDecorations = StateField.define<DecorationSet>({
  create: buildDecorations,
  update: (decorations, tr) =>
    tr.docChanged || tr.effects.some((effect) => effect.is(refreshLabels))
      ? buildDecorations(tr.state)
      : decorations,
  provide: (field) => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
});

const labelsOf = (state: EditorState) =>
  findBlockReferences(state.doc.toString())
    .map((reference) => referenceLabel(reference.id))
    .join('\u0000');

/** fetch the referenced blocks the store lacks; their arrival refreshes */
function lookUpMissing(state: EditorState) {
  for (const reference of findBlockReferences(state.doc.toString()))
    if (resolveBlockText(reference.id) === undefined)
      void lookUpBlock(reference.id);
}

/**
 * Keeps the labels current: fetches referenced blocks the store lacks, and
 * refreshes when a referenced block arrives or its text changes.
 */
const labelSync = ViewPlugin.fromClass(
  class {
    private labels: string;
    private destroyed = false;
    private readonly unsubscribe: () => void;

    constructor(view: EditorView) {
      this.labels = labelsOf(view.state);
      lookUpMissing(view.state);
      this.unsubscribe = useStore.subscribe((state, previous) => {
        if (state.blocks === previous.blocks) return;
        // the store also changes mid-dispatch (typing): refresh after it
        queueMicrotask(() => {
          if (this.destroyed || labelsOf(view.state) === this.labels) return;
          view.dispatch({ effects: refreshLabels.of(null) });
        });
      });
    }

    update(update: ViewUpdate) {
      this.labels = labelsOf(update.state);
      if (update.docChanged) lookUpMissing(update.state);
    }

    destroy() {
      this.destroyed = true;
      this.unsubscribe();
    }
  },
);

export const blockReferences = [referenceDecorations, labelSync];

/**
 * Completion for `((query`: text blocks matching the query, most recently
 * edited first, the editing block itself excluded. Online only.
 */
export function makeBlockReferenceCompletionSource(blockId: string) {
  return async (
    context: CompletionContext,
  ): Promise<CompletionResult | null> => {
    const open = findOpenBlockReference(
      context.state.doc.toString(),
      context.pos,
    );
    if (!open || open.query.trim() === '') return null;
    const controller = new AbortController();
    context.addEventListener('abort', () => controller.abort(), {
      onDocChange: true,
    });
    let results;
    try {
      ({ results } = await api.searchBlocks(open.query, controller.signal));
    } catch {
      return null;
    }
    const options = results
      .filter(({ block }) => block.id !== blockId)
      .map(({ block, page }): Completion => ({
        label: truncate(plainText(referencedText(block), resolveBlockText)),
        detail: page.title,
        apply: (view, _completion, from, to) => {
          // the label renders right away, without a lookup
          const store = useStore.getState();
          if (!store.blocks[block.id]) store.mergeBlocks([block]);
          const closing = view.state.sliceDoc(to, to + 2) === '))' ? 2 : 0;
          const insert = formatBlockReference(block.id);
          view.dispatch({
            changes: { from: from - 2, to: to + closing, insert },
            selection: { anchor: from - 2 + insert.length },
            userEvent: 'input.complete',
          });
        },
      }));
    if (options.length === 0) return null;
    return { from: open.from, options, filter: false };
  };
}

import { EditorView } from '@codemirror/view';
import { useHotkey } from '@tanstack/react-hotkeys';
import { FileText, Focus, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useLocation } from 'wouter';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { api } from '@/lib/api';
import {
  setPaletteOpen,
  usePaletteActionGroup,
  usePaletteOpen,
  type PaletteAction,
} from '@/lib/palette';
import { useStore, type FocusTarget } from '@/store';

/** the block being edited, with the editor's actual cursor */
function editedBlock(): FocusTarget | null {
  const { focused } = useStore.getState();
  if (!focused) return null;
  const active = document.activeElement;
  const view =
    active instanceof HTMLElement ? EditorView.findFromDOM(active) : null;
  return view
    ? { ...focused, cursor: view.state.selection.main.head }
    : focused;
}

/**
 * Mod+K: zooming into the block being edited (opening the palette ends the
 * edit, so it is noted on Mod+K, and closing the palette without a pick
 * resumes it at the same cursor), the current view's actions
 * (usePaletteActions), then the page search, which also creates a page by the
 * typed title.
 */
export function CommandPalette() {
  const open = usePaletteOpen();
  const [query, setQuery] = useState('');
  const pages = useStore((s) => s.pages);
  const group = usePaletteActionGroup();
  const [location, navigate] = useLocation();
  const [edited, setEdited] = useState<FocusTarget | null>(null);
  const editedId = edited?.blockId ?? null;
  // a pick decides focus itself (Rename focuses the title, a page opens), so
  // closing must not hand it back to where it was before the palette
  const picked = useRef(false);

  useHotkey('Mod+K', () => {
    setQuery('');
    if (!open) setEdited(editedBlock());
    setPaletteOpen(!open);
  });

  const onOpenChange = (next: boolean) => {
    setPaletteOpen(next);
    if (!next) setQuery('');
  };

  const go = (path: string) => {
    picked.current = true;
    onOpenChange(false);
    navigate(path);
  };

  const run = (action: PaletteAction) => {
    picked.current = true;
    onOpenChange(false);
    action.run();
  };

  const createAndGo = async () => {
    const page = await api.pageByTitle(query.trim());
    go(`/p/${page.id}`);
  };

  // already zoomed into it: nothing to focus on
  const zoomId =
    editedId !== null && location !== `/b/${editedId}` ? editedId : null;

  const trimmed = query.trim();
  const showCreate =
    trimmed !== '' &&
    !pages.some((p) => p.title.toLowerCase() === trimmed.toLowerCase());

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={(event) => {
        if (picked.current) event.preventDefault();
        else if (edited && useStore.getState().blocks[edited.blockId]) {
          // the editor unmounted when the palette took focus: remount it
          event.preventDefault();
          useStore.getState().setFocus(edited);
        }
        picked.current = false;
        setEdited(null);
      }}
      title="Search pages"
      description="Run an action for this view, or search pages by title or create a new one"
      showCloseButton={false}
      // pin near the top so the dialog doesn't jump as the list filters
      className="top-[20%] translate-y-0"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={group ? 'Search actions and pages…' : 'Search pages…'}
      />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        {zoomId !== null && (
          <CommandGroup heading="Block">
            <CommandItem
              value="action:focus-block"
              keywords={['Focus on block', 'zoom']}
              onSelect={() => go(`/b/${zoomId}`)}
            >
              <Focus className="text-muted-foreground" />
              <span className="truncate">Focus on block</span>
            </CommandItem>
          </CommandGroup>
        )}
        {group && (
          <CommandGroup heading={group.heading}>
            {group.actions.map((action) => (
              <CommandItem
                key={action.id}
                value={`action:${action.id}`}
                keywords={[action.label]}
                onSelect={() => run(action)}
              >
                <action.icon className="text-muted-foreground" />
                <span className="truncate">{action.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading={group || zoomId !== null ? 'Pages' : undefined}>
          {pages.map((page) => (
            <CommandItem
              key={page.id}
              value={page.title}
              onSelect={() => go(`/p/${page.id}`)}
            >
              <FileText className="text-muted-foreground" />
              <span className="truncate">{page.title}</span>
            </CommandItem>
          ))}
          {showCreate && (
            <CommandItem
              forceMount
              value={`create:${trimmed}`}
              onSelect={() => void createAndGo()}
            >
              <Plus className="text-muted-foreground" />
              <span className="truncate">Create page “{trimmed}”</span>
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

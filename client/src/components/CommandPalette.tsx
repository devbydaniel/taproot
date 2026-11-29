import { useHotkey } from '@tanstack/react-hotkeys';
import { FileText, Plus } from 'lucide-react';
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
import { useStore } from '@/store';

/**
 * Mod+K: the current view's actions (usePaletteActions) on top, then the
 * page search, which also creates a page by the typed title.
 */
export function CommandPalette() {
  const open = usePaletteOpen();
  const [query, setQuery] = useState('');
  const pages = useStore((s) => s.pages);
  const group = usePaletteActionGroup();
  const [, navigate] = useLocation();
  // an action that ran decides focus itself (Rename focuses the title), so
  // closing must not hand it back to where it was before the palette
  const ranAction = useRef(false);

  useHotkey('Mod+K', () => {
    setQuery('');
    setPaletteOpen(!open);
  });

  const onOpenChange = (next: boolean) => {
    setPaletteOpen(next);
    if (!next) setQuery('');
  };

  const go = (id: string) => {
    onOpenChange(false);
    navigate(`/p/${id}`);
  };

  const run = (action: PaletteAction) => {
    ranAction.current = true;
    onOpenChange(false);
    action.run();
  };

  const createAndGo = async () => {
    const page = await api.pageByTitle(query.trim());
    go(page.id);
  };

  const trimmed = query.trim();
  const showCreate =
    trimmed !== '' &&
    !pages.some((p) => p.title.toLowerCase() === trimmed.toLowerCase());

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={(event) => {
        if (ranAction.current) event.preventDefault();
        ranAction.current = false;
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
        <CommandGroup heading={group ? 'Pages' : undefined}>
          {pages.map((page) => (
            <CommandItem
              key={page.id}
              value={page.title}
              onSelect={() => go(page.id)}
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

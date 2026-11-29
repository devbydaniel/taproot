import type { LucideIcon } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';

// module-scope open state so the header search button and the palette itself
// can share it without prop-drilling through the route tree (mirrors theme.ts)
let open = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function setPaletteOpen(next: boolean): void {
  open = next;
  notify();
}

export function openPalette(): void {
  setPaletteOpen(true);
}

export function usePaletteOpen(): boolean {
  return useSyncExternalStore(subscribe, () => open);
}

/** A command the current view offers in the palette, above the page search. */
export interface PaletteAction {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
}

export interface PaletteActionGroup {
  heading: string;
  actions: PaletteAction[];
}

// the main view's actions; one view at a time, the last one mounted wins
let actionGroup: PaletteActionGroup | null = null;

/**
 * Offer `actions` in the palette while the calling view is mounted; null
 * offers none. Pass a memoized list: every new one re-registers.
 */
export function usePaletteActions(
  heading: string,
  actions: PaletteAction[] | null,
): void {
  useEffect(() => {
    if (!actions) return;
    const group = { heading, actions };
    actionGroup = group;
    notify();
    return () => {
      if (actionGroup !== group) return;
      actionGroup = null;
      notify();
    };
  }, [heading, actions]);
}

export function usePaletteActionGroup(): PaletteActionGroup | null {
  return useSyncExternalStore(subscribe, () => actionGroup);
}

import { createContext, useContext } from 'react';

/** What a page may ask of the shell around it. Provided by AppShell. */
export interface LayoutState {
  /** True while the app navigation is folded to the icon rail. */
  navCollapsed: boolean;
  /** Folds or unfolds the rail and remembers that as the user's own choice. */
  toggleNav: () => void;
  /**
   * Folds the rail for the time being (Review does this while a record is open). Passing
   * false brings back the user's own choice; it never overwrites that choice.
   */
  setNavAutoCollapsed: (on: boolean) => void;
}

export const LayoutContext = createContext<LayoutState | null>(null);

export function useLayout(): LayoutState {
  const ctx = useContext(LayoutContext);
  if (!ctx) throw new Error('useLayout must be used inside AppShell');
  return ctx;
}

/** localStorage key of the user's own rail choice ("1" folded, "0" open). */
export const NAV_COLLAPSED_KEY = 'tce.nav.collapsed';
/** The key that folds and unfolds the rail anywhere in the app. */
export const NAV_TOGGLE_KEY = '[';

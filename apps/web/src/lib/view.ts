import { create } from 'zustand';
import type { PanelId } from '@boxwright/geometry';

/**
 * Display settings of the 3D view (DESIGN.md, section 10.3). Kept apart from the
 * project: they never trigger a recalculation, and survive any recalculation
 * because they are keyed by stable panel ids.
 */
interface ViewState {
  transparent: PanelId[];
  hidden: PanelId[];
  isolated: PanelId | undefined;
  exploded: boolean;
  dimensions: boolean;
  toggleTransparent: (id: PanelId) => void;
  hide: (id: PanelId) => void;
  isolate: (id: PanelId) => void;
  showAll: () => void;
  setExploded: (v: boolean) => void;
  setDimensions: (v: boolean) => void;
}

export const useView = create<ViewState>((set) => ({
  transparent: [],
  hidden: [],
  isolated: undefined,
  exploded: false,
  dimensions: true,
  toggleTransparent: (id) =>
    set((s) => ({
      transparent: s.transparent.includes(id)
        ? s.transparent.filter((x) => x !== id)
        : [...s.transparent, id],
    })),
  hide: (id) => set((s) => ({ hidden: [...new Set([...s.hidden, id])] })),
  isolate: (id) => set({ isolated: id }),
  showAll: () => set({ transparent: [], hidden: [], isolated: undefined }),
  setExploded: (exploded) => set({ exploded }),
  setDimensions: (dimensions) => set({ dimensions }),
}));

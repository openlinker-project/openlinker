/**
 * Where the box column renders (#4355)
 *
 * The station's right column belongs to the page, but its content is the open
 * parcel's, which the parcel pane owns. The page publishes the column element
 * here and the pane portals into it, so the parcel subtree never moves (scans
 * and the idle lock survive) while the box appears in its own column. `null`
 * (no page, or a layout without a column) keeps the box inline in the pane.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { createContext, useContext } from 'react';

export const BenchBoxSlotContext = createContext<HTMLElement | null>(null);

export function useBenchBoxSlot(): HTMLElement | null {
  return useContext(BenchBoxSlotContext);
}

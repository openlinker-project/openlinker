/**
 * Packing rules icons
 *
 * The handful of 14-15px line glyphs the page uses (lock, saved tick, flow
 * steps, warning), drawn like the rest of the app's inline icons: stroke only,
 * `currentColor`, hidden from assistive tech because every one sits beside text.
 *
 * @module features/packing-rules/components
 */
import type { ReactElement, ReactNode } from 'react';

function Glyph({ size, children }: { size: number; children: ReactNode }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export type PackingGlyphName = 'back' | 'check' | 'lock' | 'box' | 'scan' | 'flag' | 'alert' | 'chevron';

const PATHS: Record<PackingGlyphName, ReactNode> = {
  back: <path d="M14.5 5.5 8 12l6.5 6.5M8.5 12H20" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  check: <path d="m5 12 5 5 9-10" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  box: (
    <>
      <path d="M21 8 12 3 3 8v8l9 5 9-5z" />
      <path d="m3 8 9 5 9-5M12 13v8" />
    </>
  ),
  scan: (
    <>
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <path d="M7 12h10" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4" />
      <path d="M5 4h13l-2 4 2 4H5" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3 2 20h20z" />
      <path d="M12 10v5M12 18h.01" />
    </>
  ),
};

export function PackingGlyph({ name, size = 14 }: { name: PackingGlyphName; size?: number }): ReactElement {
  return <Glyph size={size}>{PATHS[name]}</Glyph>;
}

/**
 * Sales document glyphs
 *
 * The icons the sales-documents-per-channel screens draw (#4437). They sit on a 24 px grid with a
 * 1.7 stroke, the weight the approved design uses, so they read heavier than the 16 px set in
 * `shared/ui/icons.tsx`; that is why they live here and not there. Decorative: the element holding
 * one carries the accessible name.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement, ReactNode } from 'react';

export interface SalesDocumentGlyphProps {
  size?: number;
  className?: string;
}

function glyph(paths: ReactNode, defaultSize = 20): (props: SalesDocumentGlyphProps) => ReactElement {
  return function Glyph({ size = defaultSize, className }: SalesDocumentGlyphProps): ReactElement {
    return (
      <svg
        className={className}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {paths}
      </svg>
    );
  };
}

/** Every country that has no settings of its own. */
export const RestOfWorldGlyph = glyph(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17" />
    <path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z" />
  </>,
  16
);

export const WarningGlyph = glyph(
  <>
    <path d="M12 4 21 19.5H3z" />
    <path d="M12 10v4.5M12 17.4v.1" />
  </>,
  16
);

export const ReceiptGlyph = glyph(
  <>
    <path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z" />
    <path d="M9 8h6M9 11.5h6M9 15h3.5" />
  </>,
  16
);

export const InvoiceGlyph = glyph(
  <>
    <path d="M5 4h14v12l-4 4H5z" />
    <path d="M15 20v-4h4M8.5 9h7M8.5 12.5h4" />
  </>
);

export const PauseGlyph = glyph(<path d="M9 5v14M15 5v14" />);
/** Any channel: the stand-in logo where a rule names no connection. */
export const LayersGlyph = glyph(
  <>
    <path d="M12 4 3.5 8.5 12 13l8.5-4.5z" />
    <path d="M3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5" />
  </>
);
export const SearchGlyph = glyph(
  <>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </>
);
export const ChevronGlyph = glyph(<path d="M9 6l6 6-6 6" />);
export const CloseGlyph = glyph(<path d="M6 6l12 12M18 6 6 18" />);
export const CheckGlyph = glyph(<path d="M5 12.6l4.2 4.2L19 7.2" />);
export const MoreGlyph = glyph(
  <>
    <circle cx="6" cy="12" r="1.3" />
    <circle cx="12" cy="12" r="1.3" />
    <circle cx="18" cy="12" r="1.3" />
  </>
);
export const PlusGlyph = glyph(<path d="M12 5v14M5 12h14" />);
export const LockGlyph = glyph(
  <>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </>
);
export const BackGlyph = glyph(<path d="M14.5 5.5 8 12l6.5 6.5M8.5 12H20" />);
export const SlidersGlyph = glyph(<path d="M5 6h6M15 6h4M5 12h2M11 12h8M5 18h9M18 18h1" />);
export const InfoGlyph = glyph(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 8v.1" />
  </>
);
export const ClockGlyph = glyph(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>
);

/**
 * CodeTile
 *
 * A country drawn as its ISO code in a tile, or the globe for the rest of the world. The name sits
 * beside it in text, so the tile is decorative.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { RestOfWorldGlyph } from './sales-document-glyphs';

export interface CodeTileProps {
  /** ISO 3166-1 alpha-2; ignored when `world` is set. */
  code?: string;
  world?: boolean;
}

export function CodeTile({ code, world }: CodeTileProps): ReactElement {
  return (
    <span className={['sd-ccode', world ? 'sd-ccode--world' : ''].filter(Boolean).join(' ')} aria-hidden="true">
      {world ? <RestOfWorldGlyph size={16} /> : code}
    </span>
  );
}

/**
 * ConnectionLogo / ConnectionName
 *
 * A connection drawn as its coloured tile, and as tile plus name plus platform. Channels and the
 * connections that issue documents are both connections, so one component serves both (#4437).
 * `connection={null}` draws the "any channel" tile a rule with no channel condition uses.
 *
 * @module features/sales-documents/components
 */
import type { CSSProperties, ReactElement } from 'react';
import { connectionMark, type SalesDocumentConnectionRef } from '../lib/connection-mark';
import { LayersGlyph } from './sales-document-glyphs';

export interface ConnectionLogoProps {
  connection: SalesDocumentConnectionRef | null;
  size?: number;
  /** Greyed out: the connection is disabled or deleted. */
  off?: boolean;
  className?: string;
}

export function ConnectionLogo({ connection, size = 28, off, className }: ConnectionLogoProps): ReactElement {
  if (!connection) {
    return (
      <span
        className={['sd-logo sd-logo--any', className].filter(Boolean).join(' ')}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <LayersGlyph size={Math.round(size * 0.58)} />
      </span>
    );
  }
  const { color, mark } = connectionMark(connection.platformType, connection.platformLabel);
  // Two-letter marks (inFakt's "iF") need a smaller face to fit the same tile.
  const style = {
    width: size,
    height: size,
    '--c': color,
    fontSize: size * (mark.length > 1 ? 0.36 : 0.5),
  } as CSSProperties;
  return (
    <span
      className={['sd-logo', off ? 'is-off' : '', className].filter(Boolean).join(' ')}
      style={style}
      aria-hidden="true"
    >
      {mark}
    </span>
  );
}

export interface ConnectionNameProps {
  connection: SalesDocumentConnectionRef;
  /** Smaller tile and no platform text, for dense rows. */
  small?: boolean;
  off?: boolean;
}

export function ConnectionName({ connection, small, off }: ConnectionNameProps): ReactElement {
  return (
    <span className={['sd-conn', small ? 'sd-conn--sm' : ''].filter(Boolean).join(' ')} title={connection.platformLabel}>
      <ConnectionLogo connection={connection} size={small ? 18 : 22} off={off} />
      <b>{connection.name}</b>
      {small ? null : <span>{connection.platformLabel}</span>}
    </span>
  );
}

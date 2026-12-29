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
  /** An issuer (wystawca): drawn as a circle, a channel as a rounded square. */
  prov?: boolean;
  className?: string;
}

/** The letter never drops below 11 px, so it stays readable at the smallest tile. */
const MIN_MARK_PX = 11;

export function ConnectionLogo({ connection, size = 28, off, prov, className }: ConnectionLogoProps): ReactElement {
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
    fontSize: Math.max(MIN_MARK_PX, Math.round(size * (mark.length > 1 ? 0.42 : 0.55))),
  } as CSSProperties;
  return (
    <span
      className={['sd-logo', prov ? 'sd-logo--prov' : '', off ? 'is-off' : '', className].filter(Boolean).join(' ')}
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
  /** An issuer, drawn as a circle. */
  prov?: boolean;
}

export function ConnectionName({ connection, small, off, prov }: ConnectionNameProps): ReactElement {
  return (
    <span className={['sd-conn', small ? 'sd-conn--sm' : ''].filter(Boolean).join(' ')} title={connection.platformLabel}>
      <ConnectionLogo connection={connection} size={small ? 20 : 24} off={off} prov={prov} />
      <b title={connection.name}>{connection.name}</b>
      {small ? null : <span>{connection.platformLabel}</span>}
    </span>
  );
}

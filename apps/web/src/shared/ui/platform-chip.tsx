/**
 * PlatformChip
 *
 * A connection shown as a static pill: a dot in the platform's hue, then the
 * connection's name. It is the face of `ConnectionChip` without the link and the
 * slide-out, for places that name a connection but have nothing to navigate to
 * (a card fact, a bench head). It shares the chip's CSS and its `data-channel`
 * hue map, so the two cannot drift; a platform with no hue draws the neutral dot.
 *
 * @module shared/ui
 */
import type { ReactElement } from 'react';

export interface PlatformChipProps {
  /** The platform type; drives the dot's hue through `data-channel`. */
  platform: string | null | undefined;
  /** The connection's name, as the operator typed it. */
  name: string;
  /** The integration's own label, shown in the tooltip: "name - platform". */
  platformLabel?: string | null;
  className?: string;
}

export function PlatformChip({
  platform,
  name,
  platformLabel,
  className = '',
}: PlatformChipProps): ReactElement {
  const title = platformLabel ? `${name} - ${platformLabel}` : name;
  return (
    <span
      className={['connection-chip', 'connection-chip--static', className].filter(Boolean).join(' ')}
      data-channel={platform ?? undefined}
      title={title}
    >
      <span className="connection-chip__face">
        <span className="connection-chip__dot" aria-hidden="true" />
        <span className="connection-chip__label">{name}</span>
      </span>
    </span>
  );
}

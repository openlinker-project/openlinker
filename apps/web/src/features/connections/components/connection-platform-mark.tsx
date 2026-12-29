/**
 * Connection platform mark
 *
 * The platform tile used beside a connection's name on its detail and edit
 * pages: the platform's own hue where it has one, otherwise a neutral tile.
 * Decorative only; the platform is always named in text next to it.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';

/** Platforms with a hue of their own; the rest get a neutral tile. */
const KNOWN_HUES = new Set(['allegro', 'prestashop', 'erli', 'woocommerce', 'amazon', 'shopify']);

function initials(label: string): string {
  const words = label.split(/[\s-]+/).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => w[0]) : [label.slice(0, 2)];
  return letters.join('').toUpperCase();
}

export function ConnectionPlatformMark({
  platformType,
  label,
  size = 'md',
}: {
  platformType: string;
  label: string;
  size?: 'sm' | 'md' | 'lg';
}): ReactElement {
  const className = ['settings-page__mark', size === 'md' ? '' : `settings-page__mark--${size}`]
    .filter(Boolean)
    .join(' ');
  return (
    <span
      className={className}
      data-channel={KNOWN_HUES.has(platformType) ? platformType : undefined}
      aria-hidden="true"
    >
      {/* The header tile reads as a logo: one letter, not an abbreviation. */}
      {size === 'lg' ? initials(label).slice(0, 1) : initials(label)}
    </span>
  );
}

/**
 * Nav icons
 *
 * Line icons for the top-level sidebar entries (#4551). Drawn on a 24-unit
 * grid at a 1.75 stroke, unlike the 16-grid `@openlinker/ui` glyphs, because
 * they sit next to 13 px labels and need the extra detail to stay apart at a
 * glance. Decorative: the row's label carries the name, so every icon is
 * `aria-hidden`.
 *
 * @module app
 */
import type { ReactElement } from 'react';

const PATHS = {
  home: 'M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z',
  orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  returns: 'M9 14l-4-4 4-4M5 10h9a5 5 0 0 1 0 10h-3',
  customers:
    'M9 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19.5c.6-3 2.8-5 5.5-5s4.9 2 5.5 5zM15.5 5.2a2.6 2.6 0 0 1 0 5.1M17 13.6c1.9.5 3.2 2.3 3.5 4.9',
  docs: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  products: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  offers: 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01',
  promo:
    'M6 18L18 6M7.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM16.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  fulfil: 'M9 4h6v3H9zM7 5.5H5V21h14V5.5h-2M8.5 14l2.5 2.5 4.5-5',
  pack: 'M4 8h16v12H4zM4 8l2-4h12l2 4M10 8v4h4V8',
  ship: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  movements: 'M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4',
  analytics: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  automation: 'M13 3L5 14h6l-1 7 8-11h-6z',
  connections: 'M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5',
  system: 'M3 12h4l2-6 4 12 2-6h6',
  settings:
    'M9.3 5.6 L10.0 3.0 L14.0 3.0 L14.7 5.6 L14.6 5.5 L16.9 4.2 L19.8 7.1 L18.5 9.4 L18.4 9.3 L21.0 10.0 L21.0 14.0 L18.4 14.7 L18.5 14.6 L19.8 16.9 L16.9 19.8 L14.6 18.5 L14.7 18.4 L14.0 21.0 L10.0 21.0 L9.3 18.4 L9.4 18.5 L7.1 19.8 L4.2 16.9 L5.5 14.6 L5.6 14.7 L3.0 14.0 L3.0 10.0 L5.6 9.3 L5.5 9.4 L4.2 7.1 L7.1 4.2 L9.4 5.5z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01',
  company:
    'M5 20.5V5a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 15 5v15.5M15 10h2.5A1.5 1.5 0 0 1 19 11.5v9M3 20.5h18M8.5 8h3M8.5 12h3M8.5 16h3',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
} as const;

export type NavIconName = keyof typeof PATHS;

export function NavIcon({
  name,
  filled = false,
}: {
  name: NavIconName;
  filled?: boolean;
}): ReactElement {
  return (
    <svg
      className="shell-nav__icon"
      data-icon={name}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={PATHS[name]}
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

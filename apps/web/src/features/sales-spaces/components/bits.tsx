/** Small parts of the connections page. @module features/sales-spaces/components */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { usePlatforms } from '../../../shared/plugins';

export const cx = (...names: (string | false | undefined | null)[]): string =>
  names.filter(Boolean).join(' ');

export function PlatformMark({
  platformType,
  big,
}: {
  platformType: string;
  big?: boolean;
}): ReactElement {
  const platform = usePlatforms().find((p) => p.platformType === platformType);
  return (
    <span className={cx('c-mark', big && 'c-mark--big')} data-p={platformType} aria-hidden="true">
      {platform?.setupCard?.tile?.code ?? platformType.slice(0, 2).toUpperCase()}
    </span>
  );
}

const Logo = (): ReactElement => (
  <svg className="c-logo" viewBox="85 65 330 370" aria-hidden="true">
    <g transform="translate(250 250) rotate(-30)">
      <rect
        x="-72"
        y="-160"
        width="144"
        height="320"
        rx="72"
        fill="none"
        stroke="currentColor"
        strokeWidth="42"
      />
    </g>
    <rect x="105" y="232" width="290" height="36" rx="18" fill="currentColor" />
  </svg>
);

/** OpenLinker itself, in the middle of the map and of the list. */
export function OpenLinkerSign(): ReactElement {
  return (
    <>
      <Logo />
      <b>{useMessages('app').brand.name}</b>
    </>
  );
}

export const reducedMotion = (): boolean =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export const Tick = (): ReactElement => (
  <svg className="c-tick" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" pathLength={1} />
  </svg>
);

/** Brings the guide back into sight, only when it is out of it. */
export function show(selector = '.g-box'): void {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  if (!box) return;
  const phone = window.innerWidth <= 900;
  const out = phone
    ? Math.abs(box.top - 72) > 8
    : box.top < 64 || box.top > window.innerHeight * 0.55;
  if (!out) return;
  window.scrollBy?.({
    top: box.top - (phone ? 72 : 84),
    behavior: reducedMotion() ? 'auto' : 'smooth',
  });
}

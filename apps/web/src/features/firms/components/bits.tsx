/** Small parts of the connections page. @module features/firms/components */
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

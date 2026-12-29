/**
 * LastVisitedPathProvider
 *
 * Remembers the last pathname the operator visited outside the paths it is told
 * to ignore (the Help page itself), so the Help page knows which page it was
 * opened from.
 *
 * @module app/providers
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { LastVisitedPathContext } from '../../shared/lib/last-visited-path';

export function LastVisitedPathProvider({
  ignore,
  children,
}: {
  /** A pathname that is never recorded. */
  ignore: string;
  children: ReactNode;
}): ReactElement {
  const { pathname } = useLocation();
  const [last, setLast] = useState<string | null>(null);
  // Recorded after render, so the ignored page still reads the page before it.
  useEffect(() => {
    if (pathname !== ignore) setLast(pathname);
  }, [pathname, ignore]);
  return <LastVisitedPathContext.Provider value={last}>{children}</LastVisitedPathContext.Provider>;
}

/**
 * TimeDisplay Component
 *
 * Renders a timestamp as a semantic <time> element using shared date formatters.
 * Wrapping dates in <time> improves accessibility (screen readers) and SEO.
 *
 * @module apps/web/src/shared/ui
 */

import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { useUiFormat } from '../../labels/ui-labels';

interface TimeDisplayProps extends Omit<ComponentPropsWithoutRef<'time'>, 'dateTime' | 'children'> {
  iso: string;
  format?: 'date' | 'datetime' | 'relative' | 'time';
}

export const TimeDisplay = forwardRef<HTMLTimeElement, TimeDisplayProps>(
  function TimeDisplay({ iso, format = 'datetime', className = '', ...props }, ref) {
    const formatters = useUiFormat();
    const label =
      format === 'relative' ? formatters.relativeTime(iso) :
      format === 'date'     ? formatters.date(iso) :
      format === 'time'     ? formatters.time(iso) :
                              formatters.dateTime(iso);

    return (
      <time ref={ref} {...props} dateTime={iso} className={className}>
        {label}
      </time>
    );
  },
);

/**
 * StatusCard
 *
 * The shell the label card and the sales document card share. `panel` is the
 * order-detail card (icon tile, title, toned badge); `compact` is the bench card
 * (icon and title on one line, a slot for a connection chip, then a meta line
 * and a state line). Both only lay content out: the caller owns every word.
 *
 * `StatusCardBadge` is the toned pill the panel head carries. It is its own
 * element rather than `StatusBadge` because the card badge is a 24 px pill with
 * a solid dot, a different shape from the table badge.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';

export type StatusCardTone = 'ok' | 'wait' | 'warn' | 'err' | 'off';

export interface StatusCardBadgeProps {
  tone: StatusCardTone;
  pulse?: boolean;
  children: ReactNode;
  'data-testid'?: string;
}

export function StatusCardBadge({
  tone,
  pulse = false,
  children,
  'data-testid': dataTestId,
}: StatusCardBadgeProps): ReactElement {
  const classes = ['status-card__badge', `status-card__badge--${tone}`, pulse ? 'is-pulse' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} data-testid={dataTestId}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}

export interface StatusCardProps {
  variant?: 'panel' | 'compact';
  icon: ReactNode;
  title: ReactNode;
  /** Panel: the toned badge. Compact: a connection chip. */
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
  'data-testid'?: string;
}

export function StatusCard({
  variant = 'panel',
  icon,
  title,
  aside,
  children,
  className = '',
  'data-testid': dataTestId,
}: StatusCardProps): ReactElement {
  const classes = ['status-card', `status-card--${variant}`, className].filter(Boolean).join(' ');
  return (
    <article className={classes} data-testid={dataTestId}>
      <header className="status-card__head">
        <span className="status-card__ico">{icon}</span>
        {variant === 'panel' ? <h3>{title}</h3> : <b>{title}</b>}
        {aside}
      </header>
      {children}
    </article>
  );
}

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
  /** Panel only: a sentence under the title, kept out of the heading. */
  description?: ReactNode;
  /** Panel only: tints the icon tile. */
  iconTone?: 'warn';
  /** Panel only: the body runs edge to edge (a list of rows); each row brings its own padding. */
  flush?: boolean;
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
  description,
  iconTone,
  flush = false,
  aside,
  children,
  className = '',
  'data-testid': dataTestId,
}: StatusCardProps): ReactElement {
  const classes = [
    'status-card',
    `status-card--${variant}`,
    flush ? 'status-card--flush' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const heading = variant === 'panel' ? <h3>{title}</h3> : <b>{title}</b>;
  return (
    <article className={classes} data-testid={dataTestId}>
      <header className="status-card__head">
        <span className={iconTone ? `status-card__ico status-card__ico--${iconTone}` : 'status-card__ico'}>
          {icon}
        </span>
        {description ? (
          <div className="status-card__text">
            {heading}
            <p>{description}</p>
          </div>
        ) : (
          heading
        )}
        {aside}
      </header>
      {children}
    </article>
  );
}

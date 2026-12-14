/**
 * Start page tile frame (#4553)
 *
 * The card every Start area uses: a linked title, and a body that is replaced
 * by a skeleton while loading and by an error with retry when a read failed,
 * so a failed read never renders as a zero.
 *
 * @module pages/start
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@openlinker/ui';
import type { Connection } from '../../features/connections';
import { useMessages } from '../../shared/i18n';

export type TileState = 'loading' | 'error' | 'ready';

/** One query's tile state; `isPending` covers a disabled query too, which a tile never renders. */
export function tileState(...queries: ReadonlyArray<{ isError: boolean; isPending: boolean }>): TileState {
  if (queries.some((q) => q.isError)) return 'error';
  if (queries.some((q) => q.isPending)) return 'loading';
  return 'ready';
}

interface TileProps {
  className: string;
  title: string;
  titleTo: string;
  headingId: string;
  state: TileState;
  onRetry: () => void;
  aside?: ReactNode;
  children?: ReactNode;
}

/** A card with a linked title; the body is replaced by a skeleton or an error with retry. */
export function StartTile({ className, title, titleTo, headingId, state, onRetry, aside, children }: TileProps): ReactElement {
  const copy = useMessages('start').tile;
  return (
    <section className={`start-card ${className}`} aria-labelledby={headingId} aria-busy={state === 'loading' || undefined}>
      <div className="start-card__head">
        <h2 className="start-card__title">
          <Link id={headingId} to={titleTo} className="start-card__title-link">
            {title}
          </Link>
        </h2>
        {state === 'ready' ? aside : null}
      </div>
      {state === 'loading' ? (
        <div className="start-skeleton" role="status" aria-label={copy.loading}>
          <span className="start-skeleton__line start-skeleton__line--wide" />
          <span className="start-skeleton__line" />
          <span className="start-skeleton__line start-skeleton__line--short" />
        </div>
      ) : state === 'error' ? (
        <div className="start-card__error" role="alert">
          <span>{copy.error}</span>
          <Button tone="secondary" className="button--sm" onClick={onRetry}>
            {copy.retry}
          </Button>
        </div>
      ) : (
        children
      )}
    </section>
  );
}

/** Connections still in use: an archived one says nothing about this install. */
export function liveConnections(connections: readonly Connection[]): Connection[] {
  return connections.filter((connection) => connection.status !== 'archived');
}

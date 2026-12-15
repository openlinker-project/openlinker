/**
 * Start page tile frame (#4553)
 *
 * The card every Start area uses: a linked title, and a body that is replaced
 * by a skeleton while loading and by an error with retry when a read failed,
 * so a failed read never renders as a zero. A 403 is a fact about the role and
 * gets no retry (the `QueryErrorState` rule): the same read is refused every time.
 *
 * @module pages/start
 */
import { useRef, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@openlinker/ui';
import type { Connection } from '../../features/connections';
import { isAccessDeniedError } from '../../shared/api/access-denied-error';
import { useMessages } from '../../shared/i18n';

export type TileState = 'loading' | 'error' | 'denied' | 'ready';

interface TileQuery {
  isError: boolean;
  isPending: boolean;
  error?: unknown;
}

/** One query's tile state; `isPending` covers a disabled query too, which a tile never renders. */
export function tileState(...queries: readonly TileQuery[]): TileState {
  const failed = queries.filter((q) => q.isError);
  if (failed.length > 0) return failed.every((q) => isAccessDeniedError(q.error)) ? 'denied' : 'error';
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
  const headingRef = useRef<HTMLAnchorElement>(null);
  return (
    <section className={`start-card ${className}`} aria-labelledby={headingId} aria-busy={state === 'loading' || undefined}>
      <div className="start-card__head">
        <h2 className="start-card__title">
          <Link ref={headingRef} id={headingId} to={titleTo} className="start-card__title-link">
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
      ) : state === 'denied' ? (
        <p className="start-quiet start-card__line">{copy.denied}</p>
      ) : state === 'error' ? (
        <div className="start-card__error" role="alert">
          <span>{copy.error}</span>
          <Button
            tone="secondary"
            className="button--sm"
            onClick={() => {
              // The retry unmounts this button; keep focus in the tile instead of dropping it to <body>.
              headingRef.current?.focus();
              onRetry();
            }}
          >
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

/** A connection that needs the operator to sign in again before it works. */
export function isBrokenConnection(connection: Connection): boolean {
  return connection.status === 'needs_reauth' || connection.status === 'error';
}

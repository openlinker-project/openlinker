/**
 * Archived Connections
 *
 * What `?status=archived` shows. Archived connections belong to no way, so they
 * are only named here and can be brought back. A link under the firms leads here.
 *
 * @module features/firms/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, EmptyState, ErrorState, LoadingState } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { RestoreConnectionButton, useConnectionsQuery } from '../../connections';
import { PlatformMark } from './bits';

interface ArchivedConnectionsProps {
  platformType: string | undefined;
  canWrite: boolean;
}

export function ArchivedConnections({
  platformType,
  canWrite,
}: ArchivedConnectionsProps): ReactElement {
  const copy = useMessages('connections').connectionsListPage;
  const { common } = useMessages('ui');
  const query = useConnectionsQuery({ status: 'archived', platformType });
  if (query.isPending)
    return <LoadingState title={copy.loading.title} message={copy.loading.message} />;
  if (query.error) {
    return (
      <ErrorState
        title={copy.error.title}
        message={describeApiError(query.error, 'connections')}
        action={<Button onClick={() => void query.refetch()}>{common.retry}</Button>}
      />
    );
  }
  if (query.data.length === 0) {
    return <EmptyState title={copy.empty.title} message={copy.empty.filtered} />;
  }
  return (
    <ul className="c-card f-archived">
      {query.data.map((connection) => (
        <li key={connection.id}>
          <Link to={`/connections/${connection.id}`}>{connection.name}</Link>
          <PlatformMark platformType={connection.platformType} />
          {canWrite && <RestoreConnectionButton connection={connection} />}
        </li>
      ))}
    </ul>
  );
}

/** The way to the archive, there only when something is in it. */
export function ArchivedLink(): ReactElement | null {
  const { archived } = useMessages('firms').page;
  const count = useConnectionsQuery({ status: 'archived' }).data?.length ?? 0;
  return count > 0 ? (
    <p className="r-idle">
      <Link className="c-link" to="/connections?status=archived">
        {interpolate(archived, { n: count })}
      </Link>
    </p>
  ) : null;
}

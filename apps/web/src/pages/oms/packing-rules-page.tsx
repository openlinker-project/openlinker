/**
 * Packing rules (#4387)
 *
 * The page behind `/settings/packing/rules`. It owns the connections read and
 * the choice of OMS connection: the platform comparison stays here at the page
 * layer (D19, the `oms-connection.ts` rule), and the chosen connection is
 * handed down. The connection is kept in the URL (`?connection=<id>`) and
 * defaults to the OLDEST one, the wizard's own rule.
 *
 * @module pages/oms
 */
import { useMemo, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { useConnectionsQuery } from '../../features/connections';
import { PackingRules } from '../../features/packing-rules';
import { useMessages } from '../../shared/i18n';
import { Button } from '../../shared/ui/button';
import { ErrorState, LoadingState } from '../../shared/ui/feedback-state';
import { PageLayout } from '../../shared/ui/page-layout';
import { findOmsConnections } from './oms-connection';

const CONNECTION_PARAM = 'connection';

export function PackingRulesPage(): ReactElement {
  const copy = useMessages('packing-rules').page;
  const connectionsQuery = useConnectionsQuery();
  const [params, setParams] = useSearchParams();

  const omsConnections = useMemo(
    () => [...findOmsConnections(connectionsQuery.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [connectionsQuery.data]
  );

  if (connectionsQuery.isLoading) {
    return (
      <PageLayout title={copy.title}>
        <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />
      </PageLayout>
    );
  }
  if (connectionsQuery.error) {
    return (
      <PageLayout title={copy.title}>
        <ErrorState
          title={copy.errorTitle}
          message={copy.errorMessage}
          action={
            <Button tone="secondary" onClick={() => void connectionsQuery.refetch()}>
              {copy.retry}
            </Button>
          }
        />
      </PageLayout>
    );
  }

  // An unknown `?connection=` falls back to the oldest rather than an empty page.
  const requested = params.get(CONNECTION_PARAM);
  const connection = omsConnections.find((entry) => entry.id === requested) ?? omsConnections[0];

  if (!connection) {
    return (
      <PageLayout title={copy.title}>
        <ErrorState
          title={copy.noOmsTitle}
          message={copy.noOmsBody}
          action={
            <Link to="/settings/packing">
              <Button tone="secondary">{copy.noOmsAction}</Button>
            </Link>
          }
        />
      </PageLayout>
    );
  }

  return (
    <PackingRules
      connections={omsConnections}
      connection={connection}
      onSelectConnection={(id) => setParams({ [CONNECTION_PARAM]: id }, { replace: true })}
    />
  );
}

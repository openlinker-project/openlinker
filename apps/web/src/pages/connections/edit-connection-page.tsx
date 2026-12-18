import type { ReactElement } from 'react';
import { useParams } from 'react-router-dom';
import { useConnectionQuery } from '../../features/connections/hooks/use-connection-query';
import { EditConnectionForm } from '../../features/connections/components/EditConnectionForm';
import { ConnectionPlatformMark } from '../../features/connections/components/connection-platform-mark';
import { ConnectionChip } from '../../features/connections/components/ConnectionChip';
import { EmptyState, ErrorState, LoadingState, PageLayout } from '@openlinker/ui';
import { interpolate, useMessages } from '../../shared/i18n';
import { usePermission } from '../../shared/auth/use-permission';
import { describeApiError } from '../../shared/api/describe-api-error';
import { usePlatforms } from '../../shared/plugins';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import { readConnectionEnvironment } from '../../features/connections/lib/connection-environment';

export function EditConnectionPage(): ReactElement {
  const { connectionId = '' } = useParams();
  const connectionQuery = useConnectionQuery(connectionId);
  const copy = useMessages('connections').editConnectionPage;
  const common = useMessages('ui').common;
  // Same convention as the other connection pages: a session without
  // connections:write must not be offered a form whose save it cannot perform.
  const canWrite = usePermission('connections:write');
  const platforms = usePlatforms();
  const connection = connectionQuery.data;
  const platformLabel = connection ? resolvePlatformLabel(platforms, connection) : '';
  // The chip carries no environment (#4564), so the connection's own page says
  // sandbox in the platform name, as the detail page header does.
  const sandbox = connection ? readConnectionEnvironment(connection.config) === 'sandbox' : false;
  const chipCopy = useMessages('connections').connectionChip;
  const withEnvironment = (platform: string): string =>
    sandbox ? interpolate(chipCopy.sandboxLabel, { platform }) : platform;

  if (connection && canWrite) {
    const mark = (
      <ConnectionPlatformMark platformType={connection.platformType} label={platformLabel} size="lg" />
    );
    return (
      <EditConnectionForm
        connection={connection}
        backTo={{ to: `/connections/${connectionId}`, label: copy.backLabel }}
        mark={mark}
        title={copy.eyebrow}
        eyebrow={copy.eyebrow}
        subtitle={
          <ConnectionChip
            connectionId={connection.id}
            name={connection.name}
            expanded
            channel={{
              platformType: connection.platformType,
              label: withEnvironment(platformLabel),
              shortLabel: withEnvironment(resolvePlatformShortLabel(platforms, connection.platformType)),
            }}
          />
        }
      />
    );
  }

  return (
    <PageLayout
      backTo={{
        to: `/connections/${connectionId}`,
        label: copy.backLabel,
      }}
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
    >
      {connectionQuery.isLoading ? (
        <LoadingState
          title={copy.loading.title}
          message={copy.loading.message}
        />
      ) : null}
      {connectionQuery.error ? (
        <ErrorState
          title={copy.error.title}
          message={describeApiError(connectionQuery.error, 'connections')}
          action={
            <button type="button" className="button button--secondary" onClick={() => void connectionQuery.refetch()}>
              {common.retry}
            </button>
          }
        />
      ) : null}
      {!connectionQuery.isLoading && !connectionQuery.error && !connectionQuery.data ? (
        <EmptyState
          title={copy.notFound.title}
          message={copy.notFound.message}
        />
      ) : null}
      {connectionQuery.data && !canWrite ? (
        <EmptyState title={copy.readOnly.title} message={copy.readOnly.message} />
      ) : null}
    </PageLayout>
  );
}

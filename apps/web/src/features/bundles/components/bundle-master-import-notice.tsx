/**
 * Bundle master import notice (#4770)
 *
 * On a bundle's page: whether its composition follows the product master, and,
 * when the last automatic import changed nothing, why. A refusal and a
 * definition kept from the import both leave the composition as it is; the
 * notice says which, so the operator knows what to fix.
 *
 * @module apps/web/src/features/bundles/components
 */
import type { ReactElement } from 'react';
import { Alert } from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { BundleMasterImportStatus } from '../api/bundles.types';
import { describeMasterImportReason } from '../lib/master-import-copy';

export function BundleMasterImportNotice({
  status,
  masterName,
}: {
  status: BundleMasterImportStatus | null | undefined;
  masterName: string;
}): ReactElement | null {
  const copy = useMessages('bundles').masterImport;
  const format = useFormat();
  if (status === null || status === undefined) {
    return null;
  }
  if (status.outcome === 'imported' || status.outcome === 'unchanged') {
    return (
      <p className="page-description" data-testid="bundle-master-import-follows">
        {interpolate(copy.followsMaster, { name: masterName, time: format.dateTime(status.checkedAt) })}
      </p>
    );
  }
  if (status.outcome !== 'refused' && status.outcome !== 'kept') {
    return null;
  }
  const refused = status.outcome === 'refused';
  return (
    <Alert
      tone={refused ? 'warning' : 'info'}
      title={interpolate(refused ? copy.refusedTitle : copy.keptTitle, { name: masterName })}
      data-testid={refused ? 'bundle-master-import-refused' : 'bundle-master-import-kept'}
    >
      {describeMasterImportReason(copy.reason, status.reason, masterName, status.componentIds)}
    </Alert>
  );
}

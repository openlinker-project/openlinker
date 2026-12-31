/**
 * Account Actions
 *
 * What an operator does with a connection most often, on its card: start a sync
 * and check that the platform answers. Both are the connection page's own dialog
 * and result line, so the two places cannot say different things.
 *
 * @module features/sales-spaces/components
 */
import { useState, type ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import {
  ConnectionTestResultLine,
  useConnectionQuery,
  useTestConnectionMutation,
  type ConnectionTestLineState,
} from '../../connections';
import { TriggerSyncDialog } from '../../sync-jobs';
import { useDemoMode } from '../../system';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { Account } from '../lib/sales-space-view';

/** The roles that have something to sync; a carrier has nothing. */
const SYNCED = ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OfferEventReader', 'Invoicing'];

export function AccountActions({
  account,
  canCheck,
}: {
  account: Account;
  canCheck: boolean;
}): ReactElement {
  const { copy, platformName } = useSalesSpaceCopy();
  const sync = useWriteAccess('sync:write', useDemoMode());
  const connection = useConnectionQuery(account.id).data;
  const test = useTestConnectionMutation();
  const [syncing, setSyncing] = useState(false);
  const [line, setLine] = useState<ConnectionTestLineState>();

  const check = async (): Promise<void> => {
    setLine({ kind: 'checking' });
    try {
      setLine({ kind: 'result', result: await test.mutateAsync(account.id) });
    } catch (error) {
      setLine({ kind: 'error', message: describeApiError(error, 'connections') });
    }
  };

  return (
    <>
      {sync.visible &&
        account.live !== 'off' &&
        SYNCED.some((role) => account.capabilities.includes(role)) && (
          <Button
            tone="secondary"
            className="button--sm"
            disabled={connection === undefined}
            onClick={() => setSyncing(true)}
          >
            {copy.panel.sync}
          </Button>
        )}
      {canCheck && (
        <Button
          tone="secondary"
          className="button--sm"
          disabled={test.isPending}
          onClick={() => void check()}
        >
          {copy.panel.check}
        </Button>
      )}
      {line && (
        <div className="c-checked">
          <ConnectionTestResultLine
            state={line}
            platformName={platformName(account.platformType)}
            onRecheck={() => void check()}
          />
        </div>
      )}
      {connection && (
        <TriggerSyncDialog
          connection={connection}
          open={syncing}
          onOpenChange={setSyncing}
          submitDisabled={sync.demoReadOnly}
        />
      )}
    </>
  );
}

/**
 * Products "Sync now" header action (#4462)
 *
 * Lets an operator who just added products in the shop pull them in from the
 * Products page, instead of going to Connections > connection > Actions. It reuses
 * the connection page's `TriggerSyncDialog`, preset to the full product sync, and the
 * same `sync:write` gate as `ConnectionActionsPanel`.
 *
 * @module apps/web/src/pages/products
 */
import { useMemo, useState, type ReactElement } from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  SyncIcon,
} from '@openlinker/ui';
import type { Connection } from '../../features/connections';
import { TriggerSyncDialog } from '../../features/sync-jobs';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import { useMessages } from '../../shared/i18n';

const SYNC_CAPABILITIES = ['ProductMaster', 'InventoryMaster'];
const PRODUCT_SYNC_JOB = 'master.product.syncAll';
const STOCK_SYNC_JOB = 'master.inventory.syncAll';

// A stock-only source has no product sync to offer, so its dialog opens on the stock sweep.
const initialJobFor = (c: Connection): string =>
  (c.enabledCapabilities ?? []).includes('ProductMaster') ? PRODUCT_SYNC_JOB : STOCK_SYNC_JOB;

/** Active connections OpenLinker reads products or stock from. */
export function syncableConnections(connections: readonly Connection[]): Connection[] {
  return connections.filter(
    // `?? []`: a header action must never take the whole page down on a partial connection payload.
    (c) =>
      c.status === 'active' &&
      SYNC_CAPABILITIES.some((cap) => (c.enabledCapabilities ?? []).includes(cap))
  );
}

export function ProductsSyncNowAction({
  connections,
}: {
  connections: readonly Connection[];
}): ReactElement | null {
  const copy = useMessages('products').productsListPage.syncNow;
  const sync = useWriteAccess('sync:write', useDemoMode());
  const eligible = useMemo(() => syncableConnections(connections), [connections]);
  const [target, setTarget] = useState<Connection | null>(null);
  const [open, setOpen] = useState(false);

  if (eligible.length === 0) return null;

  if (!sync.visible) {
    // Same read-only treatment as the "New bundle" button beside it: shown, not pressable.
    return (
      <span
        className="button button--secondary"
        role="button"
        aria-disabled="true"
        tabIndex={0}
        title={copy.noPermission}
        data-testid="products-sync-now"
      >
        <SyncIcon size={15} />
        {copy.action}
      </span>
    );
  }

  const pick = (connection: Connection): void => {
    setTarget(connection);
    setOpen(true);
  };

  const label = (
    <>
      <SyncIcon size={15} />
      {copy.action}
    </>
  );

  return (
    <>
      {eligible.length === 1 ? (
        <Button tone="secondary" data-testid="products-sync-now" onClick={() => pick(eligible[0])}>
          {label}
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button tone="secondary" data-testid="products-sync-now">
              {label}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{copy.menuLabel}</DropdownMenuLabel>
            {eligible.map((c) => (
              <DropdownMenuItem key={c.id} onSelect={() => pick(c)}>
                {c.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {target ? (
        <TriggerSyncDialog
          connection={target}
          open={open}
          onOpenChange={setOpen}
          submitDisabled={sync.demoReadOnly}
          initialJobType={initialJobFor(target)}
        />
      ) : null}
    </>
  );
}

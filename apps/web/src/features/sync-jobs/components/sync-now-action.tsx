/**
 * "Sync now" list-page action (#4462)
 *
 * Lets an operator pull new products (Products page) or new orders (Orders page)
 * without going to Connections > connection > Actions. It reuses the connection
 * page's `TriggerSyncDialog`, preset to the matching job, and the same `sync:write`
 * gate as `ConnectionActionsPanel`.
 *
 * @module apps/web/src/features/sync-jobs/components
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
import type { Connection } from '../../connections';
import { TriggerSyncDialog } from './TriggerSyncDialog';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { useDemoMode } from '../../system';

export type SyncNowKind = 'products' | 'orders';

const has = (c: Connection, cap: string): boolean => (c.enabledCapabilities ?? []).includes(cap);

const KINDS: Record<
  SyncNowKind,
  { capabilities: readonly string[]; initialJobFor: (c: Connection) => string }
> = {
  // A stock-only source has no product sync to offer, so its dialog opens on the stock sweep.
  products: {
    capabilities: ['ProductMaster', 'InventoryMaster'],
    initialJobFor: (c) =>
      has(c, 'ProductMaster') ? 'master.product.syncAll' : 'master.inventory.syncAll',
  },
  orders: { capabilities: ['OrderSource'], initialJobFor: () => 'marketplace.orders.poll' },
};

/** Active connections the given kind of sync can be run on. */
export function syncableConnections(
  connections: readonly Connection[],
  kind: SyncNowKind = 'products'
): Connection[] {
  return connections.filter(
    // `?? []` in `has`: a header action must never take the whole page down on a partial connection payload.
    (c) => c.status === 'active' && KINDS[kind].capabilities.some((cap) => has(c, cap))
  );
}

export interface SyncNowActionCopy {
  action: string;
  menuLabel: string;
  noPermission: string;
}

export function SyncNowAction({
  connections,
  kind,
  copy,
  testId,
  className,
}: {
  connections: readonly Connection[];
  kind: SyncNowKind;
  copy: SyncNowActionCopy;
  testId: string;
  /** Size modifier matching the buttons beside it, e.g. `button--sm`. */
  className?: string;
}): ReactElement | null {
  const sync = useWriteAccess('sync:write', useDemoMode());
  const eligible = useMemo(() => syncableConnections(connections, kind), [connections, kind]);
  const [target, setTarget] = useState<Connection | null>(null);
  const [open, setOpen] = useState(false);

  if (eligible.length === 0) return null;

  if (!sync.visible) {
    // Read-only treatment: shown, not pressable.
    return (
      <span
        className={`button button--secondary ${className ?? ''}`.trim()}
        role="button"
        aria-disabled="true"
        tabIndex={0}
        title={copy.noPermission}
        data-testid={testId}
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
        <Button
          tone="secondary"
          className={className}
          data-testid={testId}
          onClick={() => pick(eligible[0])}
        >
          {label}
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button tone="secondary" className={className} data-testid={testId}>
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
          initialJobType={KINDS[kind].initialJobFor(target)}
        />
      ) : null}
    </>
  );
}

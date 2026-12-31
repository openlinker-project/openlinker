/**
 * "Sync now" list-page action (#4462)
 *
 * Lets an operator pull new products (Products page) or new orders (Orders page)
 * without going to Connections > connection > Actions. It reuses the connection
 * page's `TriggerSyncDialog`, preset to the matching job, and the same `sync:write`
 * gate as `ConnectionActionsPanel`. With more connections to choose from, the dialog
 * asks for the sales space first and then for one of its connections.
 *
 * @module apps/web/src/features/sync-jobs/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Button, FormField, Select, SyncIcon } from '@openlinker/ui';
import type { Connection } from '../../connections';
import { TriggerSyncDialog } from './TriggerSyncDialog';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { useMessages } from '../../../shared/i18n';
import { useSalesSpaceNames } from '../../sales-spaces';
import { useDemoMode } from '../../system';

/** Connections of no single space: shared ones and those not assigned yet. */
const NO_SPACE = 'none';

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
  const names = useSalesSpaceNames();
  const text = useMessages('sync-jobs').syncNow;
  const [targetId, setTargetId] = useState<string>();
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

  const target = eligible.find((c) => c.id === targetId) ?? eligible[0];
  const spaceOf = (c: Connection): string =>
    names.some((space) => space.id === c.salesSpaceId) ? (c.salesSpaceId ?? NO_SPACE) : NO_SPACE;
  const spaces = [...names, { id: NO_SPACE, name: text.noSpace }].filter((space) =>
    eligible.some((c) => spaceOf(c) === space.id)
  );
  const inSpace = eligible.filter((c) => spaceOf(c) === spaceOf(target));

  return (
    <>
      <Button
        tone="secondary"
        className={className}
        data-testid={testId}
        onClick={() => {
          setTargetId(eligible.find((c) => spaceOf(c) === spaces[0].id)?.id);
          setOpen(true);
        }}
      >
        <SyncIcon size={15} />
        {copy.action}
      </Button>
      <TriggerSyncDialog
        connection={target}
        source={
          eligible.length > 1 ? (
            <>
              {names.length > 1 || spaces.length > 1 ? (
                <FormField label={text.space} name="syncSpace">
                  <Select
                    value={spaceOf(target)}
                    onChange={(e) =>
                      setTargetId(eligible.find((c) => spaceOf(c) === e.target.value)?.id)
                    }
                  >
                    {spaces.map((space) => (
                      <option key={space.id} value={space.id}>
                        {space.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ) : null}
              <FormField label={text.connection} name="syncConnection">
                <Select value={target.id} onChange={(e) => setTargetId(e.target.value)}>
                  {inSpace.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            </>
          ) : undefined
        }
        open={open}
        onOpenChange={setOpen}
        submitDisabled={sync.demoReadOnly}
        initialJobType={KINDS[kind].initialJobFor(target)}
      />
    </>
  );
}

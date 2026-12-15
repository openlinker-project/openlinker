/**
 * Courier Handover Page (#831)
 *
 * "Odbiór kuriera": every parcel with a courier label the courier has not
 * collected yet, one section per carrier account (connection + carrier), laid
 * out like the protocol the courier signs. A section hands its ticked parcels
 * over in one call and keeps the result, so a section whose parcels all left
 * the list still offers its protocol. Today's handovers sit in one list below.
 *
 * @module apps/web/src/pages/shipments
 */
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, EmptyState, ErrorState, PageLayout } from '@openlinker/ui';
import { usePermission } from '../../shared/auth/use-permission';
import { describeApiError } from '../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../shared/i18n';
import { useConnectionsQuery } from '../../features/connections/hooks/use-connections-query';
import { useShipmentsQuery } from '../../features/shipments/hooks/use-shipments-query';
import { CourierHandoverCard } from '../../features/shipments/components/courier-handover-card';
import { CourierHandoversToday } from '../../features/shipments/components/courier-handovers-today';
import {
  getCarrierDisplayName,
  isKnownCarrier,
} from '../../features/shipments/lib/carrier-tracking-url';
import {
  groupAwaitingHandover,
  handoverGroupKey,
  type HandoverGroup,
} from '../../features/shipments/lib/group-awaiting-handover';
import {
  SHIPMENTS_MAX_LIMIT,
  type CourierHandoverResult,
} from '../../features/shipments/api/shipments.types';

interface DoneCard {
  group: HandoverGroup;
  result: CourierHandoverResult;
}

function startOfTodayIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function CourierHandoverPage(): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const retryLabel = useMessages('ui').common.retry;
  const canWrite = usePermission('shipments:write');
  const query = useShipmentsQuery(
    { awaitingHandover: true },
    { limit: SHIPMENTS_MAX_LIMIT, offset: 0 }
  );
  const connections = useConnectionsQuery();
  const [done, setDone] = useState<ReadonlyMap<string, DoneCard>>(new Map());
  const [todaySince] = useState(startOfTodayIso);
  const cardOrder = useRef<string[]>([]);

  const groups = useMemo(() => {
    const current = groupAwaitingHandover(query.data?.items ?? [], (id) => {
      const platform = connections.data?.find((c) => c.id === id)?.platformType;
      return isKnownCarrier(platform) ? platform : null;
    });
    const keys = new Set(current.map((g) => g.key));
    // A card whose parcels were all handed over stays, empty, to keep its result.
    const finished = [...done.values()]
      .filter((d) => !keys.has(d.group.key))
      .map((d) => ({ ...d.group, shipments: [] }));
    // Cards keep the place they first had: a finished card must not jump to
    // the end of the grid under the operator's pointer.
    for (const group of current) {
      if (!cardOrder.current.includes(group.key)) cardOrder.current.push(group.key);
    }
    const rank = (key: string): number => cardOrder.current.indexOf(key);
    return [...current, ...finished].sort((a, b) => rank(a.key) - rank(b.key));
  }, [query.data, connections.data, done]);

  const connectionName = (id: string): string =>
    connections.data?.find((c) => c.id === id)?.name ?? id;

  let body: ReactElement;
  if (query.isLoading) {
    body = (
      <div className="handover-manifests" aria-busy="true" data-testid="courier-handover-loading">
        {[0, 1].map((i) => (
          <section key={i} className="handover-manifest handover-manifest--skeleton">
            <span />
            <span />
            <span />
            <span />
          </section>
        ))}
      </div>
    );
  } else if (query.isError) {
    body = (
      <ErrorState
        title={copy.loadError}
        message={describeApiError(query.error)}
        action={
          <Button tone="secondary" onClick={() => void query.refetch()}>
            {retryLabel}
          </Button>
        }
      />
    );
  } else if (groups.length === 0) {
    body = (
      <EmptyState
        title={copy.emptyTitle}
        message={copy.emptyMessage}
        action={
          <Link className="button button--secondary" to="/orders">
            {copy.emptyAction}
          </Link>
        }
      />
    );
  } else {
    const connectionIds = [...new Set(groups.map((g) => g.connectionId))];
    body = (
      <>
        <div className="handover-manifests">
          {groups.map((group) => (
            <CourierHandoverCard
              key={group.key}
              connectionId={group.connectionId}
              connectionName={connectionName(group.connectionId)}
              carrier={group.carrier}
              carrierLabel={getCarrierDisplayName(group.carrier) ?? copy.carrierUnknown}
              shipments={group.shipments}
              result={done.get(group.key)?.result ?? null}
              onResult={(result) =>
                setDone((prev) =>
                  new Map(prev).set(handoverGroupKey(group.connectionId, group.carrier), {
                    group,
                    result,
                  })
                )
              }
              todaySince={todaySince}
              readOnly={!canWrite}
            />
          ))}
        </div>
        <CourierHandoversToday
          connections={connectionIds.map((id) => ({ id, name: connectionName(id) }))}
          since={todaySince}
        />
        {query.data && query.data.total > query.data.items.length ? (
          <p className="muted-text">
            {interpolate(copy.truncated, {
              n: String(query.data.items.length),
              total: String(query.data.total),
            })}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <PageLayout eyebrow={copy.eyebrow} title={copy.title} description={copy.description}>
      <div className="courier-handover">{body}</div>
    </PageLayout>
  );
}

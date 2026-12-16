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
import { Link, useSearchParams } from 'react-router-dom';
import { Button, EmptyState, ErrorState } from '@openlinker/ui';
import { usePermission } from '../../shared/auth/use-permission';
import { describeApiError } from '../../shared/api/describe-api-error';
import { interpolate, useMessages, usePlural } from '../../shared/i18n';
import { useConnectionsQuery } from '../../features/connections/hooks/use-connections-query';
import { useShipmentsQuery } from '../../features/shipments/hooks/use-shipments-query';
import { CourierHandoverCard } from '../../features/shipments/components/courier-handover-card';
import {
  HandedOverDetail,
  HandedOverList,
  useHandedOver,
  type HandoverDayRange,
} from '../../features/shipments/components/courier-handovers-today';
import {
  CourierHandoverRail,
  type RailAccount,
  type RailTab,
} from '../../features/shipments/components/courier-handover-rail';
import { useCourierHandoversQueries } from '../../features/shipments/hooks/use-courier-handover';
import { findCardPickup } from '../../features/shipments/components/courier-pickup';
import { codesOf } from '../../features/shipments/lib/handover-codes';
import {
  useCourierPickupCapabilitiesQueries,
  useCourierPickupsQueries,
} from '../../features/shipments/hooks/use-courier-pickup';
import {
  handoverUrgency,
  LIVE_PICKUP,
  type CardFacts,
} from '../../features/shipments/lib/courier-handover-day';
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

/** Where the day summary links a card to. */
function cardAnchor(key: string): string {
  return `handover-${key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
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
  const [handoverFor, setHandoverFor] = useState<string | null>(null);
  const plural = usePlural();
  const [params, setParams] = useSearchParams();
  const chosenKey = params.get('konto');
  const tab: RailTab = params.get('widok') === 'przekazane' ? 'handed' : 'waiting';
  const setParam = (name: string, value: string | null): void =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true }
    );
  const cardOrder = useRef<string[]>([]);

  const rawGroups = useMemo(() => {
    const current = groupAwaitingHandover(query.data?.items ?? [], (id) => {
      const platform = connections.data?.find((c) => c.id === id)?.platformType;
      return isKnownCarrier(platform) ? platform : null;
    });
    const keys = new Set(current.map((g) => g.key));
    // A card whose parcels were all handed over stays, empty, to keep its result.
    const finished = [...done.values()]
      .filter((d) => !keys.has(d.group.key))
      .map((d) => ({ ...d.group, shipments: [] }));
    return [...current, ...finished];
  }, [query.data, connections.data, done]);

  const connectionIds = useMemo(
    () => [...new Set(rawGroups.map((g) => g.connectionId))],
    [rawGroups]
  );
  const pickupQueries = useCourierPickupsQueries(connectionIds, todaySince);
  const capabilityQueries = useCourierPickupCapabilitiesQueries(rawGroups);
  const settled =
    pickupQueries.every((q) => !q.isPending) && capabilityQueries.every((q) => !q.isPending);

  // What each card holds, by the rules the cards themselves count with.
  const facts = new Map<string, CardFacts>();
  rawGroups.forEach((group, i) => {
    const pickups = pickupQueries[connectionIds.indexOf(group.connectionId)]?.data;
    const dropOffMethods = new Set(capabilityQueries[i]?.data?.dropOffMethods ?? []);
    const courierParcels = group.shipments.filter((s) => !dropOffMethods.has(s.shippingMethod));
    const covered = new Set(
      (pickups ?? []).filter((p) => LIVE_PICKUP.has(p.status)).flatMap((p) => p.shipmentIds)
    );
    const handed = done.get(group.key)?.result.shipments.map((s) => s.shipmentId) ?? [];
    facts.set(group.key, {
      courierParcels,
      dropOffParcels: group.shipments.filter((s) => dropOffMethods.has(s.shippingMethod)),
      pickup: findCardPickup(pickups, [...group.shipments.map((s) => s.id), ...handed]),
      uncoveredCount: courierParcels.filter((s) => !covered.has(s.id)).length,
    });
  });

  // Cards are ranked once, by urgency, when every card's booking is known; after
  // that a card keeps its place, so nothing moves under the operator's pointer.
  if (settled) {
    const fresh = rawGroups.filter((g) => !cardOrder.current.includes(g.key));
    const now = new Date();
    fresh
      .map((g) => ({ key: g.key, rank: handoverUrgency(facts.get(g.key) as CardFacts, now) }))
      .sort((a, b) => a.rank - b.rank)
      .forEach((g) => cardOrder.current.push(g.key));
  }
  const rank = (key: string): number => cardOrder.current.indexOf(key);
  const groups = [...rawGroups].sort((a, b) => rank(a.key) - rank(b.key));
  const carrierLabelOf = (carrier: string | null): string =>
    getCarrierDisplayName(carrier) ?? copy.carrierUnknown;

  // Every card's parcel codes, so a parcel scanned at the wrong courier is named, not just unknown.
  const codeOwner = new Map<string, { key: string; label: string }>();
  for (const g of rawGroups) {
    for (const shipment of g.shipments) {
      for (const code of codesOf(shipment)) codeOwner.set(code, { key: g.key, label: carrierLabelOf(g.carrier) });
    }
  }
  const foreignCodesOf = (key: string): ReadonlyMap<string, string> =>
    new Map([...codeOwner].filter(([, owner]) => owner.key !== key).map(([code, owner]) => [code, owner.label]));

  // The courier at the door, for the phone's bottom bar: a booked pickup due today.
  const today = new Date();
  const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const atDoor = groups.filter((g) => {
    const f = facts.get(g.key);
    return (
      f !== undefined &&
      f.courierParcels.length > 0 &&
      f.pickup?.status === 'confirmed' &&
      (!f.pickup.window || f.pickup.window.date === todayYmd)
    );
  });

  // Every carrier account, so a card that has nothing left still shows what it handed over.
  // Plus the accounts behind today's cards: an Allegro account ships with DPD and keeps its handovers too.
  const carrierConnections = (connections.data ?? []).filter(
    (c) => isKnownCarrier(c.platformType) || connectionIds.includes(c.id)
  );

  const [handedRange, setHandedRange] = useState<HandoverDayRange>('today');
  const [dayStart] = useState(() => new Date(todaySince));
  const handed = useHandedOver(carrierConnections, handedRange, dayStart);
  const handedId = params.get('przekazanie');
  const handedEntry = handed.entries.find((e) => e.id === handedId) ?? handed.entries[0] ?? null;

  const connectionName = (id: string): string =>
    connections.data?.find((c) => c.id === id)?.name ?? id;

  const accounts: RailAccount[] = groups.map((g) => ({
    key: g.key,
    carrier: g.carrier,
    carrierLabel: carrierLabelOf(g.carrier),
    connectionName: connectionName(g.connectionId),
    facts: facts.get(g.key) as CardFacts,
    done: g.shipments.length === 0,
  }));
  const selected = groups.find((g) => g.key === chosenKey) ?? groups[0] ?? null;
  const todayHandovers = useCourierHandoversQueries(
    carrierConnections.map((c) => c.id),
    todaySince
  );
  const handedCount = todayHandovers.every((q) => q.isSuccess)
    ? todayHandovers.reduce((sum, q) => sum + (q.data ?? []).reduce((n, h) => n + h.shipmentIds.length, 0), 0)
    : null;

  let main: ReactElement;
  if (query.isLoading || (rawGroups.length > 0 && !settled)) {
    main = (
      <div className="courier-view courier-view--skeleton" aria-busy="true" data-testid="courier-handover-loading">
        <span />
        <span />
        <span />
      </div>
    );
  } else if (query.isError) {
    main = (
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
  } else if (tab === 'handed') {
    main = handedEntry ? (
      <HandedOverDetail
        key={handedEntry.id}
        entry={handedEntry}
        onBack={() => setParam('przekazanie', null)}
      />
    ) : (
      <div className="courier-empty">
        <EmptyState title={copy.today.title[handedRange]} message={copy.today.empty[handedRange]} />
      </div>
    );
  } else if (!selected) {
    main = (
      <div className="courier-empty">
        <EmptyState
          title={copy.emptyTitle}
          message={copy.emptyMessage}
          action={
            <Link className="button button--secondary" to="/orders">
              {copy.emptyAction}
            </Link>
          }
        />
      </div>
    );
  } else {
    const group = selected;
    main = (
      <CourierHandoverCard
        key={group.key}
        anchorId={cardAnchor(group.key)}
        handoverOpen={handoverFor === group.key}
        onHandoverOpenChange={(open) => setHandoverFor(open ? group.key : null)}
        foreignCodes={handoverFor === group.key ? foreignCodesOf(group.key) : undefined}
        connectionId={group.connectionId}
        connectionName={connectionName(group.connectionId)}
        carrier={group.carrier}
        carrierLabel={carrierLabelOf(group.carrier)}
        shipments={group.shipments}
        result={done.get(group.key)?.result ?? null}
        onResult={(result) =>
          setDone((prev) =>
            new Map(prev).set(handoverGroupKey(group.connectionId, group.carrier), { group, result })
          )
        }
        todaySince={todaySince}
        readOnly={!canWrite}
        onBack={() => setParam('konto', null)}
      />
    );
  }

  const detail = tab === 'handed' ? handedId !== null : chosenKey !== null;
  return (
    <section className="page-section page-layout courier-page">
      {/* The breadcrumb names the page; like the pack bench, the work starts at the top edge. */}
      <h2 className="sr-only">{copy.title}</h2>
      <div
        className={[
          'courier-bench',
          detail ? 'is-detail' : '',
          canWrite && atDoor.length > 0 ? 'has-door' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <aside className="courier-bench__rail">
          <CourierHandoverRail
            accounts={accounts}
            selectedKey={tab === 'waiting' ? (selected?.key ?? null) : null}
            onSelect={(key) => {
              setParam('widok', null);
              setParam('konto', key);
            }}
            tab={tab}
            onTabChange={(next) => setParam('widok', next === 'handed' ? 'przekazane' : null)}
            handedCount={handedCount}
            handedContent={
              <HandedOverList
                data={handed}
                range={handedRange}
                onRangeChange={(next) => {
                  setHandedRange(next);
                  setParam('przekazanie', null);
                }}
                selectedId={tab === 'handed' ? (handedEntry?.id ?? null) : null}
                onSelect={(id) => setParam('przekazanie', id)}
              />
            }
          />
        </aside>
        <main className="courier-bench__main">{main}</main>
        {canWrite && atDoor.length > 0 ? (
          <div className="courier-at-door" role="region" aria-label={copy.atDoor.label}>
            {atDoor.slice(0, 2).map((g) => {
              const f = facts.get(g.key) as CardFacts;
              const w = f.pickup?.window;
              return (
                <div key={g.key} className="courier-at-door__row">
                  <span className="courier-at-door__what">
                    <strong>{carrierLabelOf(g.carrier)}</strong>
                    <span>
                      {plural(f.courierParcels.length, copy.summary)}
                      {w ? `, ${w.from}-${w.to}` : null}
                    </span>
                  </span>
                  <Button
                    tone="primary"
                    onClick={() => {
                      setParam('konto', g.key);
                      setHandoverFor(g.key);
                    }}
                  >
                    {copy.handover.open}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
      {query.data && query.data.total > query.data.items.length ? (
        <p className="muted-text">
          {interpolate(copy.truncated, {
            n: String(query.data.items.length),
            total: String(query.data.total),
          })}
        </p>
      ) : null}
    </section>
  );
}

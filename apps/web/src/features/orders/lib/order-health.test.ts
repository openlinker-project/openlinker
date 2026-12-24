/**
 * order-health derivation tests
 *
 * Covers both models in `order-health.ts`:
 * — `deriveOrderHealth` (#929): the canonical four-way precedence, the FE twin
 *   of the SQL in `OrderRecordRepository` (failed+synced → needs_attention is
 *   the key shared assertion).
 * — the detail-header rollup + fulfillment helpers (#924/#930).
 */
import { describe, expect, it } from 'vitest';
import {
  deriveFulfillment,
  deriveHealthLevel,
  deriveOrderHealth,
  fulfillmentBadge,
  fulfillmentLabel,
  healthLabel,
  rollupSyncStatus,
  slaBadge,
  syncCellLabel,
  totalUnits,
} from './order-health';
import type { OrderRecord, OrderSyncStatus } from '../api/orders.types';

function syncEntry(overrides: Partial<OrderSyncStatus>): OrderSyncStatus {
  return {
    destinationConnectionId: 'conn_ps_1',
    status: 'pending',
    syncedAt: null,
    externalOrderId: null,
    externalOrderNumber: null,
    error: null,
    ...overrides,
  };
}

function order(overrides: Partial<OrderRecord>): OrderRecord {
  return {
    internalOrderId: 'ol_order_1',
    customerId: null,
    sourceConnectionId: 'conn_allegro_1',
    sourceEventId: null,
    orderSnapshot: {},
    syncStatus: [],
    syncAttempts: [],
    recordStatus: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('deriveOrderHealth', () => {
  it('should return source_deleted when recordStatus is source_deleted (highest precedence, #1689)', () => {
    const result = deriveOrderHealth(
      order({
        recordStatus: 'source_deleted',
        syncStatus: [syncEntry({ status: 'failed' })],
        mappingFailureReason: 'variant ol_variant_b deleted at the master',
      })
    );
    expect(result.key).toBe('source_deleted');
    expect(result.tone).toBe('error');
    expect(result.reason).toBe('variant ol_variant_b deleted at the master');
  });

  it('should prefer source_deleted over awaiting_mapping when recordStatus is source_deleted', () => {
    const result = deriveOrderHealth(order({ recordStatus: 'source_deleted' }));
    expect(result.key).toBe('source_deleted');
  });

  it('should return awaiting_mapping when recordStatus is awaiting_mapping (highest precedence)', () => {
    const result = deriveOrderHealth(
      order({ recordStatus: 'awaiting_mapping', syncStatus: [syncEntry({ status: 'failed' })] })
    );
    expect(result.key).toBe('awaiting_mapping');
    expect(result.tone).toBe('warning');
  });

  it('should surface mappingFailureReason on an awaiting_mapping order', () => {
    const result = deriveOrderHealth(
      order({ recordStatus: 'awaiting_mapping', mappingFailureReason: 'no offer mapping yet' })
    );
    expect(result.reason).toBe('no offer mapping yet');
  });

  it('should return needs_attention with the failed reason when a destination failed', () => {
    const result = deriveOrderHealth(
      order({ syncStatus: [syncEntry({ status: 'failed', error: 'Carrier not mapped' })] })
    );
    expect(result.key).toBe('needs_attention');
    expect(result.tone).toBe('error');
    expect(result.reason).toBe('Carrier not mapped');
  });

  it('should prefer needs_attention over synced when both a failed and a synced destination exist', () => {
    const result = deriveOrderHealth(
      order({
        syncStatus: [
          syncEntry({ destinationConnectionId: 'a', status: 'synced' }),
          syncEntry({ destinationConnectionId: 'b', status: 'failed' }),
        ],
      })
    );
    expect(result.key).toBe('needs_attention');
  });

  it('should return synced when ready, no failed, and a destination is synced', () => {
    const result = deriveOrderHealth(order({ syncStatus: [syncEntry({ status: 'synced' })] }));
    expect(result.key).toBe('synced');
    expect(result.tone).toBe('success');
  });

  it('should return awaiting_dispatch for an empty syncStatus', () => {
    const result = deriveOrderHealth(order({ syncStatus: [] }));
    expect(result.key).toBe('awaiting_dispatch');
    expect(result.tone).toBe('info');
  });

  it('should return awaiting_dispatch when destinations are only pending/syncing', () => {
    const result = deriveOrderHealth(
      order({
        syncStatus: [
          syncEntry({ destinationConnectionId: 'a', status: 'pending' }),
          syncEntry({ destinationConnectionId: 'b', status: 'syncing' }),
        ],
      })
    );
    expect(result.key).toBe('awaiting_dispatch');
  });

  it('should not set a reason for non-failed buckets', () => {
    expect(
      deriveOrderHealth(order({ syncStatus: [syncEntry({ status: 'synced' })] })).reason
    ).toBeUndefined();
  });
});

function status(over: Partial<OrderSyncStatus>): OrderSyncStatus {
  return {
    destinationConnectionId: 'conn-1',
    status: 'synced',
    syncedAt: null,
    externalOrderId: null,
    externalOrderNumber: null,
    error: null,
    ...over,
  };
}

describe('rollupSyncStatus', () => {
  it('counts failed, synced and pending (pending + syncing) buckets', () => {
    const rollup = rollupSyncStatus([
      status({ status: 'failed' }),
      status({ status: 'synced' }),
      status({ status: 'pending' }),
      status({ status: 'syncing' }),
    ]);
    expect(rollup).toEqual({ total: 4, failed: 1, synced: 1, pending: 2, skipped: 0, notApplicable: 0 });
  });

  // #2284 — terminal, and neither failed nor pending.
  it('counts skipped_cancelled in its own bucket', () => {
    const rollup = rollupSyncStatus([
      status({ status: 'skipped_cancelled' }),
      status({ status: 'synced' }),
    ]);
    expect(rollup).toEqual({ total: 2, failed: 0, synced: 1, pending: 0, skipped: 1, notApplicable: 0 });
  });
});

describe('deriveHealthLevel + healthLabel', () => {
  it('returns unknown for no destinations', () => {
    const level = deriveHealthLevel(rollupSyncStatus([]));
    expect(level).toBe('unknown');
    expect(healthLabel(level)).toBe('No destinations');
  });

  it('prioritises attention when any destination failed', () => {
    const level = deriveHealthLevel(
      rollupSyncStatus([status({ status: 'failed' }), status({ status: 'synced' })])
    );
    expect(level).toBe('attention');
    expect(healthLabel(level)).toBe('Needs attention');
  });

  it('reports pending when nothing failed but some are in flight', () => {
    expect(deriveHealthLevel(rollupSyncStatus([status({ status: 'syncing' })]))).toBe('pending');
  });

  it('does not read a skipped_cancelled destination as pending or attention', () => {
    expect(deriveHealthLevel(rollupSyncStatus([status({ status: 'skipped_cancelled' })]))).toBe(
      'healthy'
    );
  });

  // #4455 — an order no destination applies to went nowhere: never "Synced".
  it('reports not_applicable when every destination lacks the order products', () => {
    const level = deriveHealthLevel(rollupSyncStatus([status({ status: 'skipped_unmapped' })]));
    expect(level).toBe('not_applicable');
    expect(healthLabel(level)).toBe('Not applicable');
  });

  it('stays healthy when one destination synced and another does not apply', () => {
    const rollup = rollupSyncStatus([
      status({ status: 'synced' }),
      status({ status: 'skipped_unmapped', destinationConnectionId: 'dest-2' }),
    ]);
    expect(deriveHealthLevel(rollup)).toBe('healthy');
    expect(syncCellLabel(rollup)).toBe('1 of 2 synced (1 skipped)');
  });

  it('labels the sync cell Not applicable when no destination applies', () => {
    expect(syncCellLabel(rollupSyncStatus([status({ status: 'skipped_unmapped' })]))).toBe(
      'Not applicable'
    );
  });

  it('reports healthy when all synced', () => {
    const level = deriveHealthLevel(rollupSyncStatus([status({ status: 'synced' })]));
    expect(level).toBe('healthy');
    expect(healthLabel(level)).toBe('Synced');
  });
});

describe('deriveOrderHealth for an order OpenLinker handles itself (#3482)', () => {
  const handled = { stage: 'packed' as const, workCount: 1, assignment: 'single' as const, assignedToUserId: null };
  const base = { recordStatus: 'ready', syncStatus: [] } as unknown as Parameters<typeof deriveOrderHealth>[0];

  it('should stay awaiting dispatch while the order is still on the bench', () => {
    expect(
      deriveOrderHealth({ ...base, handledInOpenLinker: handled, fulfillmentState: 'not-shipped' }).key
    ).toBe('awaiting_dispatch');
  });

  it.each(['dispatched', 'delivered'] as const)(
    'should count as synced once it has %s',
    (fulfillmentState) => {
      expect(deriveOrderHealth({ ...base, handledInOpenLinker: handled, fulfillmentState }).key).toBe(
        'synced'
      );
    }
  );

  it('should not move a shipped order that OpenLinker does not handle', () => {
    expect(deriveOrderHealth({ ...base, fulfillmentState: 'delivered' }).key).toBe('awaiting_dispatch');
  });

  it('should still put a failed destination first', () => {
    expect(
      deriveOrderHealth({
        ...base,
        syncStatus: [status({ status: 'failed' })],
        handledInOpenLinker: handled,
        fulfillmentState: 'delivered',
      }).key
    ).toBe('needs_attention');
  });
});

describe('syncCellLabel', () => {
  it('leads with failures when present', () => {
    expect(syncCellLabel(rollupSyncStatus([status({ status: 'failed' })]))).toBe('1 of 1 failed');
  });
  it('reports synced count otherwise', () => {
    expect(
      syncCellLabel(rollupSyncStatus([status({ status: 'synced' }), status({ status: 'syncing' })]))
    ).toBe('1 of 2 synced');
  });
  it('surfaces the skipped count alongside the synced count', () => {
    expect(
      syncCellLabel(
        rollupSyncStatus([status({ status: 'synced' }), status({ status: 'skipped_cancelled' })])
      )
    ).toBe('1 of 2 synced (1 skipped)');
  });
  it('handles no destinations', () => {
    expect(syncCellLabel(rollupSyncStatus([]))).toBe('No destinations');
  });
  it('says the order is handled in OpenLinker when it has live work and no destinations (#3482)', () => {
    expect(
      syncCellLabel(rollupSyncStatus([]), null, { stage: 'to-pack', workCount: 1 })
    ).toBe('In OpenLinker');
  });
  it('lets handled-in-OpenLinker win over a routed-nowhere reason (#3482 / #2703)', () => {
    expect(
      syncCellLabel(rollupSyncStatus([]), 'routed-to-no-destination', {
        stage: 'packing',
        workCount: 1,
      })
    ).toBe('In OpenLinker');
  });
  it('keeps the routed-nowhere label when the order has no work (#2703)', () => {
    expect(syncCellLabel(rollupSyncStatus([]), 'routed-to-no-destination')).toBe('Routed nowhere');
  });
  it('leaves an order that has destinations untouched by the handled field (#3482)', () => {
    expect(
      syncCellLabel(rollupSyncStatus([status({ status: 'synced' })]), null, {
        stage: 'packed',
        workCount: 1,
      })
    ).toBe('1 of 1 synced');
  });
});

describe('healthLabel for an order OpenLinker handles itself (#3482)', () => {
  it('should not say "No destinations" when the order has live work', () => {
    expect(healthLabel('unknown', { stage: 'packed', workCount: 1 })).toBe('In OpenLinker');
  });
  it('should keep "No destinations" for an order with no work', () => {
    expect(healthLabel('unknown')).toBe('No destinations');
  });
  it('should not touch any other level', () => {
    expect(healthLabel('healthy', { stage: 'packed', workCount: 1 })).toBe('Synced');
  });
});

describe('deriveFulfillment + fulfillmentLabel', () => {
  it('is unavailable without a shipping capability', () => {
    expect(deriveFulfillment(['dispatched'], false)).toBe('unavailable');
    expect(fulfillmentLabel('unavailable')).toBe('Not tracked');
  });

  it('is not-shipped when capable but no shipment exists', () => {
    expect(deriveFulfillment(null, true)).toBe('not-shipped');
    expect(deriveFulfillment([], true)).toBe('not-shipped');
  });

  /**
   * PRE-#2727 THIS ASSERTED `'delivered'` ("prefers delivered over in-flight
   * states"). That was the defect: an order with one parcel delivered and one
   * still in transit reported as fully delivered. An in-progress shipment now
   * outranks a delivered sibling, matching the BE twin.
   */
  it('reports dispatched when a delivered parcel has an in-flight sibling (#2727)', () => {
    expect(deriveFulfillment(['dispatched', 'delivered'], true)).toBe('dispatched');
    expect(deriveFulfillment(['delivered', 'generated'], true)).toBe('dispatched');
  });

  it('reports delivered when every shipment is finished and one delivered', () => {
    expect(deriveFulfillment(['delivered'], true)).toBe('delivered');
    expect(deriveFulfillment(['cancelled', 'delivered'], true)).toBe('delivered');
  });

  it('reports dispatched for generated / dispatched / in-transit', () => {
    expect(deriveFulfillment(['generated'], true)).toBe('dispatched');
    expect(deriveFulfillment(['in-transit'], true)).toBe('dispatched');
  });

  it('reports failed only when every shipment is terminal-bad', () => {
    expect(deriveFulfillment(['failed', 'cancelled'], true)).toBe('failed');
    expect(fulfillmentLabel('failed')).toBe('Dispatch failed');
  });
});

describe('totalUnits', () => {
  it('sums item quantities', () => {
    expect(totalUnits([{ quantity: 2 }, { quantity: 3 }])).toBe(5);
    expect(totalUnits([])).toBe(0);
  });
});

describe('slaBadge (#1108)', () => {
  it('returns null when there is nothing to show (none / absent)', () => {
    expect(slaBadge('none')).toBeNull();
    expect(slaBadge(undefined)).toBeNull();
  });

  it('maps each actionable bucket to its label + tone', () => {
    expect(slaBadge('overdue')).toEqual({ label: 'Overdue', tone: 'error' });
    expect(slaBadge('at_risk')).toEqual({ label: 'At risk', tone: 'warning' });
    expect(slaBadge('on_track')).toEqual({ label: 'On track', tone: 'success' });
  });
});

describe('fulfillmentBadge (#1108)', () => {
  it('treats absent (NULL) as not-shipped', () => {
    expect(fulfillmentBadge(undefined)).toEqual({ label: 'Not shipped', tone: 'neutral' });
  });

  it('maps each rollup value to its label + tone', () => {
    expect(fulfillmentBadge('not-shipped')).toEqual({ label: 'Not shipped', tone: 'neutral' });
    expect(fulfillmentBadge('dispatched')).toEqual({ label: 'Dispatched', tone: 'info' });
    expect(fulfillmentBadge('delivered')).toEqual({ label: 'Delivered', tone: 'success' });
    expect(fulfillmentBadge('failed')).toEqual({ label: 'Dispatch failed', tone: 'error' });
  });
});

describe('unrecognised state degradation (#2678)', () => {
  // An unrecognised value is reachable without any bug in the union: a rolling
  // deploy ships a new backend member before the browser bundle, a stale cached
  // bundle outlives a deploy, or a cached API response is replayed. `GET /orders`
  // is not schema-parsed, so the value arrives verbatim.
  it('renders a neutral badge naming the value, rather than throwing', () => {
    expect(fulfillmentBadge('teleported')).toEqual({
      label: 'Unknown (teleported)',
      tone: 'neutral',
    });
  });

  it('never reports an unrecognised fulfillment state as not-shipped', () => {
    // The tempting one-character fix (`?? 'not-shipped'` widened to cover the
    // miss) would say "Not shipped" about an order in an unknown state. Absent
    // and unrecognised must stay distinguishable.
    const unknown = fulfillmentBadge('teleported');
    expect(unknown).not.toEqual(fulfillmentBadge(undefined));
    expect(unknown.label).not.toBe('Not shipped');
  });

  it('truncates a pathological value so one row cannot wreck the pill', () => {
    const badge = fulfillmentBadge('x'.repeat(200));
    expect(badge.tone).toBe('neutral');
    expect(badge.label).toBe(`Unknown (${'x'.repeat(15)}…)`);
  });

  it('says only what is true when the value is blank, rather than quoting nothing', () => {
    // `Unknown ()` claims to name the offending value and names nothing. A
    // JSON "" is a real degenerate wire value, so both resolvers must reach the
    // same answer for it — `slaBadge` previously swallowed it via `!slaState`
    // into the same result as `none`, i.e. "no badge, nothing is wrong".
    expect(fulfillmentBadge('')).toEqual({ label: 'Unknown', tone: 'neutral' });
    expect(fulfillmentBadge('   ')).toEqual({ label: 'Unknown', tone: 'neutral' });
    expect(slaBadge('')).toEqual({ label: 'Unknown', tone: 'neutral' });
    // Absent still means absent, on both.
    expect(slaBadge(undefined)).toBeNull();
    expect(fulfillmentBadge(undefined)).toEqual({ label: 'Not shipped', tone: 'neutral' });
  });

  it('surfaces an unrecognised SLA bucket instead of silently dropping it', () => {
    // This one never crashed — every call site guards on `sla ?`, so an
    // unrecognised bucket rendered nothing at all. A silent drop of the signal
    // is its own defect: `none` legitimately means "no badge", so collapsing an
    // unknown bucket into it makes the two indistinguishable.
    expect(slaBadge('quantum')).toEqual({
      label: 'Unknown (quantum)',
      tone: 'neutral',
    });
    expect(slaBadge('none')).toBeNull();
  });
});

// The browser half of a rule implemented twice (#3482). This table is the FE
// MIRROR of `ORDER_HEALTH_FIXTURES` (`@openlinker/core/orders/testing`): the
// integration spec runs every row through the SQL twin
// (`OrderRecordRepository.IS_SYNCED_HEALTH`), this runs the same rows through
// `deriveOrderHealth`. `scripts/check-handled-in-openlinker-mirror.mjs` holds the
// two tables to the same names and expectations, so a case added on one side only
// fails the build. `fulfillmentState` ABSENT is the backend's NULL - the state of
// every order that has not shipped.
describe('deriveOrderHealth - shared health fixtures (#3482)', () => {
  interface HealthFixtureRow {
    name: string;
    recordStatus: 'ready' | 'awaiting_mapping' | 'source_deleted';
    syncStatuses: OrderSyncStatus['status'][];
    fulfillmentState: OrderRecord['fulfillmentState'];
    liveWork: boolean;
    destinationRoutingBlockReason?: OrderRecord['destinationRoutingBlockReason'];
    expected: ReturnType<typeof deriveOrderHealth>['key'];
  }

  const FIXTURES: HealthFixtureRow[] = [
    {
      name: 'a deleted source order',
      recordStatus: 'source_deleted',
      syncStatuses: [],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'source_deleted',
    },
    {
      name: 'an order waiting for a catalogue mapping',
      recordStatus: 'awaiting_mapping',
      syncStatuses: [],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'awaiting_mapping',
    },
    {
      name: 'a destination failed',
      recordStatus: 'ready',
      syncStatuses: ['failed'],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'needs_attention',
    },
    {
      name: 'a failed destination beside a synced one',
      recordStatus: 'ready',
      syncStatuses: ['failed', 'synced'],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'needs_attention',
    },
    {
      name: 'a destination synced',
      recordStatus: 'ready',
      syncStatuses: ['synced'],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'synced',
    },
    {
      name: 'destinations only pending',
      recordStatus: 'ready',
      syncStatuses: ['pending'],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'awaiting_dispatch',
    },
    {
      name: 'no destination and nothing shipped',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: undefined,
      liveWork: false,
      expected: 'awaiting_dispatch',
    },
    {
      name: 'on the pack bench with no shipment yet (fulfillmentState NULL)',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: undefined,
      liveWork: true,
      expected: 'awaiting_dispatch',
    },
    {
      name: 'on the pack bench, shipment state not-shipped',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'not-shipped',
      liveWork: true,
      expected: 'awaiting_dispatch',
    },
    {
      name: 'handled and dispatched',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'dispatched',
      liveWork: true,
      expected: 'synced',
    },
    {
      name: 'handled and delivered',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'delivered',
      liveWork: true,
      expected: 'synced',
    },
    {
      name: 'shipped by a marketplace with no work of ours',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'delivered',
      liveWork: false,
      expected: 'awaiting_dispatch',
    },
    {
      name: 'handled and dispatched, but a destination failed',
      recordStatus: 'ready',
      syncStatuses: ['failed'],
      fulfillmentState: 'dispatched',
      liveWork: true,
      expected: 'needs_attention',
    },

    // --- shipped with nothing to copy it to (#4578) --------------------------
    {
      name: 'kept in the source shop and dispatched (nothing to copy it to)',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'dispatched',
      liveWork: false,
      destinationRoutingBlockReason: 'no-destination-configured',
      expected: 'synced',
    },
    {
      name: 'kept in the source shop and delivered',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'delivered',
      liveWork: false,
      destinationRoutingBlockReason: 'no-destination-configured',
      expected: 'synced',
    },
    {
      name: 'kept in the source shop with no shipment yet (fulfillmentState NULL)',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: undefined,
      liveWork: false,
      destinationRoutingBlockReason: 'no-destination-configured',
      expected: 'awaiting_dispatch',
    },
    {
      name: 'kept in the source shop, shipment state not-shipped',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'not-shipped',
      liveWork: false,
      destinationRoutingBlockReason: 'no-destination-configured',
      expected: 'awaiting_dispatch',
    },
    // Only the "nothing to copy it to" fact counts: an order that still owes a
    // copy, or that a router decided about, keeps its old bucket.
    {
      name: 'a destination exists but is switched off, order dispatched',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'dispatched',
      liveWork: false,
      destinationRoutingBlockReason: 'no-active-destination',
      expected: 'awaiting_dispatch',
    },
    {
      name: 'a router sent the order nowhere, order delivered',
      recordStatus: 'ready',
      syncStatuses: [],
      fulfillmentState: 'delivered',
      liveWork: false,
      destinationRoutingBlockReason: 'routed-to-no-destination',
      expected: 'awaiting_dispatch',
    },
  ];

  it('should hold at least one fixture, or the loop below asserts nothing', () => {
    expect(FIXTURES.length).toBeGreaterThan(0);
  });

  it.each(FIXTURES)('should classify $name as $expected', (fixture) => {
    const record = order({
      recordStatus: fixture.recordStatus,
      fulfillmentState: fixture.fulfillmentState,
      syncStatus: fixture.syncStatuses.map((status, i) =>
        syncEntry({ destinationConnectionId: `conn_${i}`, status })
      ),
      ...(fixture.liveWork && { handledInOpenLinker: { stage: 'to-pack', workCount: 1 } }),
      ...(fixture.destinationRoutingBlockReason !== undefined && {
        destinationRoutingBlockReason: fixture.destinationRoutingBlockReason,
      }),
    });

    expect(deriveOrderHealth(record).key).toBe(fixture.expected);
  });
});

/**
 * Test fixtures for a hydrated return (#4624). One place for the shape, so a
 * new required field breaks one factory instead of every test that built its own.
 *
 * @module apps/web/src/features/returns/testing
 */
import type { ReturnDetail, ReturnLine } from '../api/returns.types';

export const FIXTURE_RETURN_ID = 'ol_return_1';
export const FIXTURE_LINE_ID = 'ol_line_1';

export function makeReturnLine(overrides: Partial<ReturnLine> = {}): ReturnLine {
  return {
    id: FIXTURE_LINE_ID,
    lineIndex: 0,
    externalLineId: 'L-1',
    resolvedOrderLineId: null,
    offerId: null,
    sku: 'SKU-1',
    name: 'Wireless Mouse',
    reason: 'withdrawal',
    quantityAdvised: 5,
    quantityReceived: 5,
    quantityRestocked: 0,
    quantityScrapped: 0,
    custodyState: 'received',
    moneyState: 'pending',
    disposition: null,
    receivedAt: '2026-01-01T00:00:00.000Z',
    disposedAt: null,
    note: null,
    ...overrides,
  };
}

export function makeReturnDetail(overrides: Partial<ReturnDetail> = {}): ReturnDetail {
  return {
    id: FIXTURE_RETURN_ID,
    counters: {
      lineCount: 1,
      notReturnedLineCount: 0,
      quantityAdvised: 5,
      notReturnedQuantityAdvised: 0,
      quantityReceived: 5,
      quantityRestocked: 0,
      quantityScrapped: 0,
    },
    sourceConnectionId: 'conn_source',
    externalReturnId: 'RET-1',
    internalOrderId: 'ol_order_1',
    externalOrderId: 'ORD-1',
    origin: 'source_ingested',
    bucket: 'attributed',
    rawStatus: 'PROCESSING',
    openedAt: '2026-01-01T00:00:00.000Z',
    authorizedAt: null,
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lines: [makeReturnLine()],
    droppedLineCount: 0,
    declineAvailability: { supported: true, reason: null },
    authorizeAvailability: { supported: false, reason: 'source-declares-no-authorize' },
    restockBlocked: null,
    restockBlocks: [],
    restockAttestations: [],
    refunds: [],
    orderCurrency: 'PLN',
    restockTargets: {
      [FIXTURE_LINE_ID]: {
        status: 'resolved',
        connectionId: 'conn_master',
        connectionName: 'Main PrestaShop',
        candidateCount: null,
      },
    },
    ...overrides,
  };
}


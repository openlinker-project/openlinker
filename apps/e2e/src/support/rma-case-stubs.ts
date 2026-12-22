/**
 * RMA v2: the return page for the mockup's smaller cases (#4624 E7 pixel pass) -
 * a return the channel refunded on its own, a request to accept, one the channel
 * cancelled, one an operator added. Each is one return with one line, no photos,
 * no messages and no order card, which is what those mockup screens show.
 *
 * @module support
 */
import type { Page } from '@playwright/test';
import { connectionId, stubConnections, type Channel } from './rma-list-stubs';
import { stubProductImages } from './rma-receive-stubs';
import { fixture, json, returnLine } from './rma-detail-stubs';

export interface ReturnCase {
  slug: string;
  number: string;
  orderNumber: string;
  channel: Channel;
  buyer: string;
  openedAt: string;
  origin?: 'source_ingested' | 'operator_authored';
  line: { name: string; sku: string; image: string; price: number; qty: number };
  /** Units received and put back on stock; 0 = the parcel has not arrived. */
  received: number;
  receivedAt?: string;
  refund?: { amount: string; at: string; by: 'channel' | 'openlinker' };
  cancelledAt?: string;
  /** The channel asks the seller to accept the return before any parcel. */
  request?: boolean;
  /** A complaint, with the facts its card shows. */
  complaint?: {
    deadlineAt: string;
    deadlineEffect: 'deemed-accepted' | 'channel-decides';
    customerWants: 'repair' | 'exchange' | 'refund' | 'partial_refund';
    itemReturn?: 'free_label' | 'seller_label' | 'custom' | 'not_required';
    itemReturnAt?: string;
  };
  /** The buyer's own words. */
  comment?: string;
}

export async function openCase(page: Page, c: ReturnCase): Promise<void> {
  const id = `ret-${c.slug}`;
  const orderId = `ord-${c.slug}`;
  const conn = connectionId(c.channel);
  const tpl = fixture('rma-detail-return.json');
  const received = c.received > 0;
  const detail = {
    ...tpl,
    id,
    origin: c.origin ?? 'source_ingested',
    sourceConnectionId: conn,
    externalReturnId: c.origin === 'operator_authored' ? null : c.number,
    internalOrderId: orderId,
    externalOrderId: c.orderNumber,
    rawStatus: 'OPEN',
    openedAt: c.openedAt,
    authorizedAt: c.request ? null : c.openedAt,
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: c.cancelledAt ?? null,
    kind: c.complaint ? 'complaint' : 'return',
    complaint: c.complaint
      ? {
          deadlineAt: c.complaint.deadlineAt,
          deadlineEffect: c.complaint.deadlineEffect,
          customerWants: c.complaint.customerWants,
          itemReturn: c.complaint.itemReturn ?? null,
          itemReturnAt: c.complaint.itemReturnAt ?? null,
          decision: null,
          decisionAt: null,
          decisionMessage: null,
        }
      : null,
    exchange: null,
    counters: null,
    restockBlocked: false,
    lines: [
      returnLine({
        id: 'l1',
        lineIndex: 0,
        externalLineId: 'l1',
        resolvedOrderLineId: 'o1',
        sku: c.line.sku,
        name: c.line.name,
        quantityAdvised: c.line.qty,
        quantityReceived: c.received,
        quantityRestocked: c.received,
        custodyState: received ? 'disposed' : 'advised',
        moneyState: c.refund ? 'refunded' : 'pending',
        disposition: received ? 'restock' : null,
        receivedAt: received ? c.receivedAt ?? c.openedAt : null,
        disposedAt: received ? c.receivedAt ?? c.openedAt : null,
        condition: received ? 'new' : null,
        sourceReasonLabel: null,
      }),
    ],
    // A return OpenLinker recorded has no channel to refuse it at.
    declineAvailability:
      c.origin === 'operator_authored'
        ? { supported: false, reason: 'no-source-return-id' }
        : { supported: true, reason: null },
    authorizeAvailability: { supported: c.request === true, reason: null },
    commissionClaimSupported: false,
    restockTargets: {},
    restockBlocks: [],
    refunds: c.refund
      ? [
          {
            id: 'rf1',
            amount: c.refund.amount,
            currency: 'PLN',
            recordedAt: c.refund.at,
            executedBy: c.refund.by,
            reason: 'withdrawal',
          },
        ]
      : [],
    orderCurrency: 'PLN',
    restockAttestations: [],
  };
  const view = {
    returnId: id,
    displayNumber: c.number,
    channelName: c.channel,
    platformType: c.channel.toLowerCase(),
    buyerName: c.buyer,
    buyerComment: c.comment ?? null,
    reasonLabel: null,
    kind: c.complaint ? 'complaint' : 'return',
    openedAt: c.openedAt,
    waybill: null,
    lines: [
      {
        id: 'l1',
        name: c.line.name,
        sku: c.line.sku,
        ean: null,
        imageUrl: `/products/${c.line.image}/images/0`,
        quantityOrdered: c.line.qty,
        unitPriceGross: c.line.price,
        quantityAdvised: c.line.qty,
        quantityReceived: c.received,
        quantityRestocked: c.received,
        quantityScrapped: 0,
        quantitySetAside: 0,
        condition: received ? 'new' : null,
        setAsideReason: null,
        custodyState: received ? 'disposed' : 'advised',
        serialNumbers: [],
        restockTo: null,
        sourceRestocksOnReturn: false,
        components: [],
      },
    ],
  };
  await stubProductImages(page);
  await stubConnections(page);
  await page.route(
    (url) => url.pathname.endsWith(`/v1/returns/${id}`),
    (route) => json(route, detail)
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/returns/${id}/receive-view`),
    (route) => json(route, view)
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/returns/${id}/correction-proposal`),
    (route) => json(route, { outcome: 'no-invoice', changeId: null, opened: false, proposal: null })
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/returns/${id}/photos`),
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname.includes(`/v1/orders/${orderId}`),
    (route) => json(route, { message: 'none' }, 404)
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/buyer-messages/orders/${orderId}`),
    (route) => json(route, { message: 'none' }, 404)
  );
  await page.goto(`/returns/${id}`);
  await page.locator('.rv-page').waitFor();
  await page.waitForLoadState('networkidle');
}

export const CASES = {
  channelDone: {
    slug: 'a4519',
    number: 'A-4519-Z1',
    orderNumber: 'A-4519',
    channel: 'Allegro',
    buyer: 'Jan Mazur',
    openedAt: '2026-12-09T09:00:00.000Z',
    line: {
      name: 'Koszulka Adidas Essentials, szara, M',
      sku: 'OL-ADIDAS-IA4845',
      image: 'p-shirt',
      price: 129,
      qty: 1,
    },
    received: 0,
    refund: { amount: '129.00', at: '2026-12-16T10:00:00.000Z', by: 'channel' },
  },
  request: {
    slug: 'sh2240',
    number: 'SH-2240',
    orderNumber: 'SH-2240',
    channel: 'Shopify',
    buyer: 'Ola Nowak',
    openedAt: '2026-12-15T09:00:00.000Z',
    line: {
      name: 'Koszulka Adidas Essentials, szara, M',
      sku: 'OL-ADIDAS-IA4845',
      image: 'p-shirt',
      price: 129,
      qty: 1,
    },
    received: 0,
    request: true,
  },
  cancelled: {
    slug: 'e2318',
    number: 'E-2318-Z1',
    orderNumber: 'E-2318',
    channel: 'Erli',
    buyer: 'Marek Wilk',
    openedAt: '2026-12-01T09:00:00.000Z',
    line: {
      name: 'Kubek emaliowany 300 ml, biały',
      sku: 'OL-MUG-LIN-300',
      image: 'p-mug',
      price: 14.99,
      qty: 1,
    },
    received: 0,
    cancelledAt: '2026-12-15T09:00:00.000Z',
  },
  ps: {
    slug: 'ps1042',
    number: 'PS-1042-Z1',
    orderNumber: 'PS-1042',
    channel: 'PrestaShop',
    buyer: 'Karolina Sowa',
    openedAt: '2026-12-14T09:00:00.000Z',
    origin: 'operator_authored',
    line: {
      name: 'Mydło naturalne, klasyczne',
      sku: 'OL-SOAP-NATURAL',
      image: 'p-soap',
      price: 19.9,
      qty: 2,
    },
    received: 2,
    receivedAt: '2026-12-16T09:00:00.000Z',
  },
  complaint: {
    slug: 's1088',
    number: 'S-1088-R1',
    orderNumber: '1088',
    channel: 'Shoper',
    buyer: 'Piotr Zieliński',
    openedAt: '2026-12-05T09:00:00.000Z',
    origin: 'operator_authored',
    line: {
      name: 'Kurtka zimowa Helly Hansen, L',
      sku: 'HH-JACKET-L',
      image: 'p-jacket',
      price: 459,
      qty: 1,
    },
    received: 0,
    comment: 'Zamek pękł po tygodniu noszenia, nie da się zapiąć kurtki.',
    complaint: {
      deadlineAt: '2026-12-24T09:00:00.000Z',
      deadlineEffect: 'deemed-accepted',
      customerWants: 'exchange',
    },
  },
  claimAllegro: {
    slug: 'a4588',
    number: 'A-4588-R1',
    orderNumber: 'A-4588',
    channel: 'Allegro',
    buyer: 'Tomasz Nowicki',
    openedAt: '2026-12-15T09:00:00.000Z',
    line: {
      name: 'Aparat Canon PowerShot SX740 HS',
      sku: 'OL-CANON-SX740LE',
      image: 'p-canon',
      price: 1449,
      qty: 1,
    },
    received: 0,
    comment: 'Obiektyw nie wysuwa się po włączeniu, na ekranie błąd E18.',
    complaint: {
      deadlineAt: '2026-12-30T09:00:00.000Z',
      deadlineEffect: 'channel-decides',
      customerWants: 'repair',
    },
  },
  claimAllegroDecide: {
    slug: 'a4588',
    number: 'A-4588-R1',
    orderNumber: 'A-4588',
    channel: 'Allegro',
    buyer: 'Tomasz Nowicki',
    openedAt: '2026-12-15T09:00:00.000Z',
    line: {
      name: 'Aparat Canon PowerShot SX740 HS',
      sku: 'OL-CANON-SX740LE',
      image: 'p-canon',
      price: 1449,
      qty: 1,
    },
    received: 1,
    receivedAt: '2026-12-19T09:00:00.000Z',
    comment: 'Obiektyw nie wysuwa się po włączeniu, na ekranie błąd E18.',
    complaint: {
      deadlineAt: '2026-12-30T09:00:00.000Z',
      deadlineEffect: 'channel-decides',
      customerWants: 'repair',
      itemReturn: 'free_label',
      itemReturnAt: '2026-12-16T09:00:00.000Z',
    },
  },
} as const satisfies Record<string, ReturnCase>;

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
  /** The channel's own status word, e.g. a dispute. */
  rawStatus?: string;
  declinedAt?: string;
  /** Units put on stock; defaults to every received unit. */
  restocked?: number;
  /** Units parked at receiving for a decision. */
  setAside?: { qty: number; reason: 'hold' | 'send_back' | 'repair' };
  /** The order behind the return, for the order card and the surplus address. */
  order?: { total: number; units: number; shipping: number; phone: string };
  /** The order's shipments, e.g. the label the surplus went back with. */
  shipments?: { id: string; tracking: string; at: string }[];
  /** The thread the page shows, with the channel's reply deadline. */
  thread?: {
    deadline: string | null;
    messages: { author: 'buyer' | 'seller'; text: string; at: string }[];
  };
}

function thread(
  c: ReturnCase,
  orderId: string,
  conn: string
): { contact: Record<string, unknown>; thread: Record<string, unknown> } {
  const contact = fixture('rma-detail-messages.json');
  const tpl = fixture('rma-detail-thread.json');
  const record = {
    ...(tpl.record as Record<string, unknown>),
    id: `thr-${c.slug}`,
    // A channel dispute is its claim thread; the dispute card answers only that one.
    kind: c.rawStatus?.includes('DISPUT') ? 'claim' : 'conversation',
    externalThreadId: `conv-${c.slug}`,
    internalOrderId: orderId,
    connectionId: conn,
    closed: false,
    claimStatus: null,
    claimReplyDeadlineAt: c.thread?.deadline ?? null,
  };
  return {
    contact: {
      ...contact,
      internalOrderId: orderId,
      capabilities: {
        ...(contact.capabilities as Record<string, unknown>),
        connectionId: conn,
        connectionName: c.channel,
        reply: 'message',
      },
      threads: [record],
    },
    thread: {
      ...tpl,
      record,
      messages: (c.thread?.messages ?? []).map((m, i) => ({
        externalMessageId: `m${i}`,
        author: m.author,
        text: m.text,
        createdAt: m.at,
        attachments: [],
      })),
    },
  };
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
    rawStatus: c.rawStatus ?? 'OPEN',
    openedAt: c.openedAt,
    authorizedAt: c.request ? null : c.openedAt,
    declinedAt: c.declinedAt ?? null,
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
        quantityRestocked: c.restocked ?? c.received,
        custodyState: !received
          ? 'advised'
          : (c.restocked ?? c.received) < c.received
            ? 'received'
            : 'disposed',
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
        quantityRestocked: c.restocked ?? c.received,
        quantityScrapped: 0,
        quantitySetAside: c.setAside?.qty ?? 0,
        condition: received ? 'new' : null,
        setAsideReason: c.setAside?.reason ?? null,
        custodyState: !received
          ? 'advised'
          : (c.restocked ?? c.received) < c.received
            ? 'received'
            : 'disposed',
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
  if (c.order) {
    const o = c.order;
    const tpl = fixture('rma-detail-order.json');
    const snap = tpl.orderSnapshot as Record<string, unknown>;
    const [first, ...rest] = c.buyer.split(' ');
    await page.route(
      (url) => url.pathname.endsWith(`/v1/orders/${orderId}`),
      (route) =>
        json(route, {
          ...tpl,
          internalOrderId: orderId,
          sourceConnectionId: conn,
          buyerTaxId: null,
          orderSnapshot: {
            ...snap,
            id: orderId,
            orderNumber: c.orderNumber,
            items: [
              {
                id: 'o1',
                sku: c.line.sku,
                name: c.line.name,
                price: c.line.price,
                quantity: o.units,
              },
            ],
            totals: {
              tax: 0,
              total: o.total,
              currency: 'PLN',
              shipping: o.shipping,
              subtotal: o.total - o.shipping,
            },
            paymentStatus: 'paid',
            shippingAddress: {
              firstName: first,
              lastName: rest.join(' '),
              city: 'Kraków',
              country: 'PL',
              address1: 'ul. Długa 12/4',
              postalCode: '31-147',
              phone: o.phone,
            },
            billingAddress: null,
          },
        })
    );
  }
  await page.route(
    (url) => url.pathname.endsWith('/v1/shipments'),
    (route) =>
      json(route, {
        items: (c.shipments ?? []).map((sh) => ({
          id: sh.id,
          orderId,
          customerId: null,
          connectionId: 'conn-inpost',
          shippingMethod: 'paczkomat',
          status: 'generated',
          direction: 'outbound',
          providerShipmentId: sh.tracking,
          paczkomatId: null,
          sourceDeliveryMethodId: null,
          deliveryIntent: 'pickup_point',
          trackingNumber: sh.tracking,
          providerCode: null,
          errorMessage: null,
          createdAt: sh.at,
          updatedAt: sh.at,
        })),
        total: c.shipments?.length ?? 0,
        limit: 50,
        offset: 0,
      })
  );

  await page.route(
    (url) => url.pathname.endsWith(`/v1/buyer-messages/orders/${orderId}`),
    (route) =>
      c.thread
        ? json(route, thread(c, orderId, conn).contact)
        : json(route, { message: 'none' }, 404)
  );
  if (c.thread) {
    await page.route(
      (url) => url.pathname.endsWith(`/v1/buyer-messages/threads/thr-${c.slug}`),
      (route) => json(route, thread(c, orderId, conn).thread)
    );
  }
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
  dispute: {
    slug: 'a4502',
    number: 'A-4502-Z1',
    orderNumber: 'A-4502',
    channel: 'Allegro',
    buyer: 'Marta Lis',
    openedAt: '2026-12-12T09:00:00.000Z',
    line: {
      name: 'Plecak miejski 20 l, grafitowy',
      sku: 'OL-BAG-20',
      image: 'p-shirt',
      price: 249,
      qty: 1,
    },
    received: 1,
    receivedAt: '2026-12-16T09:00:00.000Z',
    rawStatus: 'DISPUTE',
    declinedAt: '2026-12-17T09:00:00.000Z',
    thread: {
      deadline: '2026-12-23T09:00:00.000Z',
      messages: [
        {
          author: 'buyer',
          text: 'Odmówiliście zwrotu, a plecak był nieużywany. Proszę o zwrot 249,00 zł.',
          at: '2026-12-18T09:05:00.000Z',
        },
        {
          author: 'seller',
          text: 'Plecak ma przetarcie na dnie, zdjęcia w załączniku.',
          at: '2026-12-18T13:30:00.000Z',
        },
        {
          author: 'buyer',
          text: 'Przetarcie było już przy odbiorze. Zgłaszam to do Allegro.',
          at: '2026-12-20T07:47:00.000Z',
        },
      ],
    },
  },
  overHold: {
    slug: 'e2291',
    number: 'E-2291-Z1',
    orderNumber: 'E-2291',
    channel: 'Erli',
    buyer: 'Kamil Wrona',
    openedAt: '2026-12-11T09:00:00.000Z',
    line: {
      name: 'Kubek emaliowany 300 ml, biały',
      sku: 'OL-MUG-LIN-300',
      image: 'p-mug',
      price: 14.99,
      qty: 3,
    },
    received: 3,
    receivedAt: '2026-12-16T09:00:00.000Z',
    order: { total: 149.9, units: 10, shipping: 0, phone: '+48 601 482 937' },

    restocked: 2,
    setAside: { qty: 1, reason: 'hold' },
    thread: { deadline: null, messages: [] },
  },
  overAdd: {
    slug: 'e2291',
    number: 'E-2291-Z1',
    orderNumber: 'E-2291',
    channel: 'Erli',
    buyer: 'Kamil Wrona',
    openedAt: '2026-12-11T09:00:00.000Z',
    line: {
      name: 'Kubek emaliowany 300 ml, biały',
      sku: 'OL-MUG-LIN-300',
      image: 'p-mug',
      price: 14.99,
      qty: 3,
    },
    received: 3,
    receivedAt: '2026-12-16T09:00:00.000Z',
    order: { total: 149.9, units: 10, shipping: 0, phone: '+48 601 482 937' },
  },
  overBack: {
    slug: 'e2291',
    number: 'E-2291-Z1',
    orderNumber: 'E-2291',
    channel: 'Erli',
    buyer: 'Kamil Wrona',
    openedAt: '2026-12-11T09:00:00.000Z',
    line: {
      name: 'Kubek emaliowany 300 ml, biały',
      sku: 'OL-MUG-LIN-300',
      image: 'p-mug',
      price: 14.99,
      qty: 3,
    },
    received: 3,
    receivedAt: '2026-12-16T09:00:00.000Z',
    order: { total: 149.9, units: 10, shipping: 0, phone: '+48 601 482 937' },

    restocked: 2,
    setAside: { qty: 1, reason: 'send_back' },
  },
  overSent: {
    slug: 'e2291',
    number: 'E-2291-Z1',
    orderNumber: 'E-2291',
    channel: 'Erli',
    buyer: 'Kamil Wrona',
    openedAt: '2026-12-11T09:00:00.000Z',
    line: {
      name: 'Kubek emaliowany 300 ml, biały',
      sku: 'OL-MUG-LIN-300',
      image: 'p-mug',
      price: 14.99,
      qty: 3,
    },
    received: 3,
    receivedAt: '2026-12-16T09:00:00.000Z',
    order: { total: 149.9, units: 10, shipping: 0, phone: '+48 601 482 937' },

    restocked: 2,
    setAside: { qty: 1, reason: 'send_back' },
    shipments: [{ id: 'sh-back', tracking: '6325 0012 8812 9930', at: '2026-12-16T12:00:00.000Z' }],
  },
} as const satisfies Record<string, ReturnCase>;

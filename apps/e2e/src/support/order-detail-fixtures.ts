/**
 * Order detail visual fixtures (#4286)
 *
 * Three sample orders (ready to ship, on hold, cancelled) and an answer for every
 * API read the order page makes, so `tests/orders/order-detail-visual.spec.ts`
 * renders the real page with the same people, amounts and dates on every run and
 * reads nothing from the stack. The orders are the ones in the approved mockup.
 *
 * @module support
 */
import type { Page, Route } from '@playwright/test';

export const ORDER_SITUATIONS = ['ready', 'held', 'cancelled'] as const;
export type OrderSituation = (typeof ORDER_SITUATIONS)[number];

interface SampleOrder {
  id: string;
  number: string;
  first: string;
  last: string;
  street: string;
  post: string;
  city: string;
  /** The instant the page is rendered at, so "1 day ago" and the ship-by state are stable. */
  now: string;
  placedAt: string;
  total: number;
  items: { id: string; sku: string; name: string; price: number; quantity: number }[];
  locker: string;
  dispatchByAt: string;
  cancelledAt: string | null;
  displayStatus: { kind: string; reason: string };
  lifecyclePhase: string;
}

const SHIPPING = 10.95;
const ALLEGRO = '00000000-0000-4000-8000-0000000000a2';
const INPOST = '00000000-0000-4000-8000-0000000000a1';
const INFAKT = '00000000-0000-4000-8000-0000000000a3';

export const SAMPLE_ORDERS: Readonly<Record<OrderSituation, SampleOrder>> = {
  ready: {
    id: 'ol_order_9a1c7e22c8d44f10a1b73be0d6f2a590',
    number: '9a1c7e22',
    first: 'Ewa',
    last: 'Lewandowska',
    street: 'ul. Kwiatowa 5',
    post: '30-001',
    city: 'Kraków',
    now: '2026-11-13T18:20:00.000Z',
    placedAt: '2026-11-12T18:20:00.000Z',
    total: 142.4,
    items: [
      { id: 'l1', sku: '7783019920', name: 'Świeca sojowa Cedr i Mech 220g', price: 49, quantity: 2 },
      { id: 'l2', sku: '7783019931', name: 'Zapach do szafy lawenda', price: 33.45, quantity: 1 },
    ],
    locker: 'KRA044M',
    dispatchByAt: '2026-11-14T23:59:00.000Z',
    cancelledAt: null,
    displayStatus: { kind: 'todo', reason: 'no-label' },
    lifecyclePhase: 'ready',
  },
  held: {
    id: 'ol_order_e8a14c706c114f8abb023d9be71ac0d4',
    number: 'e8a14c70',
    first: 'Marek',
    last: 'Zieliński',
    street: 'ul. Długa 18',
    post: '80-831',
    city: 'Gdańsk',
    now: '2026-11-13T15:30:00.000Z',
    placedAt: '2026-11-11T15:30:00.000Z',
    total: 108.95,
    items: [{ id: 'l1', sku: '7786003300', name: 'Mydło naturalne 3-pak', price: 49, quantity: 2 }],
    locker: 'GDA10M',
    dispatchByAt: '2026-11-13T23:59:00.000Z',
    cancelledAt: null,
    displayStatus: { kind: 'hold', reason: 'held' },
    lifecyclePhase: 'held',
  },
  cancelled: {
    id: 'ol_order_46d41800b1c311f88843c1be75cc2239',
    number: '46d41800',
    first: 'Joanna',
    last: 'Kamińska',
    street: 'ul. Lipowa 7',
    post: '20-020',
    city: 'Lublin',
    now: '2026-09-17T14:00:00.000Z',
    placedAt: '2026-09-16T13:39:00.000Z',
    total: 60.94,
    items: [
      { id: 'l1', sku: '7781925023', name: 'Pierścionek z żywicy z suszonymi kwiatami', price: 49.99, quantity: 1 },
    ],
    locker: 'LUB012M',
    dispatchByAt: '2026-09-18T23:59:00.000Z',
    cancelledAt: '2026-09-17T10:02:00.000Z',
    displayStatus: { kind: 'off', reason: 'cancelled' },
    lifecyclePhase: 'cancelled',
  },
};

function connection(id: string, name: string, platformType: string, capabilities: string[]): Record<string, unknown> {
  return {
    id,
    name,
    platformType,
    status: 'active',
    config: {},
    credentialsBacked: true,
    credentialsStored: true,
    enabledCapabilities: capabilities,
    supportedCapabilities: capabilities,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const CONNECTIONS = [
  connection(ALLEGRO, 'Allegro', 'allegro', ['OrderSource', 'OfferManager']),
  connection(INPOST, 'InPost', 'inpost', ['ShippingProviderManager']),
  connection(INFAKT, 'inFakt', 'infakt', ['Invoicing']),
];

/** A full `OrderRecord` response. Field names follow `libs/core` order records. */
function orderRecord(d: SampleOrder): Record<string, unknown> {
  const cancelled = d.cancelledAt !== null;
  const hold =
    d.lifecyclePhase === 'held'
      ? {
          id: '00000000-0000-4000-8000-000000000001',
          internalOrderId: d.id,
          reason: 'fraud-review',
          note: null,
          placedByUserId: null,
          placedByService: 'system',
          placedAt: '2026-11-11T15:32:00.000Z',
          releasedAt: null,
        }
      : null;
  const address = {
    firstName: d.first,
    lastName: d.last,
    address1: d.street,
    postalCode: d.post,
    city: d.city,
    country: 'PL',
  };
  return {
    internalOrderId: d.id,
    customerId: `ol_customer_${d.number}`,
    sourceConnectionId: ALLEGRO,
    sourceEventId: '1790290045120987',
    editedInOpenLinker: false,
    editsNeedAttention: false,
    syncStatus: [],
    syncAttempts: [],
    recordStatus: 'ready',
    mappingFailureReason: null,
    createdAt: d.placedAt,
    updatedAt: d.cancelledAt ?? d.placedAt,
    dispatchByAt: d.dispatchByAt,
    cancelledAt: d.cancelledAt,
    packedAt: null,
    packedByUserId: null,
    hasBuyerNote: false,
    buyerNoteState: 'none',
    buyerNotePreview: null,
    buyerNoteReadAt: null,
    buyerNoteAcknowledgements: [],
    edits: null,
    fulfillmentState: 'not-shipped',
    slaState: 'ok',
    lifecyclePhase: d.lifecyclePhase,
    displayStatus: d.displayStatus,
    parcel: null,
    sourceDeliveryMethodId: 'inpost-locker',
    sourceDeliveryMethodName: 'Allegro Paczkomaty InPost',
    activeHoldReason: hold ? hold.reason : null,
    activeHold: hold,
    holdHistory: hold ? [hold] : [],
    paymentMethod: 'online',
    paymentWriteback: [],
    omsAttention: [],
    reservationShortfalls: [],
    tagIds: [],
    deliveryResolution: {
      source: 'rule',
      processorKind: 'ol_managed_carrier',
      processorConnectionId: INPOST,
      processorAvailable: true,
      parcelProfile: null,
    },
    deliveryRider: { rider: 'none' },
    salesDocument: {
      orderId: d.id,
      documentKind: 'invoice',
      document: null,
      blockReason: null,
      unresolvedReason: null,
      blockDetail: null,
      blockParams: null,
      otherRecords: [],
      matchedRule: null,
      afterIssueAttention: null,
    },
    orderSnapshot: {
      id: d.id,
      orderNumber: d.number,
      externalOrderId: d.number,
      status: cancelled ? 'cancelled' : 'processing',
      placedAt: d.placedAt,
      createdAt: d.placedAt,
      updatedAt: d.placedAt,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      deliverySmart: false,
      items: d.items.map((i) => ({ ...i, taxRate: '23', productRef: null })),
      totals: {
        subtotal: Number((d.total - SHIPPING).toFixed(2)),
        shipping: SHIPPING,
        tax: 0,
        total: d.total,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
      shipping: { methodId: 'inpost-locker', methodName: 'Allegro Paczkomaty InPost' },
      pickupPoint: {
        id: d.locker,
        name: `Paczkomat ${d.locker}`,
        description: 'Wybrany przez kupującego na Allegro',
      },
      shippingAddress: address,
      billingAddress: address,
      metadata: {},
    },
  };
}

const HELD_NOTE = {
  id: '00000000-0000-4000-8000-000000000002',
  internalOrderId: SAMPLE_ORDERS.held.id,
  authorUserId: 'u-1',
  authorUsername: 'Anna Nowak',
  body: 'Sprawdzamy, czy adres należy do kupującego. Nie pakować przed odpowiedzią.',
  showToPacker: true,
  editedAt: null,
  pinnedAt: null,
  createdAt: '2026-11-12T09:10:00.000Z',
  updatedAt: '2026-11-12T09:10:00.000Z',
};

/** The parts of `ROLE_PERMISSIONS` this page reads: a viewer holds the reads, an admin both. */
const READ_PERMISSIONS = [
  'connections:read', 'orders:read', 'products:read', 'listings:read', 'customers:read',
  'fulfillment:read', 'bench:read', 'shipments:read', 'invoices:read', 'sync:read', 'webhooks:read',
];
const ADMIN_PERMISSIONS = [
  ...READ_PERMISSIONS,
  'connections:write', 'orders:write', 'products:write', 'bench:write', 'shipments:write', 'gifts:write',
];
const EMPTY_PAGE = { items: [], entries: [], works: [], total: 0, limit: 20, offset: 0 };

type Answer = [path: RegExp, body: unknown];

/** First match wins. A read that is not listed answers 404, which the page already handles as "none". */
function answersFor(d: SampleOrder, viewer: boolean): Answer[] {
  return [
    [/\/auth\/refresh$/, { access_token: 'mock.mock.mock', token_type: 'Bearer', expires_in: 3600 }],
    [
      /\/auth\/me$/,
      {
        id: 'u-1',
        username: 'Anna Nowak',
        email: 'anna@example.com',
        role: viewer ? 'viewer' : 'admin',
        permissions: viewer ? READ_PERMISSIONS : ADMIN_PERMISSIONS,
        analyticsConsent: true,
        packStationLabel: null,
      },
    ],
    [/\/system\/config$/, { demoMode: false }],
    [/\/connections$/, CONNECTIONS],
    [new RegExp(`/orders/${SAMPLE_ORDERS.held.id}/notes$`), [HELD_NOTE]],
    [/\/orders\/ol_order_[0-9a-f]+$/, orderRecord(d)],
    [/\/orders\/ol_order_[0-9a-f]+\/invoice$/, undefined],
    [/\/orders\/ol_order_[0-9a-f]+\/.+$/, []],
    [
      /\/customers\/[^/]+$/,
      {
        id: `ol_customer_${d.number}`,
        internalCustomerId: `ol_customer_${d.number}`,
        firstName: d.first,
        lastName: d.last,
        normalizedEmail: '8awgqyk6a5@allegromail.pl',
        emailHash: '5f1c9ab2e07d',
        lastSeenAt: d.placedAt,
        lastSourceConnectionId: ALLEGRO,
        addresses: [],
        createdAt: d.placedAt,
        updatedAt: d.placedAt,
      },
    ],
    [/\/orders$/, { ...EMPTY_PAGE, total: 1 }],
    [/\/(shipments|returns|returns\/events|automations\/runs|fulfillment\/works|customers|listings|products|sync\/jobs|webhook-deliveries)$/, EMPTY_PAGE],
    [/\/(order-tags|fiscal-registrations|saved-views)$/, []],
    [/\/users\/packers$/, { packers: [] }],
  ];
}

/** Answers every API call of the page from the fixtures and fixes its clock and language. */
export async function openSampleOrder(
  page: Page,
  situation: OrderSituation,
  options: { theme?: 'light' | 'dark'; viewer?: boolean } = {},
): Promise<void> {
  const order = SAMPLE_ORDERS[situation];
  const answers = answersFor(order, options.viewer ?? false);
  await page.clock.setFixedTime(new Date(order.now));
  await page.addInitScript((theme) => {
    window.localStorage.setItem('openlinker.locale', 'pl');
    window.localStorage.setItem('openlinker.theme', theme);
  }, options.theme ?? 'light');
  await page.route('**/*', async (route: Route) => {
    const type = route.request().resourceType();
    if (type !== 'fetch' && type !== 'xhr' && type !== 'eventsource') return route.continue();
    const path = new URL(route.request().url()).pathname;
    const answer = answers.find(([pattern]) => pattern.test(path));
    if (answer?.[1] === undefined) {
      return route.fulfill({ status: 404, json: { message: 'Not found' } });
    }
    return route.fulfill({ json: answer[1] });
  });
  await page.goto(`/orders/${order.id}`);
}

/**
 * RMA v2: the returns list's rows, shared by the Playwright stubs
 * (`rma-list-stubs.ts`) and the mockup, which renders the real list with them
 * (#4624). No Playwright import here: the mockup bundle imports this file.
 *
 * @module support
 */
import { RMA_MOCKUP_NOW } from './rma-v2-constants';

/** Product pictures by mockup product key (`/products/p-shirt/images/0`), files in the mockup's `products/`. */
export const PRODUCT_IMAGE: Record<string, string> = {
  'p-shirt': 'OL-ADIDAS-IA4845.jpg',
  'p-soap': 'OL-SOAP-NATURAL.jpg',
  'p-soap-lav': 'OL-SOAP-NATURAL-LAV.jpg',
  'p-soap-rose': 'OL-SOAP-NATURAL-ROSE.jpg',
  'p-mug': 'OL-MUG-LIN-300.jpg',
  'p-drill': 'OL-BOSCH-GSR12V15.jpg',
  'p-canon': 'OL-CANON-SX740LE.jpg',
};

const DAY = 86_400_000;
export const at = (days: number): string =>
  new Date(new Date(RMA_MOCKUP_NOW).getTime() + days * DAY).toISOString();
/** A deadline on a calendar day, at the mockup clock's hour. */
const on = (isoDay: string): string => `${isoDay}T10:00:00.000Z`;

export const CHANNELS = [
  'Allegro',
  'Shoper',
  'Erli',
  'WooCommerce',
  'PrestaShop',
  'Amazon',
  'Shopify',
] as const;
export type Channel = (typeof CHANNELS)[number];
export const connectionId = (c: Channel): string =>
  `00000000-0000-4000-8000-00000000000${CHANNELS.indexOf(c) + 1}`;

export interface Row {
  number: string;
  channel: Channel;
  product: string;
  image?: string;
  more?: number;
  buyer?: string;
  amount?: number;
  kind?: 'return' | 'complaint';
  complaint?: { deadlineAt: string; deadlineEffect?: string; itemReturn?: string | null };
  received?: number;
  restocked?: number;
  advised?: number;
  refundDueAt?: string;
  orphan?: boolean;
  restockBlocked?: boolean;
  rawStatus?: string;
}

function item(r: Row): Record<string, unknown> {
  const received = r.received ?? 1;
  return {
    id: `ret-${r.number}`,
    sourceConnectionId: connectionId(r.channel),
    externalReturnId: r.number,
    internalOrderId: r.orphan ? null : `ord-${r.number}`,
    externalOrderId: r.orphan ? null : r.number,
    origin: 'source_ingested',
    bucket: r.orphan ? 'orphan' : 'attributed',
    rawStatus: r.rawStatus ?? 'DELIVERED',
    openedAt: at(-3),
    authorizedAt: r.rawStatus === 'REQUESTED' ? null : at(-3),
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    kind: r.kind ?? 'return',
    complaint: r.complaint
      ? {
          deadlineAt: r.complaint.deadlineAt,
          deadlineEffect: r.complaint.deadlineEffect ?? null,
          customerWants: 'refund',
          itemReturn: r.complaint.itemReturn === undefined ? 'free_label' : r.complaint.itemReturn,
          itemReturnAt: null,
          decision: null,
          decisionAt: null,
          decisionMessage: null,
        }
      : null,
    exchange: null,
    createdAt: at(-3),
    updatedAt: at(-1),
    counters: {
      lineCount: 1 + (r.more ?? 0),
      notReturnedLineCount: 0,
      quantityAdvised: r.advised ?? received,
      notReturnedQuantityAdvised: 0,
      quantityReceived: received,
      quantityRestocked: r.restocked ?? received,
      quantityScrapped: 0,
    },
    restockBlocked: r.restockBlocked ?? false,
    summary: {
      number: r.number,
      product: r.product,
      more: r.more ?? 0,
      imageUrl: r.image ? `/products/${r.image}/images/0` : null,
      amount: r.amount ?? null,
      currency: 'PLN',
      buyer: r.buyer ?? null,
      refundDueAt: r.refundDueAt ?? null,
    },
  };
}

export const TODO: Row[] = [
  {
    number: 'A-4471-Z1',
    channel: 'Allegro',
    product: 'Koszulka Adidas Essentials, M',
    more: 1,
    image: 'p-shirt',
    buyer: 'Anna Kowalska',
    amount: 197.99,
    refundDueAt: at(2),
  },
  {
    number: 'S-1088-R1',
    channel: 'Shoper',
    product: 'Kurtka zimowa Helly Hansen, L',
    buyer: 'Piotr Zieliński',
    amount: 459,
    kind: 'complaint',
    received: 0,
    complaint: { deadlineAt: at(3), deadlineEffect: 'deemed-accepted' },
  },
  {
    number: 'E-2291-Z1',
    channel: 'Erli',
    product: 'Kubek emaliowany 300 ml',
    more: 1,
    image: 'p-mug',
    buyer: 'Kamil Wrona',
    amount: 29.98,
    advised: 2,
    received: 3,
    restocked: 2,
    refundDueAt: at(7),
  },
  {
    number: 'W-5530-Z1',
    channel: 'WooCommerce',
    product: 'Wiertarko-wkrętarka Bosch GSR 12V-15',
    image: 'p-drill',
    buyer: 'Ewa Dąbrowska',
    amount: 499,
    restockBlocked: true,
    refundDueAt: on('2026-12-30'),
  },
  {
    number: 'AZ-8812-Z1',
    channel: 'Amazon',
    product: 'Aparat Canon PowerShot SX740 HS',
    image: 'p-canon',
    buyer: 'Tomasz Nowicki',
    amount: 1449,
    refundDueAt: on('2027-01-02'),
  },
  {
    number: 'A-4588-R1',
    channel: 'Allegro',
    product: 'Aparat Canon PowerShot SX740 HS',
    image: 'p-canon',
    buyer: 'Tomasz Nowicki',
    amount: 1449,
    kind: 'complaint',
    received: 0,
    complaint: { deadlineAt: on('2026-12-30'), itemReturn: null },
  },
  {
    number: 'SH-2240',
    channel: 'Shopify',
    product: 'Koszulka Adidas Essentials, M',
    image: 'p-shirt',
    buyer: 'Ola Nowak',
    amount: 129,
    received: 0,
    rawStatus: 'REQUESTED',
  },
  {
    number: 'PS-1042-Z1',
    channel: 'PrestaShop',
    product: 'Mydło naturalne, klasyczne',
    image: 'p-soap',
    buyer: 'Karolina Sowa',
    amount: 39.8,
    refundDueAt: on('2026-12-29'),
  },
  {
    number: 'A-4519-Z1',
    channel: 'Allegro',
    product: 'Koszulka Adidas Essentials, M',
    image: 'p-shirt',
    orphan: true,
  },
];
export const DISPUTE: Row[] = [
  {
    number: 'A-4502-R1',
    channel: 'Allegro',
    product: 'Plecak miejski Herschel',
    buyer: 'Marta Lis',
    amount: 249,
    kind: 'complaint',
    received: 0,
    rawStatus: 'DISPUTE',
    complaint: { deadlineAt: at(1) },
  },
];
export const TAB_COUNTS = { todo: 9, dispute: 1, transit: 6, closed: 214 };


export function listPage(rows: Row[], tabCounts: typeof TAB_COUNTS): Record<string, unknown> {
  return {
    items: rows.map(item),
    total: rows.length,
    limit: 50,
    offset: 0,
    counts: {
      total: rows.length,
      orphan: rows.filter((r) => r.orphan).length,
      attributed: rows.filter((r) => !r.orphan).length,
    },
    stageCounts: null,
    segmentCounts: null,
    tabCounts,
  };
}

/** The sales channels the mockup names, as connections. */
export function connection(name: Channel): Record<string, unknown> {
  // Allegro refunds from OpenLinker are opt-in per connection (#4624 E2).
  const optIn = name === 'Allegro' ? { refundsEnabled: true } : {};
  return {
    id: connectionId(name),
    platformType: name.toLowerCase(),
    name,
    status: 'active',
    config: optIn,
    credentialsBacked: true,
    credentialsStored: true,
    archivable: true,
    adapterKey: null,
    // The shop an exchange order goes to: the one channel that takes orders in.
    enabledCapabilities:
      name === 'PrestaShop' ? ['OrderSource', 'OrderProcessorManager'] : ['OrderSource'],
    supportedCapabilities: ['OrderSource'],
    variantGrouping: null,
    defaultRateLimit: null,
    createdAt: at(-30),
    updatedAt: at(-30),
    publicConfig: optIn,
  };
}


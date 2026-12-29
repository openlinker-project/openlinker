/**
 * RMA v2: the return page's reads, stubbed with the mockup's return A-4471-Z1
 * (#4624 E7 pixel pass), so the parity spec compares the page and not the data.
 * Templates are real API answers with personal data removed; each state
 * overrides the facts it shows.
 *
 * @module support
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';
import { connectionId, stubConnections } from './rma-list-stubs';
import { stubProductImages } from './rma-receive-stubs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(HERE, 'fixtures', name), 'utf8')) as Record<string, unknown>;
const PRODUCTS = resolve(HERE, '../../../../docs/plans/mockups/returns-rma-v2/products');

export const DETAIL_IDS = { main: 'ret-a4471', order: 'ord-a4471', thread: 'thr-a4471' } as const;
const ALLEGRO = connectionId('Allegro');

export const json = (route: Route, body: unknown, status = 200): Promise<void> =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export interface DetailFacts {
  /** Money state of every line. */
  money?: 'pending' | 'refunded' | 'triggered';
  refunded?: { amount: string; at: string } | null;
  company?: boolean;
  /** The correction issued and e-mailed, and the commission claim filed, at this instant. */
  settledAt?: string;
}

const RECEIVED = '2026-12-15T10:00:00.000Z';

export function returnLine(over: Record<string, unknown>): Record<string, unknown> {
  const tpl = (fixture('rma-detail-return.json').lines as Record<string, unknown>[])[0];
  return {
    ...tpl,
    offerId: null,
    reason: 'withdrawal',
    quantityAdvised: 1,
    quantityReceived: 1,
    quantityRestocked: 1,
    quantityScrapped: 0,
    quantitySetAside: 0,
    custodyState: 'disposed',
    moneyState: 'pending',
    disposition: 'restock',
    receivedAt: RECEIVED,
    disposedAt: RECEIVED,
    note: null,
    sourceReasonCode: null,
    sourceReasonLabel: 'Rozmiar nie pasuje',
    condition: 'new',
    setAsideReason: null,
    commissionClaimId: null,
    commissionClaimStatus: null,
    commissionClaimedAt: null,
    ...over,
  };
}

function detail(f: DetailFacts): Record<string, unknown> {
  const tpl = fixture('rma-detail-return.json');
  const money = f.money ?? 'pending';
  return {
    ...tpl,
    id: DETAIL_IDS.main,
    sourceConnectionId: ALLEGRO,
    externalReturnId: 'A-4471-Z1',
    internalOrderId: DETAIL_IDS.order,
    externalOrderId: 'A-4471',
    rawStatus: 'DELIVERED',
    openedAt: '2026-12-10T09:00:00.000Z',
    authorizedAt: '2026-12-10T09:00:00.000Z',
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    kind: 'return',
    complaint: null,
    exchange: null,
    counters: {
      lineCount: 2,
      notReturnedLineCount: 0,
      quantityAdvised: 2,
      notReturnedQuantityAdvised: 0,
      quantityReceived: 2,
      quantityRestocked: 2,
      quantityScrapped: 0,
    },
    restockBlocked: false,
    lines: [
      returnLine({
        id: 'u1',
        lineIndex: 0,
        externalLineId: 'u1',
        resolvedOrderLineId: 'o1',
        sku: 'OL-ADIDAS-IA4845',
        name: 'Koszulka Adidas Essentials, szara, M',
        moneyState: money,
        ...(f.settledAt
          ? {
              commissionClaimId: 'cc1',
              commissionClaimStatus: 'IN_PROGRESS',
              commissionClaimedAt: f.settledAt,
            }
          : {}),
      }),
      returnLine({
        id: 'set',
        lineIndex: 1,
        externalLineId: 'set',
        resolvedOrderLineId: 'o2',
        sku: 'OL-SOAP-SET-3',
        name: 'Zestaw mydeł, 3 sztuki',
        moneyState: money,
      }),
    ],
    declineAvailability: { supported: true, reason: null },
    authorizeAvailability: tpl.authorizeAvailability ?? null,
    commissionClaimSupported: true,
    restockTargets: {},
    restockBlocks: [],
    refunds: f.refunded
      ? [
          {
            id: 'rf1',
            amount: f.refunded.amount,
            currency: 'PLN',
            recordedAt: f.refunded.at,
            executedBy: 'openlinker',
            reason: 'withdrawal',
          },
        ]
      : [],
    orderCurrency: 'PLN',
    restockAttestations: [],
  };
}

function receiveView(): Record<string, unknown> {
  const line = (
    id: string,
    name: string,
    sku: string,
    image: string,
    price: number,
    components: unknown[] = []
  ): Record<string, unknown> => ({
    id,
    name,
    sku,
    ean: null,
    imageUrl: `/products/${image}/images/0`,
    quantityOrdered: 1,
    unitPriceGross: price,
    quantityAdvised: 1,
    quantityReceived: 1,
    quantityRestocked: 1,
    quantityScrapped: 0,
    quantitySetAside: 0,
    condition: 'new',
    setAsideReason: null,
    custodyState: 'disposed',
    serialNumbers: [],
    restockTo: null,
    sourceRestocksOnReturn: false,
    components,
  });
  return {
    returnId: DETAIL_IDS.main,
    displayNumber: 'A-4471-Z1',
    channelName: 'Allegro',
    platformType: 'allegro',
    buyerName: 'Anna Kowalska',
    buyerComment:
      'Koszulka jest za mała, zamówię rozmiar L. Mydła wracają, bo w zestawie było jedno różane, a mam uczulenie.',
    reasonLabel: 'Rozmiar nie pasuje',
    kind: 'return',
    openedAt: '2026-12-10T09:00:00.000Z',
    waybill: '6325 0012 8812 4471',
    lines: [
      line('u1', 'Koszulka Adidas Essentials, szara, M', 'OL-ADIDAS-IA4845', 'p-shirt', 129),
      line('set', 'Zestaw mydeł, 3 sztuki', 'OL-SOAP-SET-3', 'p-soap', 59, [
        {
          variantId: 'v-soap',
          name: 'Mydło naturalne, klasyczne',
          sku: 'OL-SOAP-NATURAL',
          ean: null,
          imageUrl: '/products/p-soap/images/0',
          perUnit: 1,
        },
      ]),
    ],
  };
}

function order(f: DetailFacts): Record<string, unknown> {
  const tpl = fixture('rma-detail-order.json');
  const snap = tpl.orderSnapshot as Record<string, unknown>;
  return {
    ...tpl,
    internalOrderId: DETAIL_IDS.order,
    sourceConnectionId: ALLEGRO,
    buyerTaxId: f.company ? '525-224-84-81' : null,
    orderSnapshot: {
      ...snap,
      id: DETAIL_IDS.order,
      orderNumber: 'A-4471',
      items: [
        {
          id: 'o1',
          sku: 'OL-ADIDAS-IA4845',
          name: 'Koszulka Adidas Essentials, szara, M',
          price: 129,
          quantity: 1,
        },
        { id: 'o2', sku: 'OL-SOAP-SET-3', name: 'Zestaw mydeł, 3 sztuki', price: 59, quantity: 1 },
        {
          id: 'o3',
          sku: 'OL-MUG-LIN-300',
          name: 'Kubek emaliowany 300 ml, biały',
          price: 20,
          quantity: 1,
        },
      ],
      totals: { tax: 0, total: 217.98, currency: 'PLN', shipping: 9.99, subtotal: 207.99 },
      paymentStatus: 'paid',
      shippingAddress: {
        firstName: 'Anna',
        lastName: 'Kowalska',
        city: 'Kraków',
        country: 'PL',
        address1: 'ul. Długa 1',
        postalCode: '31-147',
      },
      billingAddress: f.company
        ? {
            firstName: 'Anna',
            lastName: 'Kowalska',
            company: 'Meblex sp. z o.o.',
            taxId: '5252248481',
            city: 'Kraków',
            country: 'PL',
            address1: 'ul. Długa 1',
            postalCode: '31-147',
          }
        : null,
    },
  };
}

function messages(): { contact: Record<string, unknown>; thread: Record<string, unknown> } {
  const contact = fixture('rma-detail-messages.json');
  const thread = fixture('rma-detail-thread.json');
  const record = {
    ...(thread.record as Record<string, unknown>),
    id: DETAIL_IDS.thread,
    kind: 'conversation',
    externalThreadId: 'conv-a4471',
    internalOrderId: DETAIL_IDS.order,
    connectionId: ALLEGRO,
    closed: false,
    claimStatus: null,
    claimReplyDeadlineAt: null,
  };
  return {
    contact: {
      ...contact,
      internalOrderId: DETAIL_IDS.order,
      capabilities: {
        ...(contact.capabilities as Record<string, unknown>),
        connectionId: ALLEGRO,
        connectionName: 'Allegro',
        reply: 'message',
      },
      threads: [record],
    },
    thread: {
      ...thread,
      record,
      messages: [
        {
          externalMessageId: 'm1',
          author: 'buyer',
          text: 'Czy paczka już dotarła?',
          createdAt: '2026-12-12T17:40:00.000Z',
          attachments: [],
        },
        {
          externalMessageId: 'm2',
          author: 'seller',
          text: 'Jeszcze nie. Status przesyłki: w drodze.',
          createdAt: '2026-12-13T08:12:00.000Z',
          attachments: [],
        },
      ],
    },
  };
}

const PHOTOS = ['photo-shirt-full.jpg', 'photo-shirt-collar.jpg', 'photo-soap-close.jpg'];

export async function stubDetailReads(page: Page, f: DetailFacts = {}): Promise<void> {
  await stubProductImages(page);
  await stubConnections(page);
  const m = messages();
  const base = `/v1/returns/${DETAIL_IDS.main}`;
  await page.route(
    (url) => url.pathname.endsWith(base),
    (route) => json(route, detail(f))
  );
  await page.route(
    (url) => url.pathname.endsWith(`${base}/receive-view`),
    (route) => json(route, receiveView())
  );
  await page.route(
    (url) => url.pathname.endsWith(`${base}/correction-proposal`),
    (route) =>
      json(route, { outcome: 'awaiting-provider', changeId: null, opened: false, proposal: null })
  );
  await page.route(
    (url) => url.pathname.endsWith(`${base}/photos`),
    (route) =>
      json(
        route,
        PHOTOS.map((_, i) => ({
          id: `ph${i}`,
          returnLineId: 'u1',
          contentType: 'image/jpeg',
          byteSize: 1,
          createdAt: RECEIVED,
        }))
      )
  );
  await page.route(
    (url) => url.pathname.includes(`${base}/photos/ph`),
    (route) => {
      const i = Number(new URL(route.request().url()).pathname.slice(-1));
      return route.fulfill({
        status: 200,
        contentType: 'image/jpeg',
        body: readFileSync(resolve(PRODUCTS, PHOTOS[i] ?? PHOTOS[0])),
      });
    }
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/orders/${DETAIL_IDS.order}`),
    (route) => json(route, order(f))
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/orders/${DETAIL_IDS.order}/invoice`),
    (route) =>
      f.settledAt
        ? json(route, {
            ...fixture('rma-detail-invoice.json'),
            id: 'inv-k1',
            orderId: DETAIL_IDS.order,
            documentType: 'corrected',
            status: 'issued',
            providerInvoiceNumber: 'FV/412/12/2026/K',
            issuedAt: f.settledAt,
            failureMode: null,
            failureCode: null,
            failureReason: null,
          })
        : json(route, { message: 'none' }, 404)
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/orders/${DETAIL_IDS.order}/document-emails`),
    (route) =>
      json(
        route,
        f.settledAt
          ? [
              {
                id: 'em1',
                documentKind: 'invoice',
                documentId: 'inv-k1',
                sentVia: 'provider',
                outcome: 'sent',
                failureReason: null,
                failureMessage: null,
                createdAt: f.settledAt,
              },
            ]
          : []
      )
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/buyer-messages/orders/${DETAIL_IDS.order}`),
    (route) => json(route, m.contact)
  );
  await page.route(
    (url) => url.pathname.endsWith(`/v1/buyer-messages/threads/${DETAIL_IDS.thread}`),
    (route) => json(route, m.thread)
  );
}

/** The return page of A-4471-Z1 in a given state. */
export async function openDetail(page: Page, f: DetailFacts = {}): Promise<void> {
  await stubDetailReads(page, f);
  await page.goto(`/returns/${DETAIL_IDS.main}`);
  await page.locator('.rv-page').waitFor();
  await page.waitForLoadState('networkidle');
  await page
    .locator('.rv-photos img')
    .nth(2)
    .waitFor()
    .catch(() => undefined);
}

/** The catalogue an exchange picks from: two products, one variant each in play. */
const SWAP_PRODUCTS = [
  {
    id: 'prod-shirt',
    name: 'Koszulka Adidas Essentials, szara',
    price: 129,
    variants: [
      { id: 'var-shirt-l', sku: 'OL-ADIDAS-L', price: 129, attributes: { size: 'L' } },
      { id: 'var-shirt-xl', sku: 'OL-ADIDAS-XL', price: 129, attributes: { size: 'XL' } },
    ],
  },
  {
    id: 'prod-socks',
    name: 'Skarpetki Adidas Cushioned',
    price: 29.99,
    variants: [
      { id: 'var-socks-43', sku: 'OL-SOCKS-43', price: 29.99, attributes: { size: '43-46' } },
      { id: 'var-socks-39', sku: 'OL-SOCKS-39', price: 29.99, attributes: { size: '39-42' } },
    ],
  },
];

/** The settle card switched to an exchange, with one item picked (#4624 E5). */
export async function openExchange(page: Page, which: 'size' | 'other'): Promise<void> {
  await page.route(/\/v1\/products(\?.*)?$/, (route) => {
    const search = new URL(route.request().url()).searchParams.get('search')?.toLowerCase() ?? '';
    const items = SWAP_PRODUCTS.filter((p) => p.name.toLowerCase().includes(search));
    return json(route, { items, limit: 6, offset: 0 });
  });
  await page.route(/\/v1\/products\/prod-[a-z]+$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    return json(route, SWAP_PRODUCTS.find((p) => p.id === id) ?? {});
  });
  await openDetail(page);
  await page.getByText('Wymiana', { exact: true }).click();
  const product = which === 'size' ? SWAP_PRODUCTS[0] : SWAP_PRODUCTS[1];
  await page.locator('.rv-swap__add input').fill(which === 'size' ? 'koszulka' : 'skarpetki');
  await page.getByRole('option', { name: new RegExp(product.name) }).click();
  await page
    .getByRole('option', { name: new RegExp(`^${which === 'size' ? 'L' : '43-46'}`) })
    .click();
  if (which === 'other') await page.locator('.rv-swap__list .rv-stepper button').last().click();
  await page.mouse.move(0, 0);
}

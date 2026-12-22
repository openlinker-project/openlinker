/**
 * RMA v2: the receive screen's reads, stubbed with the mockup's own sample data
 * (#4624 E3), so the pixel-parity check compares the screen and not the data.
 * Product pictures are served from the committed mockup bundle.
 *
 * @module support
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';

const HERE = dirname(fileURLToPath(import.meta.url));
const PRODUCTS = resolve(HERE, '../../../../docs/plans/mockups/returns-rma-v2/products');

const IMAGE: Record<string, string> = {
  'p-shirt': 'OL-ADIDAS-IA4845.jpg',
  'p-soap': 'OL-SOAP-NATURAL.jpg',
  'p-soap-lav': 'OL-SOAP-NATURAL-LAV.jpg',
  'p-soap-rose': 'OL-SOAP-NATURAL-ROSE.jpg',
  'p-mug': 'OL-MUG-LIN-300.jpg',
  'p-drill': 'OL-BOSCH-GSR12V15.jpg',
  'p-canon': 'OL-CANON-SX740LE.jpg',
};

interface StubComponent {
  variantId: string;
  name: string;
  sku: string;
  ean: string;
  product: keyof typeof IMAGE;
}

interface StubLine {
  id: string;
  components?: StubComponent[];
  name: string;
  sku: string;
  ean: string;
  product: keyof typeof IMAGE;
  advised?: number;
  ordered?: number;
  serial?: string;
}

function line(l: StubLine): Record<string, unknown> {
  return {
    id: l.id,
    name: l.name,
    sku: l.sku,
    ean: l.ean,
    imageUrl: `/products/${l.product}/images/0`,
    quantityOrdered: l.ordered ?? l.advised ?? 1,
    quantityAdvised: l.advised ?? 1,
    quantityReceived: 0,
    quantityRestocked: 0,
    quantityScrapped: 0,
    quantitySetAside: 0,
    condition: null,
    setAsideReason: null,
    custodyState: 'in_transit',
    serialNumbers: l.serial ? [l.serial] : [],
    restockTo: null,
    sourceRestocksOnReturn: false,
    components: (l.components ?? []).map((c) => ({
      variantId: c.variantId,
      name: c.name,
      sku: c.sku,
      ean: c.ean,
      imageUrl: `/products/${c.product}/images/0`,
      perUnit: 1,
    })),
  };
}

function parcel(p: {
  id: string;
  number: string;
  platform: string;
  buyer: string;
  comment: string | null;
  opened: string;
  lines: StubLine[];
  kind?: 'return' | 'complaint' | 'exchange';
  reason?: string;
}): Record<string, unknown> {
  return {
    returnId: p.id,
    displayNumber: p.number,
    channelName: p.platform,
    platformType: p.platform.toLowerCase(),
    buyerName: p.buyer,
    buyerComment: p.comment,
    reasonLabel: p.reason ?? null,
    kind: p.kind ?? 'return',
    openedAt: p.opened,
    waybill: null,
    lines: p.lines.map(line),
  };
}

export const RECEIVE_STUB_IDS = {
  main: 'ret-a4471',
  mug: 'ret-e2291',
  complaint: 'ret-w1130',
  exchange: 'ret-s1120',
} as const;

const QUEUE = [
  parcel({
    id: RECEIVE_STUB_IDS.main,
    number: 'A-4471-Z1',
    platform: 'Allegro',
    buyer: 'Anna Kowalska',
    comment:
      'Koszulka jest za mała, zamówię rozmiar L. Mydła wracają, bo w zestawie było jedno różane, a mam uczulenie.',
    opened: '2026-12-10T09:00:00Z',
    lines: [
      {
        id: 'u1',
        name: 'Koszulka Adidas Essentials, szara, M',
        sku: 'OL-ADIDAS-IA4845',
        ean: '4066746201234',
        product: 'p-shirt',
      },
      {
        id: 'set',
        name: 'Zestaw mydeł, 3 sztuki',
        sku: 'OL-SOAP-SET-3',
        ean: '5901234000004',
        product: 'p-soap',
        components: [
          {
            variantId: 'v-soap',
            name: 'Mydło naturalne, klasyczne',
            sku: 'OL-SOAP-NATURAL',
            ean: '5901234000011',
            product: 'p-soap',
          },
          {
            variantId: 'v-lav',
            name: 'Mydło naturalne, lawendowe',
            sku: 'OL-SOAP-NATURAL-LAV',
            ean: '5901234000028',
            product: 'p-soap-lav',
          },
          {
            variantId: 'v-rose',
            name: 'Mydło naturalne, różane',
            sku: 'OL-SOAP-NATURAL-ROSE',
            ean: '5901234000035',
            product: 'p-soap-rose',
          },
        ],
      },
    ],
  }),
  parcel({
    id: 'ret-w1130',
    number: 'W-1130-R1',
    platform: 'WooCommerce',
    buyer: 'Piotr Zieliński',
    comment:
      'Akumulator po tygodniu przestał trzymać ładowanie, wiertarka gaśnie po minucie. Proszę o naprawę albo wymianę.',
    kind: 'complaint',
    reason: 'Produkt uszkodzony',
    opened: '2026-12-09T09:00:00Z',
    lines: [
      {
        id: 'c1',
        name: 'Wiertarko-wkrętarka Bosch GSR 12V-15',
        sku: 'OL-BOSCH-GSR12V15',
        ean: '3165140871234',
        product: 'p-drill',
        serial: '3601JG3000 2481',
      },
    ],
  }),
  parcel({
    id: 'ret-s1120',
    number: 'S-1120-W1',
    platform: 'Shoper',
    buyer: 'Ola Nowak',
    comment: 'Poproszę o wymianę na rozmiar L, M jest za ciasna.',
    kind: 'exchange',
    reason: 'Zły rozmiar',
    opened: '2026-12-11T09:00:00Z',
    lines: [
      {
        id: 'x1',
        name: 'Koszulka Adidas Essentials, szara, M',
        sku: 'OL-ADIDAS-IA4845-M',
        ean: '4066746201234',
        product: 'p-shirt',
      },
    ],
  }),
  parcel({
    id: RECEIVE_STUB_IDS.mug,
    number: 'E-2291-Z1',
    platform: 'Erli',
    buyer: 'Kamil Wrona',
    comment: 'Kubki są mniejsze, niż wyglądały na zdjęciu.',
    opened: '2026-12-14T09:00:00Z',
    lines: [
      {
        id: 'g1',
        name: 'Kubek emaliowany 300 ml, biały',
        sku: 'OL-MUG-LIN-300',
        ean: '5907001230045',
        product: 'p-mug',
        advised: 2,
        ordered: 10,
      },
    ],
  }),
  parcel({
    id: 'ret-sh2210',
    number: 'SH-2210-Z1',
    platform: 'Shopify',
    buyer: 'Tomasz Nowicki',
    comment: null,
    opened: '2026-12-12T09:00:00Z',
    lines: [
      {
        id: 'k1',
        name: 'Aparat Canon PowerShot SX740 HS',
        sku: 'OL-CANON-SX740LE',
        ean: '4549292123456',
        product: 'p-canon',
      },
    ],
  }),
];

const json = (route: Route, body: unknown): Promise<void> =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

export async function stubReceiveReads(page: Page): Promise<void> {
  await page.route('**/v1/returns/receive-queue', (route) => json(route, QUEUE));
  await page.route('**/v1/returns/*/receive-view', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    const hit = QUEUE.find((p) => p.returnId === id);
    return hit ? json(route, hit) : route.fulfill({ status: 404, body: '{}' });
  });
  await stubProductImages(page);
}

/** Product pictures by mockup product key (`/products/p-shirt/images/0`), from the committed bundle. */
export async function stubProductImages(page: Page): Promise<void> {
  await page.route('**/v1/products/*/images/0', (route) => {
    const product = new URL(route.request().url()).pathname.split('/').at(-3) ?? '';
    const file = IMAGE[product];
    return file
      ? route.fulfill({
          status: 200,
          contentType: 'image/jpeg',
          body: readFileSync(resolve(PRODUCTS, file)),
        })
      : route.fulfill({ status: 404, body: '' });
  });
}

/** Opens the receive screen, with the parcel when one is named, and waits for its pictures. */
export async function openReceive(page: Page, returnId?: string): Promise<void> {
  await stubReceiveReads(page);
  await page.goto(returnId ? `/returns/receive?return=${returnId}` : '/returns/receive');
  await page.locator('.rv-sw').waitFor();
  await page.waitForLoadState('networkidle');
  if (returnId) await page.locator('img.rv-thumb').first().waitFor();
}

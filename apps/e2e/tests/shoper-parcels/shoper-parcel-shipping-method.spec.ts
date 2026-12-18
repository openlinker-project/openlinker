/**
 * Shoper parcel writeback: which delivery method the parcel carries in Shoper.
 *
 * A customer reported that every parcel OpenLinker writes to Shoper shows
 * "Odbiór osobisty" in the order's "Szczegóły przesyłki", whatever carrier the
 * buyer chose. This spec drives the real path once per Shoper delivery method:
 * a Shoper order is created under that method, ingested by OpenLinker, a real
 * sandbox label is bought for it, the shipment is marked dispatched, and the
 * parcel Shoper then holds is read back over Shoper's REST API.
 *
 * The expectation is 1:1: the parcel shows the order's own delivery method (its
 * name and tracking link; the parcel may sit under the method's hidden twin,
 * since Shoper refuses a parcel under a carrier-integrated method) and the
 * tracking number, while the order keeps its own method. Each case asserts softly, so one run reports every
 * method instead of stopping at the first.
 *
 * Needs, on a stack whose Shoper connection has `OrderSource` + `ProductMaster`:
 *   E2E_SHOPER_BASE_URL, E2E_SHOPER_TOKEN     the shop and its API token
 *   E2E_SHOPER_CONNECTION_ID                  the OpenLinker Shoper connection
 *   E2E_SHOPER_TEMPLATE_ORDER_ID              an order to copy buyer, payment and first line from
 *   E2E_FURGONETKA_CONNECTION_ID              an active Furgonetka (sandbox) connection
 *   E2E_INPOST_CONNECTION_ID (optional)       an active InPost ShipX (sandbox) connection
 *   E2E_SHOPER_METHODS (optional)             comma list of Shoper shipping ids to run
 *
 * `retries: 0`: every case creates a Shoper order and buys a sandbox label.
 *
 * @module tests/shoper-parcels
 */
import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import type { OrderRecord } from '../../src/api/api.types';
import {
  SYNTHETIC_COURIER_PARCEL,
  buildCourierRecipient,
  buildPickupRecipient,
  ensureCarrierRouting,
  resolveDispatchedShipment,
} from '../../src/support/shipments';

/** An InPost locker both sandboxes accept. */
const INPOST_POINT = 'KRA80M';
/** Furgonetka validates the receiver phone; the template order's may be a placeholder. */
const BUYER_PHONE = '500600700';
/** DHL refuses the shared synthetic postcode 00-001 ("kod pocztowy jest niedostępny"). */
const COURIER_ADDRESS = {
  street: 'Długa',
  buildingNumber: '5',
  city: 'Kraków',
  postCode: '31-147',
  countryCode: 'PL',
};

interface ParcelCase {
  /** Shoper `shipping_id` the order is created under. */
  readonly shippingId: number;
  readonly label: string;
  readonly provider: 'furgonetka' | 'inpost';
  /** Furgonetka carrier code; ignored for InPost ShipX. */
  readonly carrier: string;
  readonly intent: 'address' | 'pickup_point';
}

/** sklep898736's methods (GET /shippings, 2026-12-07); engine in brackets. */
const CASES: readonly ParcelCase[] = [
  {
    shippingId: 1,
    label: 'InPost Paczkomaty [inpost] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'inpost',
    intent: 'pickup_point',
  },
  {
    shippingId: 2,
    label: 'InPost Kurier [inpost] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'inpost',
    intent: 'address',
  },
  {
    shippingId: 3,
    label: 'Paczka w Weekend [inpost] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'inpost',
    intent: 'pickup_point',
  },
  {
    shippingId: 4,
    label: 'Poczta Polska [ShoperShipment] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'poczta-polska',
    intent: 'address',
  },
  {
    shippingId: 5,
    label: 'DPD Kurier [ShoperShipment] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'dpd',
    intent: 'address',
  },
  {
    shippingId: 6,
    label: 'DHL Kurier [ShoperShipment] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'dhl',
    intent: 'address',
  },
  {
    shippingId: 10,
    label: 'Kurier [no engine] via Furgonetka',
    provider: 'furgonetka',
    carrier: 'dpd',
    intent: 'address',
  },
  {
    shippingId: 8,
    label: 'Odbiór osobisty [personal] via Furgonetka (control)',
    provider: 'furgonetka',
    carrier: 'dpd',
    intent: 'address',
  },
  {
    shippingId: 1,
    label: 'InPost Paczkomaty [inpost] via InPost ShipX',
    provider: 'inpost',
    carrier: 'inpost',
    intent: 'pickup_point',
  },
];

interface ShoperEnv {
  readonly baseUrl: string;
  readonly token: string;
  readonly connectionId: string;
  readonly templateOrderId: string;
  readonly furgonetkaConnectionId: string;
  readonly inpostConnectionId: string | undefined;
  readonly methods: ReadonlySet<number> | null;
}

function readShoperEnv(): ShoperEnv | null {
  const e = process.env;
  if (
    !e.E2E_SHOPER_BASE_URL ||
    !e.E2E_SHOPER_TOKEN ||
    !e.E2E_SHOPER_CONNECTION_ID ||
    !e.E2E_FURGONETKA_CONNECTION_ID
  ) {
    return null;
  }
  return {
    baseUrl: e.E2E_SHOPER_BASE_URL.replace(/\/+$/, ''),
    token: e.E2E_SHOPER_TOKEN,
    connectionId: e.E2E_SHOPER_CONNECTION_ID,
    templateOrderId: e.E2E_SHOPER_TEMPLATE_ORDER_ID ?? '9',
    furgonetkaConnectionId: e.E2E_FURGONETKA_CONNECTION_ID,
    inpostConnectionId: e.E2E_INPOST_CONNECTION_ID || undefined,
    methods: e.E2E_SHOPER_METHODS ? new Set(e.E2E_SHOPER_METHODS.split(',').map(Number)) : null,
  };
}

/** Minimal Shoper REST client; the token is used as a Bearer token directly. */
class ShoperRest {
  constructor(private readonly env: ShoperEnv) {}

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.env.baseUrl}/webapi/rest${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.env.token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok)
      throw new Error(`Shoper ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }

  /** A new order under `shippingId`, copying buyer, payment and first line from the template order. */
  async createOrder(shippingId: number): Promise<string> {
    const tpl = await this.call<ShoperOrderRow>('GET', `/orders/${this.env.templateOrderId}`);
    const lines = await this.call<{ list: ShoperOrderProductRow[] }>(
      'GET',
      `/order-products?filters=${encodeURIComponent(JSON.stringify({ order_id: Number(this.env.templateOrderId) }))}`
    );
    const orderId = String(
      await this.call<number>('POST', '/orders', {
        user_id: Number(tpl.user_id),
        email: 'ol-parcel-method-e2e@example.com',
        status_id: 1,
        payment_id: Number(tpl.payment_id),
        shipping_id: shippingId,
        shipping_tax_id: 1,
        shipping_cost: 15.99,
        currency_id: 1,
        billing_address: pickAddress(tpl.billing_address),
        delivery_address: pickAddress(tpl.delivery_address),
        notes: 'OpenLinker e2e: delivery method on the parcel',
      })
    );
    const line = lines.list[0];
    await this.call('POST', '/order-products', {
      order_id: Number(orderId),
      stock_id: Number(line.stock_id),
      price: 39.99,
      quantity: 1,
      name: line.name,
      tax: line.tax,
      tax_value: Number(line.tax_value),
    });
    return orderId;
  }

  async parcels(orderId: string): Promise<ShoperParcelRow[]> {
    const r = await this.call<{ list: ShoperParcelRow[] }>(
      'GET',
      `/parcels?filters=${encodeURIComponent(JSON.stringify({ order_id: Number(orderId) }))}`
    );
    return r.list;
  }

  /** What the panel's "Forma dostawy" column and the buyer's tracking link read off a method. */
  async shippingLabel(shippingId: string): Promise<{ name: string; url: string }> {
    const s = await this.call<{ name?: string; url?: string }>('GET', `/shippings/${shippingId}`);
    return { name: s.name ?? `#${shippingId}`, url: s.url ?? '' };
  }

  async orderShippingId(orderId: string): Promise<string> {
    return String(
      (await this.call<{ shipping_id: string }>('GET', `/orders/${orderId}`)).shipping_id
    );
  }
}

interface ShoperAddress {
  readonly [key: string]: unknown;
}
interface ShoperOrderRow {
  readonly user_id: string;
  readonly payment_id: string;
  readonly billing_address: ShoperAddress;
  readonly delivery_address: ShoperAddress;
}
interface ShoperOrderProductRow {
  readonly stock_id: string;
  readonly name: string;
  readonly tax: string;
  readonly tax_value: string;
}
interface ShoperParcelRow {
  readonly parcel_id: string;
  readonly shipping_id: string;
  readonly shipping_code: string | null;
  readonly sent: string | number | boolean;
}

const ADDRESS_FIELDS = [
  'firstname',
  'lastname',
  'company',
  'city',
  'postcode',
  'street1',
  'street2',
  'country',
  'phone',
  'country_code',
];
function pickAddress(a: ShoperAddress): Record<string, unknown> {
  const picked = Object.fromEntries(
    ADDRESS_FIELDS.filter((k) => a[k] != null).map((k) => [k, a[k]])
  );
  return { ...picked, phone: BUYER_PHONE };
}

/** Ingest one Shoper order into OpenLinker and wait for its `ready` record. */
async function ingest(
  api: ApiClient,
  env: ShoperEnv,
  externalOrderId: string
): Promise<OrderRecord> {
  await api.syncJobs.enqueue({
    connectionId: env.connectionId,
    jobType: 'marketplace.order.sync',
    payload: { schemaVersion: 1, externalOrderId },
    idempotencyKey: `e2e-shoper-parcel-${externalOrderId}-${Date.now()}`,
  });
  for (let i = 0; i < 40; i += 1) {
    const page = await api.orders.list({ sourceConnectionId: env.connectionId, limit: 100 });
    const hit = page.items.find(
      (o) => o.orderSnapshot.orderNumber === externalOrderId && o.recordStatus === 'ready'
    );
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  throw new Error(`Shoper order ${externalOrderId} never reached a ready OpenLinker record`);
}

const shoperEnv = readShoperEnv();
const results: string[] = [];

// Cases are independent; run with `--workers=1` (they share one routing matrix).

test.describe('shoper - parcel carries the order delivery method', () => {
  test.skip(!shoperEnv, 'E2E_SHOPER_* / E2E_FURGONETKA_CONNECTION_ID not set');

  test.afterAll(async ({}, testInfo) => {
    await testInfo.attach('shoper-parcel-methods.txt', {
      body: results.join('\n'),
      contentType: 'text/plain',
    });
  });

  for (const c of CASES) {
    test(`${c.label}`, async ({ api }) => {
      const env = shoperEnv!;
      test.skip(
        env.methods !== null && !env.methods.has(c.shippingId),
        'not in E2E_SHOPER_METHODS'
      );
      test.skip(
        c.provider === 'inpost' && !env.inpostConnectionId,
        'E2E_INPOST_CONNECTION_ID not set'
      );
      const shoper = new ShoperRest(env);

      const externalOrderId = await shoper.createOrder(c.shippingId);
      const order = await ingest(api, env, externalOrderId);
      const methodId = String(c.shippingId);

      let carrierConnectionId: string;
      let serviceId: string | null = null;
      if (c.provider === 'furgonetka') {
        carrierConnectionId = env.furgonetkaConnectionId;
        const { services } = await api.shippingServices.list(carrierConnectionId);
        const method = c.intent === 'address' ? 'kurier' : 'pickup';
        const service = services.find((s) => s.carrier === c.carrier && s.methods.includes(method));
        expect(service, `${c.carrier} ${method} in the Furgonetka catalogue`).toBeTruthy();
        serviceId = service!.id;
      } else {
        carrierConnectionId = env.inpostConnectionId!;
      }
      await ensureCarrierRouting(api, env.connectionId, methodId, carrierConnectionId, serviceId);

      const result = await api.shipments.generateLabel({
        sourceConnectionId: env.connectionId,
        sourceDeliveryMethodId: methodId,
        orderId: order.internalOrderId,
        deliveryIntent: c.intent,
        ...(c.intent === 'pickup_point'
          ? {
              paczkomatId: INPOST_POINT,
              recipient: { ...buildPickupRecipient(order), phone: BUYER_PHONE },
            }
          : {
              recipient: {
                ...buildCourierRecipient(order),
                phone: BUYER_PHONE,
                address: COURIER_ADDRESS,
              },
            }),
        parcel:
          c.intent === 'pickup_point' && c.provider === 'inpost'
            ? { template: 'small' }
            : { ...SYNTHETIC_COURIER_PARCEL },
      });
      const shipment = await resolveDispatchedShipment(api, result, order.internalOrderId);
      await api.shipments.notifyDispatched(shipment.id);
      const tracking = (await api.shipments.getById(shipment.id)).trackingNumber ?? null;

      const parcels = await shoper.parcels(externalOrderId);
      const parcel = parcels[0];
      const orderMethod = await shoper.shippingLabel(methodId);
      const parcelMethod = parcel ? await shoper.shippingLabel(parcel.shipping_id) : null;
      results.push(
        `${c.label.padEnd(52)} order #${externalOrderId}: order="${orderMethod.name}"` +
          ` parcel="${parcelMethod?.name ?? '(no parcel)'}" (method ${parcel?.shipping_id ?? '-'})` +
          ` code=${parcel?.shipping_code || '-'} tracking=${tracking ?? '-'}`
      );

      expect(parcels, 'exactly one parcel written to Shoper').toHaveLength(1);
      // The parcel may sit under the method's hidden twin (another id), so compare
      // what the operator and the buyer see: the name and the tracking link.
      expect.soft(parcelMethod?.name, 'delivery method shown on the parcel').toBe(orderMethod.name);
      expect.soft(parcelMethod?.url, 'tracking link of the parcel method').toBe(orderMethod.url);
      expect
        .soft(
          await shoper.orderShippingId(externalOrderId),
          'the order keeps its own delivery method'
        )
        .toBe(methodId);
      if (tracking) {
        expect.soft(parcel.shipping_code, 'tracking number on the Shoper parcel').toBe(tracking);
      }
    });
  }
});

/**
 * DHL Parcel Polska - the waybill reaches every channel of the order (#4512)
 *
 * `dhl-sandbox.spec.ts` proves the carrier half: labels, points, COD, protocol.
 * This spec proves what an operator actually needs from it - that the DHL
 * waybill OpenLinker buys ends up where the buyer and the shop look:
 *
 *  - an order bought on ALLEGRO (the offer is published from a Shoper product,
 *    and the order is mirrored into Shoper): the waybill lands on the Allegro
 *    order AND on the Shoper order;
 *  - an order placed in SHOPER itself: the waybill lands on that Shoper order.
 *
 * Each runs for all three DHL services: courier (AH), a DHL POP point and a
 * DHL BOX locker (both SP). 6 tests.
 *
 * An Allegro POP/BOX label goes to the point the buyer chose. Allegro SANDBOX
 * offers points the DHL sandbox does not carry, so when DHL refuses the
 * buyer's point the spec labels to a searched point of the same kind and
 * says so in a `sandbox` annotation - the same move an operator makes.
 *
 * Every "it landed" claim is read back from the far side, never from
 * OpenLinker's own record of having written it: Allegro through
 * `GET /orders/:id/source-fulfillment` (which asks Allegro), Shoper through its
 * REST `/parcels`, DHL through `getLabelsData`.
 *
 * ATTENDED. The orders must exist first: Allegro orders are bought by a human
 * (sandbox checkout sits behind a captcha), Shoper orders are placed in the
 * shop. A test whose order is missing SKIPS naming what to create. Re-running
 * is safe: an order that already carries a DHL label reuses it instead of
 * buying a second one.
 *
 * Env (besides the usual OL_* and DHL_SANDBOX_*):
 *   DHL_CHANNEL_DHL_CONNECTION_ID      the DHL connection that buys the labels
 *   DHL_CHANNEL_ALLEGRO_CONNECTION_ID  the Allegro (sandbox) source connection
 *   DHL_CHANNEL_SHOPER_CONNECTION_ID   the Shoper connection (product master,
 *                                      order source AND order destination)
 *   DHL_CHANNEL_ALLEGRO_METHODS        courier=<id>,pop=<id>,box=<id> (Allegro delivery-method ids)
 *   DHL_CHANNEL_SHOPER_METHODS         courier=<id>,pop=<id>,box=<id> (Shoper shipping ids)
 *   E2E_SHOPER_BASE_URL, E2E_SHOPER_TOKEN  read-only access to the shop's parcels
 *
 * @module apps/e2e/tests/dhl
 */
import type { Page } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import { ApiError } from '../../src/api/api-error';
import type { GenerateLabelInput, OrderRecord, Shipment } from '../../src/api/api.types';
import { DhlSandbox, readDhlSandboxEnv } from '../../src/api/dhl-sandbox';
import { ShoperRest, readShoperRestEnv } from '../../src/api/shoper-rest';
import { resolveDispatchedShipment } from '../../src/support/shipments';
import type { Poller } from '../../src/support/poller';
import { shot } from '../../src/support/shot';

const SCREENSHOTS = 'dhl-channels';
/** What DHL prints at the top of each label; a point label names its kind. */
const DHL_LABEL_HEADER = { pop: 'DHL PUNKT ODBIORU', box: 'DHL AUTOMAT' } as const;
/** Where a point is searched when the order carries none DHL accepts (every Shoper order). */
const POINT_SEARCH = { postalCode: '31-147', city: 'Kraków' } as const;
const FALLBACK_ADDRESS = {
  street: 'Długa',
  buildingNumber: '5',
  city: 'Kraków',
  postCode: '31-147',
  countryCode: 'PL',
} as const;

const KINDS = ['courier', 'pop', 'box'] as const;
type Kind = (typeof KINDS)[number];
type Channel = 'allegro' | 'shoper';

interface ChannelEnv {
  readonly dhlConnectionId: string;
  readonly connections: Record<Channel, string>;
  readonly methods: Record<Channel, Record<Kind, string>>;
}

interface OrderSnapshotView {
  shipping?: { methodId?: string };
  pickupPoint?: { id?: string } | null;
  customerEmail?: string;
  shippingAddress?: {
    firstName?: string;
    lastName?: string;
    phone?: string;
    address1?: string;
    city?: string;
    postalCode?: string;
    country?: string;
  };
}

function parseMethods(raw: string | undefined): Record<Kind, string> | null {
  if (!raw) return null;
  const entries = Object.fromEntries(
    raw.split(',').map((pair) => pair.split('=').map((part) => part.trim()) as [string, string]),
  );
  return KINDS.every((kind) => entries[kind]) ? (entries as Record<Kind, string>) : null;
}

function readChannelEnv(): ChannelEnv | null {
  const e = process.env;
  const allegro = parseMethods(e.DHL_CHANNEL_ALLEGRO_METHODS);
  const shoper = parseMethods(e.DHL_CHANNEL_SHOPER_METHODS);
  if (
    !e.DHL_CHANNEL_DHL_CONNECTION_ID ||
    !e.DHL_CHANNEL_ALLEGRO_CONNECTION_ID ||
    !e.DHL_CHANNEL_SHOPER_CONNECTION_ID ||
    !allegro ||
    !shoper
  ) {
    return null;
  }
  return {
    dhlConnectionId: e.DHL_CHANNEL_DHL_CONNECTION_ID,
    connections: { allegro: e.DHL_CHANNEL_ALLEGRO_CONNECTION_ID, shoper: e.DHL_CHANNEL_SHOPER_CONNECTION_ID },
    methods: { allegro, shoper },
  };
}

const channelEnv = readChannelEnv();
const dhlEnv = readDhlSandboxEnv();
const shoperEnv = readShoperRestEnv();

test.describe.configure({ mode: 'serial' });

test.describe('dhl - the waybill reaches every channel', () => {
  test.skip(!channelEnv, 'DHL_CHANNEL_* not set - see the header for the env this attended spec needs');
  test.skip(!dhlEnv, 'DHL_SANDBOX_* not set');
  test.skip(!shoperEnv, 'E2E_SHOPER_BASE_URL / E2E_SHOPER_TOKEN not set');

  for (const channel of ['allegro', 'shoper'] as const) {
    for (const kind of KINDS) {
      const where = channel === 'allegro' ? 'Allegro and the Shoper mirror' : 'the Shoper order';
      test(`${channel} order by DHL ${kind}: the waybill lands in ${where}`, async ({ api, poll, page }) => {
        const env = channelEnv!;
        const order = await findOrder(api, env.connections[channel], env.methods[channel][kind]);
        test.skip(
          order === null,
          `no ready ${channel} order with delivery method ${env.methods[channel][kind]} (DHL ${kind}) - ` +
            (channel === 'allegro' ? 'buy one on the Allegro sandbox offer' : 'place one in the Shoper shop'),
        );

        const shipment = await labelFor(api, env, order!, kind, channel);
        const waybill = shipment.trackingNumber ?? '';
        expect(waybill, `DHL gave no waybill for ${order!.internalOrderId}`).toMatch(/^\d+$/);

        // The DHL side: the label exists, and a point label really is one.
        const [label] = await new DhlSandbox(dhlEnv!).getLabelsData([waybill]);
        expect(label, `DHL does not know waybill ${waybill}`).toBeDefined();
        if (kind === 'courier') {
          expect(Object.values(DHL_LABEL_HEADER)).not.toContain(label.labelHeader);
        } else {
          expect(label.labelHeader).toBe(DHL_LABEL_HEADER[kind]);
          expect(label.servicePointAccountNumber, 'a point label names its point').toBeTruthy();
        }

        // Handing the parcel over is what tells every channel of the order.
        if (shipment.status === 'generated') {
          await api.shipments.notifyDispatched(shipment.id);
        }

        if (channel === 'allegro') {
          await expectWaybillOnSource(api, poll, order!.internalOrderId, waybill);
        }
        const shoperOrderId = await shoperOrderIdFor(api, poll, env, order!, channel);
        await expectWaybillOnShoper(poll, shoperOrderId, waybill);

        await openShippingTab(page, order!.internalOrderId);
        await shot(page, test.info(), `${channel}-${kind}-order`, SCREENSHOTS);
      });
    }
  }
});

/** The newest ready order from `connectionId` placed with `methodId`. */
async function findOrder(api: ApiClient, connectionId: string, methodId: string): Promise<OrderRecord | null> {
  for (let offset = 0; offset < 500; offset += 50) {
    const page = await api.orders.list({ sourceConnectionId: connectionId, limit: 50, offset });
    const hit = page.items.find(
      (order) => order.recordStatus === 'ready' && snapshotOf(order).shipping?.methodId === methodId,
    );
    if (hit) return hit;
    if (page.items.length < 50) return null;
  }
  return null;
}

/** The order's DHL label: the existing one when a previous run bought it, else a new one. */
async function labelFor(
  api: ApiClient,
  env: ChannelEnv,
  order: OrderRecord,
  kind: Kind,
  channel: Channel,
): Promise<Shipment> {
  const existing = (await api.shipments.list({ orderId: order.internalOrderId, connectionId: env.dhlConnectionId })).items.find(
    (s) => s.status !== 'cancelled' && s.status !== 'failed' && Boolean(s.trackingNumber),
  );
  if (existing) return existing;

  const snapshot = snapshotOf(order);
  const methodId = snapshot.shipping?.methodId ?? '';
  const person = {
    firstName: snapshot.shippingAddress?.firstName ?? 'Jan',
    lastName: snapshot.shippingAddress?.lastName ?? 'Testowy',
    email: snapshot.customerEmail?.includes('@') ? snapshot.customerEmail : 'dhl-e2e@example.com',
    phone: snapshot.shippingAddress?.phone ?? '600700800',
  };
  const base = {
    sourceConnectionId: order.sourceConnectionId,
    sourceDeliveryMethodId: methodId,
    orderId: order.internalOrderId,
    parcel: { dimensions: { length: 300, width: 300, height: 100 }, weightGrams: 1000 },
  };
  if (kind === 'courier') {
    const input: GenerateLabelInput = {
      ...base,
      deliveryIntent: 'address',
      recipient: { ...person, address: addressOf(snapshot) },
    };
    return resolveDispatchedShipment(api, await api.shipments.generateLabel(input), order.internalOrderId);
  }

  const toPoint = (paczkomatId: string): GenerateLabelInput => ({
    ...base,
    deliveryIntent: 'pickup_point',
    paczkomatId,
    recipient: person,
  });
  const chosen = snapshot.pickupPoint?.id;
  if (channel === 'allegro') {
    expect(chosen, 'the Allegro order carries the point the buyer chose').toBeTruthy();
    try {
      return resolveDispatchedShipment(api, await api.shipments.generateLabel(toPoint(chosen!)), order.internalOrderId);
    } catch (error) {
      // Allegro SANDBOX offers DHL points from its own test list ("Kod bez
      // myślnika_przycisk", or a point the DHL sandbox network does not carry),
      // so DHL refuses them. Production shares one DHL network. The operator's
      // move in that case is the same as the spec's: pick another point.
      if (!(error instanceof ApiError) || !isUnknownServicePoint(error)) throw error;
      test.info().annotations.push({
        type: 'sandbox',
        description: `DHL sandbox does not know the Allegro buyer's point ${chosen}; labelled to a searched ${kind} point instead`,
      });
    }
  }
  const point = await searchPoint(api, env, kind);
  return resolveDispatchedShipment(api, await api.shipments.generateLabel(toPoint(point)), order.internalOrderId);
}

/** DHL fault 106 naming the service point: the point id is unknown to DHL. */
function isUnknownServicePoint(error: ApiError): boolean {
  return /punktu serwisowego/i.test(JSON.stringify(error.body ?? ''));
}

/** A DHL point of the requested kind - `apm` is DHL's locker, `pop` a staffed point. */
async function searchPoint(api: ApiClient, env: ChannelEnv, kind: Exclude<Kind, 'courier'>): Promise<string> {
  const points = await api.pickupPoints.search({ connectionId: env.dhlConnectionId, ...POINT_SEARCH, limit: 100 });
  const wanted = kind === 'box' ? 'apm' : 'pop';
  const point = points.find((p) => p.pointType === wanted);
  expect(point, `DHL lists no ${wanted} point near ${POINT_SEARCH.city}`).toBeDefined();
  return point!.providerId;
}

/** Street and number split off the order's one-line address, else a fixed valid one. */
function addressOf(snapshot: OrderSnapshotView): Record<string, string> {
  const a = snapshot.shippingAddress;
  const match = /^(.*?)\s+(\d+[A-Za-z]?)(?:\s*\/\s*(\S+))?$/.exec(a?.address1?.trim() ?? '');
  if (!match || !a?.city || !/^\d{2}-\d{3}$/.test(a.postalCode ?? '')) return { ...FALLBACK_ADDRESS };
  return {
    street: match[1],
    // The label DTO has no apartment field; DHL prints "12/41" as the house number.
    buildingNumber: match[3] ? `${match[2]}/${match[3]}` : match[2],
    city: a.city,
    postCode: a.postalCode!,
    countryCode: a.country ?? 'PL',
  };
}

/** Allegro, asked directly through OpenLinker's read-back, lists the waybill under DHL. */
async function expectWaybillOnSource(api: ApiClient, poll: Poller, orderId: string, waybill: string): Promise<void> {
  const view = await poll.until(
    () => api.orders.sourceFulfillment(orderId),
    (v) => (v.readback?.waybills ?? []).some((w) => w.waybill === waybill),
    { message: `Allegro listing waybill ${waybill} on ${orderId}`, timeoutMs: 120_000, intervalMs: 5_000 },
  );
  expect(view.readback?.outcome).toBe('read');
  const entry = view.readback!.waybills!.find((w) => w.waybill === waybill);
  expect(entry?.carrierId, 'Allegro files the waybill under DHL').toBe('DHL');
}

/** The Shoper order id: the source order itself, or the mirror OpenLinker created. */
async function shoperOrderIdFor(
  api: ApiClient,
  poll: Poller,
  env: ChannelEnv,
  order: OrderRecord,
  channel: Channel,
): Promise<string> {
  if (channel === 'shoper') {
    const view = await api.orders.sourceFulfillment(order.internalOrderId);
    expect(view.externalOrderId, 'the Shoper order id is mapped').toBeTruthy();
    return view.externalOrderId!;
  }
  const record = await poll.until(
    () => api.orders.getById(order.internalOrderId),
    (o) => o.syncStatus.some((s) => s.destinationConnectionId === env.connections.shoper && Boolean(s.externalOrderId)),
    { message: `the Shoper mirror of ${order.internalOrderId}`, timeoutMs: 120_000, intervalMs: 5_000 },
  );
  return record.syncStatus.find((s) => s.destinationConnectionId === env.connections.shoper)!.externalOrderId!;
}

/** Shoper's own parcel list for the order carries the waybill. */
async function expectWaybillOnShoper(poll: Poller, shoperOrderId: string, waybill: string): Promise<void> {
  const shoper = new ShoperRest(shoperEnv!);
  await poll.until(
    () => shoper.parcelsForOrder(shoperOrderId),
    (parcels) => parcels.some((p) => p.shipping_code === waybill),
    { message: `Shoper order ${shoperOrderId} carrying waybill ${waybill}`, timeoutMs: 120_000, intervalMs: 5_000 },
  );
}

function snapshotOf(order: OrderRecord): OrderSnapshotView {
  return (order.orderSnapshot ?? {}) as unknown as OrderSnapshotView;
}

async function openShippingTab(page: Page, internalOrderId: string): Promise<void> {
  await page.goto(`/orders/${internalOrderId}?tab=shipping`);
  await page.waitForLoadState('networkidle');
}

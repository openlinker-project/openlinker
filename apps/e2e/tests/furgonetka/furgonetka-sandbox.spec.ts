/**
 * Furgonetka shipping broker against the live sandbox (#4502).
 *
 * One Furgonetka connection, two carriers: the routing rule names the carrier
 * service per delivery method (#4497), so the same connection buys a DPD
 * courier label and an InPost pickup-point label. The run then reads both
 * labels and one protocol, moves the DPD parcel to `delivered` with the
 * sandbox tracking simulator and lets the status sync pick it up, cancels the
 * InPost parcel and checks Furgonetka's cart holds no leftover copy, and
 * finally captures the operator screens.
 *
 * Needs the sandbox app credentials in env (see `furgonetka-sandbox.ts`) and
 * at least two `ready` orders on the stack. The webhook case additionally
 * needs `E2E_FURGONETKA_PUBLIC_URL`, a public URL that reaches this stack's
 * API, because Furgonetka calls the webhook to verify it before saving it.
 *
 * `retries: 0`: every case buys or cancels a real sandbox label.
 *
 * @module tests/furgonetka
 */
import type { Page } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import type { E2eEnv } from '../../src/config/env';
import type { OrderRecord, Shipment, ShippingServiceOption } from '../../src/api/api.types';
import {
  FurgonetkaSandbox,
  readFurgonetkaSandboxEnv,
} from '../../src/api/furgonetka-sandbox';
import {
  SYNTHETIC_COURIER_PARCEL,
  buildCourierRecipient,
  buildPickupRecipient,
  ensureCarrierRouting,
  releaseDispatchedShipments,
  resolveDispatchedShipment,
  resolveOrderDeliveryMethodId,
  resolveShippingTestOrder,
} from '../../src/support/shipments';
import { shot } from '../../src/support/shot';

const SHOTS = 'furgonetka';
/** An InPost locker the sandbox accepts (measured with `POST /points/map`). */
const INPOST_POINT = 'KRA80M';
/** Furgonetka validates the sender: the name takes letters only and the e-mail domain must be real. */
const SENDER = {
  name: 'Anna Nadawca',
  company: 'Sklep Testowy Sp. z o.o.',
  street: 'Marszałkowska 10',
  postcode: '00-590',
  city: 'Warszawa',
  countryCode: 'PL',
  email: 'nadawca@example.com',
  phone: '500600700',
};

interface Dispatched {
  readonly order: OrderRecord;
  readonly shipment: Shipment;
}

const sandboxEnv = readFurgonetkaSandboxEnv();

test.describe.configure({ mode: 'serial' });

test.describe('furgonetka - sandbox broker', () => {
  test.skip(!sandboxEnv, 'FURGONETKA_SANDBOX_* env not set');

  const sandbox = sandboxEnv ? new FurgonetkaSandbox(sandboxEnv) : null;
  let connectionId = '';
  let services: ShippingServiceOption[] = [];
  let dpd: Dispatched | null = null;
  let inpost: Dispatched | null = null;

  test.afterAll(async ({ api }) => {
    await releaseDispatchedShipments(api);
  });

  test('connects with a Furgonetka token and lists the account carrier services', async ({ api }) => {
    await sandbox!.login();
    const connection = await api.connections.create({
      name: `Furgonetka e2e ${new Date().toISOString().slice(0, 16)}`,
      platformType: 'furgonetka',
      adapterKey: 'furgonetka.api.v1',
      config: {
        environment: 'sandbox',
        senderAddress: SENDER,
        codIban: 'PL61109010140000071219812874',
        defaultServices: { kurier: null, pickup: null },
      },
      credentials: sandbox!.credentials,
    });
    connectionId = connection.id;

    const tested = await api.connections.test(connectionId);
    expect(tested.success, `connection test: ${tested.message}`).toBe(true);

    ({ services } = await api.shippingServices.list(connectionId));
    const carriers = services.map((s) => s.carrier);
    expect(carriers, 'the sandbox account offers DPD').toContain('dpd');
    expect(carriers, 'the sandbox account offers InPost').toContain('inpost');
  });

  test('buys a DPD courier label when the route names the DPD service', async ({ api, env, poll }) => {
    dpd = await dispatch(api, env, services, 'dpd', 'address');
    const { shipment } = dpd;
    expect(shipment.connectionId).toBe(connectionId);
    expect(shipment.shippingMethod).toBe('kurier');
    expect(shipment.carrier, 'the broker reports the real carrier').toBe('dpd');
    expect(shipment.trackingNumber, 'DPD waybill').toBeTruthy();

    const pkg = await sandbox!.getPackage(shipment.providerShipmentId!);
    expect(pkg.service).toBe('dpd');
    expect(pkg.user_reference_number, 'the order is findable in the Furgonetka panel').toBeTruthy();

    await poll.until(
      () => api.shipments.getLabel(shipment.id),
      (l) => l.ok && l.byteLength > 0 && (l.contentType ?? '').includes('pdf'),
      { message: 'DPD label PDF', timeoutMs: 60_000, intervalMs: 3_000 },
    );
  });

  test('buys an InPost pickup-point label on the same connection', async ({ api, env, poll }) => {
    inpost = await dispatch(api, env, services, 'inpost', 'pickup_point');
    const { shipment } = inpost;
    expect(shipment.shippingMethod).toBe('pickup');
    expect(shipment.paczkomatId).toBe(INPOST_POINT);
    expect(shipment.carrier).toBe('inpost');
    expect((await sandbox!.getPackage(shipment.providerShipmentId!)).service).toBe('inpost');

    await poll.until(
      () => api.shipments.getLabel(shipment.id),
      (l) => l.ok && l.byteLength > 0,
      { message: 'InPost label PDF', timeoutMs: 90_000, intervalMs: 5_000 },
    );
  });

  test('prints one handover protocol for both carriers', async ({ api }) => {
    test.skip(!dpd || !inpost, 'needs both labels');
    const protocol = await api.shipments.generateProtocol([dpd!.shipment.id, inpost!.shipment.id]);
    expect(protocol.ok, `protocol HTTP ${protocol.status}`).toBe(true);
    expect(protocol.contentType ?? '').toContain('pdf');
    expect(protocol.byteLength).toBeGreaterThan(1000);
  });

  test('reads a delivered parcel through the status sync', async ({ api, jobs, poll }) => {
    test.skip(!dpd, 'needs the DPD label');
    const { shipment } = dpd!;
    await sandbox!.simulateTracking(shipment.providerShipmentId!, shipment.trackingNumber!, 'delivered');

    await poll.until(
      async () => {
        await jobs.triggerAndWait({
          connectionId,
          jobType: 'marketplace.shipment.statusSync',
          payload: { schemaVersion: 1, limit: 50, cursorKey: 'furgonetka.shipments.statusSync.e2e' },
        });
        return api.shipments.getById(shipment.id);
      },
      (s) => s.status === 'delivered',
      { message: 'DPD shipment to read as delivered', timeoutMs: 120_000, intervalMs: 5_000 },
    );
  });

  test('cancels the InPost label and leaves nothing in the Furgonetka cart', async ({ api }) => {
    test.skip(!inpost, 'needs the InPost label');
    const { shipment } = inpost!;
    const pkg = await sandbox!.getPackage(shipment.providerShipmentId!);

    const result = await api.shipments.cancel(shipment.id);
    expect(result.shipment.status).toBe('cancelled');
    expect((await sandbox!.getPackage(shipment.providerShipmentId!)).state).toBe('cancelled');
    expect(
      await sandbox!.waitingWithReference(pkg.user_reference_number!),
      'the cart copy Furgonetka creates on cancel was deleted',
    ).toEqual([]);
  });

  test('installs the tracking webhook', async ({ api }) => {
    const publicUrl = process.env.E2E_FURGONETKA_PUBLIC_URL?.trim();
    test.skip(!publicUrl, 'E2E_FURGONETKA_PUBLIC_URL not set (Furgonetka must reach the API)');
    const current = await api.connections.getById(connectionId);
    await api.connections.update(connectionId, {
      config: { ...current.config, openlinkerCallbackBaseUrl: publicUrl },
    });
    const installed = await api.connections.installWebhooks(connectionId);
    expect(installed.webhooksConfigured).toBe(true);
  });

  test('shows the broker and the real carrier on the operator screens', async ({ page }, testInfo) => {
    test.skip(!dpd, 'needs the DPD label');
    await open(page, `/connections/${connectionId}`);
    await expect(page.getByText(/Furgonetka/).first()).toBeVisible();
    await shot(page, testInfo, '01-connection', SHOTS);

    await openShippingTab(page, dpd!.order.internalOrderId);
    const dpdCard = page.getByTestId('label-card-panel');
    await expect(dpdCard, 'the broker chip carries the real carrier').toContainText(/Furgonetka e2e.*DPD/);
    await expect(dpdCard).toContainText(dpd!.shipment.trackingNumber!);
    await shot(page, testInfo, '02-order-dpd-via-furgonetka', SHOTS);

    if (inpost) {
      await openShippingTab(page, inpost.order.internalOrderId);
      await shot(page, testInfo, '03-order-inpost-cancelled', SHOTS);
    }

    await open(page, '/shipments');
    await shot(page, testInfo, '04-shipments', SHOTS);
  });

  async function dispatch(
    api: ApiClient,
    env: Pick<E2eEnv, 'orderId'>,
    catalogue: readonly ShippingServiceOption[],
    carrier: string,
    intent: 'address' | 'pickup_point',
  ): Promise<Dispatched> {
    const method = intent === 'address' ? 'kurier' : 'pickup';
    const service = catalogue.find((s) => s.carrier === carrier && s.methods.includes(method));
    expect(service, `${carrier} ${method} service in the catalogue`).toBeTruthy();

    const order = await resolveOrderFromActiveSource(api, env);
    test.skip(!order, 'no ready order from an active source connection left on the stack');
    const deliveryMethodId = resolveOrderDeliveryMethodId(order!);
    await ensureCarrierRouting(api, order!.sourceConnectionId, deliveryMethodId, connectionId, service!.id);

    const result = await api.shipments.generateLabel({
      sourceConnectionId: order!.sourceConnectionId,
      sourceDeliveryMethodId: deliveryMethodId,
      orderId: order!.internalOrderId,
      deliveryIntent: intent,
      ...(intent === 'pickup_point'
        ? { paczkomatId: INPOST_POINT, recipient: buildPickupRecipient(order!) }
        : { recipient: buildCourierRecipient(order!) }),
      parcel: { ...SYNTHETIC_COURIER_PARCEL },
    });
    return { order: order!, shipment: await resolveDispatchedShipment(api, result, order!.internalOrderId) };
  }
});

/**
 * A ready order whose source connection is active. Routing rules refuse a
 * disabled source (409), and a stack may keep marketplace sources disabled so
 * a test run cannot spend their live tokens.
 */
async function resolveOrderFromActiveSource(
  api: ApiClient,
  env: Pick<E2eEnv, 'orderId'>,
): Promise<OrderRecord | null> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const order = await resolveShippingTestOrder(api, env);
    if (!order) return null;
    const source = await api.connections.getById(order.sourceConnectionId);
    if (source.status === 'active') return order;
  }
  return null;
}

async function openShippingTab(page: Page, internalOrderId: string): Promise<void> {
  await open(page, `/orders/${internalOrderId}`);
  await page.getByRole('tab', { name: /Shipping and documents/ }).click();
  await page.getByTestId('label-card-panel').waitFor();
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

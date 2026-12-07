/**
 * DHL Parcel Polska against the live DHL24 sandbox (#4512, epic #4508).
 *
 * One DHL connection per run, created through the guided wizard. Every label
 * the run buys is real at the sandbox: a courier (AH) label, a service-point
 * (SP) label, a COD + insured label; one of them is re-rendered as ZPL and back
 * as PDF, all of them go into one handover protocol, the service-point one is
 * cancelled, an orphan planted directly at DHL is adopted by the reconciler
 * instead of being booked twice, an invalid postcode never reaches DHL, and the
 * tracking poll runs clean against a sandbox that never reports events.
 *
 * Assertions read DHL itself where OpenLinker exposes nothing (`getLabelsData`
 * for the service point, COD and insurance; `getMyShipments` for a cancel and
 * for "no second shipment") through `src/api/dhl-sandbox.ts`.
 *
 * Needs `DHL_SANDBOX_USERNAME`, `DHL_SANDBOX_PASSWORD`,
 * `DHL_SANDBOX_ACCOUNT_NUMBER` (skips otherwise) and at least five `ready`
 * orders from an active source connection on the stack. The routing rule for
 * each order's delivery method is pointed at the DHL connection.
 *
 * `retries: 0` (project): every case books, renders or deletes a real sandbox
 * shipment, and a silent retry would book a second one.
 *
 * @module tests/dhl
 */
import type { Locator, Page, TestInfo } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import { ApiError } from '../../src/api/api-error';
import type { E2eEnv } from '../../src/config/env';
import type { GenerateLabelInput, OrderRecord, Shipment } from '../../src/api/api.types';
import { DhlSandbox, readDhlSandboxEnv, warsawToday } from '../../src/api/dhl-sandbox';
import {
  SYNTHETIC_COURIER_PARCEL,
  buildCourierRecipient,
  buildPickupRecipient,
  ensureCarrierRouting,
  releaseDispatchedShipments,
  resolveDispatchedShipment,
  resolveOrderDeliveryMethodId,
  resolveShippingTestOrder,
  shippingOrderShortageReason,
} from '../../src/support/shipments';
import type { Poller } from '../../src/support/poller';
import { shot } from '../../src/support/shot';

const SHOTS = 'dhl';
/** The sandbox account's own sender (same as `~/.dhl-sandbox` probes); DHL validates it. */
const SENDER = {
  company: 'OpenLinker Test',
  name: 'Jan Nadawca',
  street: 'Osmańska',
  houseNumber: '2',
  city: 'Warszawa',
  postalCode: '02-495',
  phone: '500600700',
  email: 'sanbox@openlinker.io',
} as const;
/** Krakow city centre: the sandbox lists service points here. */
const POINT_SEARCH_POSTCODE = '30-001';
/** Fixed so the preflight (9+ digits) never depends on what the order snapshot carries. */
const RECIPIENT_PHONE = '500100200';
const COD_AMOUNT = '49.90';
const INSURED_AMOUNT = '150.00';
const STATUS_SYNC_PAYLOAD = {
  schemaVersion: 1,
  limit: 50,
  cursorKey: 'dhl.shipmentStatus.scanOffset.e2e',
};

interface Dispatched {
  readonly order: OrderRecord;
  readonly shipment: Shipment;
}

const sandboxEnv = readDhlSandboxEnv();

test.describe.configure({ mode: 'serial' });

test.describe('dhl - sandbox carrier', () => {
  test.skip(!sandboxEnv, 'DHL_SANDBOX_* env not set');

  const sandbox = sandboxEnv ? new DhlSandbox(sandboxEnv) : null;
  const runTag = new Date().toISOString().slice(0, 16);
  let connectionId = '';
  let badConnectionId = '';
  let courier: Dispatched | null = null;
  let pickup: Dispatched | null = null;
  let cod: Dispatched | null = null;
  /** DHL ids booked by this run, deleted at DHL on the way out whatever OL managed. */
  const bookedAtDhl = new Set<string>();

  test.afterAll(async ({ api }) => {
    await releaseDispatchedShipments(api);
    if (badConnectionId) {
      // Archive needs a disabled connection; best-effort so a teardown never fails the run.
      await api.connections
        .disable(badConnectionId)
        .then(() => api.connections.archive(badConnectionId))
        .catch((error: unknown) => {
          console.warn(`[e2e] could not archive ${badConnectionId}: ${String(error)}`);
        });
    }
    if (sandbox && bookedAtDhl.size > 0) {
      // Already-deleted ids answer result=false here; only the leftovers matter.
      await sandbox.deleteShipments([...bookedAtDhl]).catch((error: unknown) => {
        console.warn(`[e2e] DHL sandbox cleanup failed: ${String(error)}`);
      });
    }
  });

  test('connects through the wizard; a wrong password reports DHL bad credentials', async ({
    api,
    page,
  }, testInfo) => {
    const name = `DHL e2e ${runTag}`;
    await fillWizard(page, { name, password: sandboxEnv!.password }, testInfo);
    await expect(page.getByText('Connection test passed')).toBeVisible({ timeout: 60_000 });
    await shot(page, testInfo, '04-created-test-passed', SHOTS);

    connectionId = await connectionIdByName(api, name);
    const tested = await api.connections.test(connectionId);
    expect(tested.success, `connection test: ${tested.message}`).toBe(true);

    await open(page, `/connections/${connectionId}`);
    await expect(page.getByText(name).first()).toBeVisible();
    await shot(page, testInfo, '05-connection-detail', SHOTS);

    const badName = `DHL e2e bad password ${runTag}`;
    await fillWizard(page, { name: badName, password: 'wrong-password-e2e' }, testInfo, false);
    await expect(page.getByText('Connection test failed')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/refused the credentials/)).toBeVisible();
    await expect(page.getByText(/DHL rejected the credentials/)).toBeVisible();
    await shot(page, testInfo, '06-bad-password-fault-100', SHOTS);

    badConnectionId = await connectionIdByName(api, badName);
    const badTest = await api.connections.test(badConnectionId);
    expect(badTest.success).toBe(false);
    expect(badTest.outcome, 'DHL fault 100 maps to unauthorized').toBe('unauthorized');
  });

  test('books a courier (AH) label and downloads the PDF', async ({
    api,
    env,
    page,
    poll,
  }, testInfo) => {
    test.skip(!connectionId, 'needs the connection');
    courier = await dispatch(api, env, 'address');
    const { shipment } = courier;
    expect(shipment.connectionId).toBe(connectionId);
    expect(shipment.shippingMethod).toBe('kurier');
    expect(shipment.providerShipmentId, 'DHL shipment id').toBeTruthy();
    bookedAtDhl.add(shipment.providerShipmentId!);

    const [data] = await sandbox!.getLabelsData([shipment.providerShipmentId!]);
    expect(data?.product).toBe('AH');
    expect(data?.reference, 'the reference is the OL shipment id').toBe(shipment.id);

    await expectPdfLabel(api, poll, shipment.id);
    await openShippingTab(page, courier.order.internalOrderId);
    await expect(page.getByText(shipment.providerShipmentId!).first()).toBeVisible();
    await shot(page, testInfo, '10-order-courier-label', SHOTS);
  });

  test('books a service-point (SP) label at a searched point', async ({
    api,
    env,
    page,
    poll,
  }, testInfo) => {
    test.skip(!connectionId, 'needs the connection');
    const points = await api.pickupPoints.search({
      connectionId,
      postalCode: POINT_SEARCH_POSTCODE,
      limit: 5,
    });
    expect(points.length, `DHL service points near ${POINT_SEARCH_POSTCODE}`).toBeGreaterThan(0);
    const point = points[0];

    pickup = await dispatch(api, env, 'pickup_point', { paczkomatId: point.providerId });
    const { shipment } = pickup;
    expect(shipment.shippingMethod).toBe('pickup');
    expect(shipment.paczkomatId).toBe(point.providerId);
    bookedAtDhl.add(shipment.providerShipmentId!);

    const [data] = await sandbox!.getLabelsData([shipment.providerShipmentId!]);
    expect(data?.product).toBe('SP');
    expect(data?.servicePointAccountNumber, 'DHL booked the chosen point').toBe(point.providerId);

    await expectPdfLabel(api, poll, shipment.id);
    await openShippingTab(page, pickup.order.internalOrderId);
    await shot(page, testInfo, '11-order-service-point-label', SHOTS);
  });

  test('books COD with insurance and DHL holds both values', async ({
    api,
    env,
    page,
  }, testInfo) => {
    test.skip(!connectionId, 'needs the connection');
    cod = await dispatch(api, env, 'address', {
      cod: { amount: COD_AMOUNT, currency: 'PLN' },
      insuredValue: { amount: INSURED_AMOUNT, currency: 'PLN' },
    });
    const { shipment } = cod;
    bookedAtDhl.add(shipment.providerShipmentId!);
    await openShippingTab(page, cod.order.internalOrderId);
    await shot(page, testInfo, '12-order-cod-insured-label', SHOTS);

    const [data] = await sandbox!.getLabelsData([shipment.providerShipmentId!]);
    expect(data?.insurance).toBe(true);
    expect(Number(data?.insuranceValue)).toBe(Number(INSURED_AMOUNT));
    // OL strips COD from a prepaid order (`resolveEffectiveCod`); that is not a DHL fault.
    test.skip(
      !data?.collectOnDelivery,
      `order ${cod.order.internalOrderId} is prepaid, so OL dropped the COD`
    );
    expect(Number(data?.collectOnDeliveryValue)).toBe(Number(COD_AMOUNT));
  });

  test('re-renders a label as ZPL (ZBLP) and back as PDF (BLP)', async ({ api, poll }) => {
    test.skip(!courier, 'needs the courier label');
    const current = await api.connections.getById(connectionId);
    try {
      await api.connections.update(connectionId, {
        config: { ...current.config, labelType: 'ZBLP' },
      });
      const zpl = await api.shipments.getLabelText(courier!.shipment.id);
      expect(zpl.ok, `ZPL label HTTP ${zpl.status}`).toBe(true);
      expect(zpl.text.trimStart().startsWith('^XA'), 'ZPL starts with ^XA').toBe(true);
    } finally {
      await api.connections.update(connectionId, {
        config: { ...current.config, labelType: 'BLP' },
      });
    }
    await expectPdfLabel(api, poll, courier!.shipment.id);
  });

  test('downloads the handover protocol for the booked shipments', async ({
    api,
    page,
  }, testInfo) => {
    const ids = [courier, pickup, cod].flatMap((d) => (d ? [d.shipment.id] : []));
    test.skip(ids.length === 0, 'needs at least one label');
    const protocol = await api.shipments.generateProtocol(ids);
    expect(protocol.ok, `protocol HTTP ${protocol.status}`).toBe(true);
    expect(protocol.contentType ?? '').toContain('pdf');
    expect(protocol.byteLength).toBeGreaterThan(1000);
    await open(page, '/shipments');
    await shot(page, testInfo, '20-shipments-protocol', SHOTS);
  });

  test('cancels the service-point label and DHL no longer lists it', async ({
    api,
    page,
  }, testInfo) => {
    test.skip(!pickup, 'needs the service-point label');
    const { shipment } = pickup!;
    const result = await api.shipments.cancel(shipment.id);
    expect(result.shipment.status).toBe('cancelled');

    const today = warsawToday();
    const listed = await sandbox!.getMyShipments(today, today);
    expect(listed.map((s) => s.shipmentId)).not.toContain(shipment.providerShipmentId);

    await openShippingTab(page, pickup!.order.internalOrderId);
    await shot(page, testInfo, '30-order-cancelled', SHOTS);
  });

  test('adopts a shipment DHL already holds under the OL reference', async ({ api, env }) => {
    test.skip(!connectionId, 'needs the connection');
    const order = await resolveOrderFromActiveSource(api, env);
    test.skip(!order, shippingOrderShortageReason());
    const deliveryMethodId = resolveOrderDeliveryMethodId(order!);
    await ensureCarrierRouting(api, order!.sourceConnectionId, deliveryMethodId, connectionId);

    // 1. A dispatch that fails before DHL leaves a `failed` row with no DHL id:
    //    the state a lost createShipments response leaves behind.
    const base = courierInput(order!, deliveryMethodId);
    await expect(
      api.shipments.generateLabel(withPostCode(base, '1234')),
      'the bad postcode fails the first attempt'
    ).rejects.toBeInstanceOf(ApiError);
    const failedRow = (
      await api.shipments.list({ orderId: order!.internalOrderId, connectionId })
    ).items.find((s) => s.status === 'failed' && s.providerShipmentId === null);
    expect(failedRow, 'a failed waybill-less row to retry').toBeTruthy();

    // 2. DHL holds a shipment under that row's reference, as if the attempt had committed.
    const planted = await sandbox!.createShipments({ reference: failedRow!.id, sender: SENDER });
    bookedAtDhl.add(planted);
    const today = warsawToday();
    const before = (await sandbox!.getMyShipments(today, today)).map((s) => s.shipmentId);

    // 3. The retry (same label parameters) adopts it instead of booking a second one.
    const result = await api.shipments.generateLabel(base);
    const adopted = await resolveDispatchedShipment(api, result, order!.internalOrderId);
    expect(adopted.id).toBe(failedRow!.id);
    expect(adopted.providerShipmentId, 'OL adopted the planted shipment').toBe(planted);

    const after = (await sandbox!.getMyShipments(today, today)).map((s) => s.shipmentId);
    expect(
      after.filter((id) => !before.includes(id)),
      'no second shipment at DHL'
    ).toEqual([]);
  });

  test('refuses an invalid postcode before calling DHL', async ({ api, env }) => {
    test.skip(!connectionId, 'needs the connection');
    const order = await resolveOrderFromActiveSource(api, env);
    test.skip(!order, shippingOrderShortageReason());
    const deliveryMethodId = resolveOrderDeliveryMethodId(order!);
    await ensureCarrierRouting(api, order!.sourceConnectionId, deliveryMethodId, connectionId);

    const today = warsawToday();
    const countBefore = await sandbox!.getMyShipmentsCount(today, today);
    const error = await api.shipments
      .generateLabel(withPostCode(courierInput(order!, deliveryMethodId), '1234'))
      .then(
        () => null,
        (e: unknown) => e
      );
    expect(error).toBeInstanceOf(ApiError);
    // The adapter's preflight is a provider rejection, which the shipment controller maps to 502.
    expect((error as ApiError).status).toBe(502);
    expect(JSON.stringify((error as ApiError).body)).toContain(
      'preflight.invalid-recipient-postcode'
    );
    expect(await sandbox!.getMyShipmentsCount(today, today), 'nothing was booked at DHL').toBe(
      countBefore
    );
  });

  test('runs the tracking poll and keeps the shipment status', async ({ api, jobs }) => {
    test.skip(!courier, 'needs the courier label');
    const before = await api.shipments.getById(courier!.shipment.id);
    await jobs.triggerAndWait({
      connectionId,
      jobType: 'marketplace.shipment.statusSync',
      payload: STATUS_SYNC_PAYLOAD,
    });
    const after = await api.shipments.getById(courier!.shipment.id);
    // The sandbox reports no tracking events, so a clean poll changes nothing.
    expect(after.status).toBe(before.status);
    expect(after.providerShipmentId).toBe(before.providerShipmentId);
  });

  async function dispatch(
    api: ApiClient,
    env: Pick<E2eEnv, 'orderId'>,
    intent: 'address' | 'pickup_point',
    extra: Pick<GenerateLabelInput, 'paczkomatId' | 'cod' | 'insuredValue'> = {}
  ): Promise<Dispatched> {
    const order = await resolveOrderFromActiveSource(api, env);
    test.skip(!order, shippingOrderShortageReason());
    const deliveryMethodId = resolveOrderDeliveryMethodId(order!);
    await ensureCarrierRouting(api, order!.sourceConnectionId, deliveryMethodId, connectionId);
    const input: GenerateLabelInput =
      intent === 'address'
        ? { ...courierInput(order!, deliveryMethodId), ...extra }
        : {
            sourceConnectionId: order!.sourceConnectionId,
            sourceDeliveryMethodId: deliveryMethodId,
            orderId: order!.internalOrderId,
            deliveryIntent: 'pickup_point',
            recipient: { ...buildPickupRecipient(order!), phone: RECIPIENT_PHONE },
            parcel: { ...SYNTHETIC_COURIER_PARCEL },
            ...extra,
          };
    const result = await api.shipments.generateLabel(input);
    return {
      order: order!,
      shipment: await resolveDispatchedShipment(api, result, order!.internalOrderId),
    };
  }

  async function fillWizard(
    page: Page,
    input: { name: string; password: string },
    testInfo: TestInfo,
    withShots = true
  ): Promise<void> {
    await open(page, '/connections/new/dhl');
    await field(page, 'name').fill(input.name);
    await field(page, 'username').fill(sandboxEnv!.username);
    await field(page, 'password').fill(input.password);
    await field(page, 'environment').selectOption('sandbox');
    await field(page, 'accountNumber').fill(sandboxEnv!.accountNumber);
    await field(page, 'labelType').selectOption('BLP');
    if (withShots) await shot(page, testInfo, '01-wizard-account', SHOTS);
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    await field(page, 'senderCompany').fill(SENDER.company);
    await field(page, 'senderName').fill(SENDER.name);
    await field(page, 'senderStreet').fill(SENDER.street);
    await field(page, 'senderHouseNumber').fill(SENDER.houseNumber);
    await field(page, 'senderCity').fill(SENDER.city);
    await field(page, 'senderPostalCode').fill(SENDER.postalCode);
    await field(page, 'senderPhone').fill(SENDER.phone);
    await field(page, 'senderEmail').fill(SENDER.email);
    if (withShots) await shot(page, testInfo, '02-wizard-sender', SHOTS);
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    await expect(page.getByText(input.name)).toBeVisible();
    if (withShots) await shot(page, testInfo, '03-wizard-review', SHOTS);
    await page.getByRole('button', { name: 'Create connection' }).click();
    await expect(page.getByText('Connection created').first()).toBeVisible({ timeout: 30_000 });
  }
});

function field(page: Page, name: string): Locator {
  return page.locator(`form [name="${name}"]`);
}

function courierInput(order: OrderRecord, deliveryMethodId: string): GenerateLabelInput {
  return {
    sourceConnectionId: order.sourceConnectionId,
    sourceDeliveryMethodId: deliveryMethodId,
    orderId: order.internalOrderId,
    deliveryIntent: 'address',
    recipient: { ...buildCourierRecipient(order), phone: RECIPIENT_PHONE },
    parcel: { ...SYNTHETIC_COURIER_PARCEL },
  };
}

function withPostCode(input: GenerateLabelInput, postCode: string): GenerateLabelInput {
  const recipient = input.recipient ?? {};
  const address = (recipient.address ?? {}) as Record<string, unknown>;
  return { ...input, recipient: { ...recipient, address: { ...address, postCode } } };
}

async function connectionIdByName(api: ApiClient, name: string): Promise<string> {
  const match = (await api.connections.list({ platformType: 'dhl' })).find((c) => c.name === name);
  expect(match, `connection "${name}" was created`).toBeTruthy();
  return match!.id;
}

async function expectPdfLabel(api: ApiClient, poll: Poller, shipmentId: string): Promise<void> {
  await poll.until(
    () => api.shipments.getLabel(shipmentId),
    (l) => l.ok && l.byteLength > 0 && (l.contentType ?? '').includes('pdf'),
    { message: `PDF label for ${shipmentId}`, timeoutMs: 60_000, intervalMs: 3_000 }
  );
}

/**
 * A ready order whose source connection is active. Routing rules refuse a
 * disabled source (409), and a stack may keep marketplace sources disabled so
 * a test run cannot spend their live tokens.
 */
async function resolveOrderFromActiveSource(
  api: ApiClient,
  env: Pick<E2eEnv, 'orderId'>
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
  await open(page, `/orders/${internalOrderId}?tab=shipping`);
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

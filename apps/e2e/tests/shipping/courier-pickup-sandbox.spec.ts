/**
 * Courier pickup and handover against live carrier sandboxes (#831).
 *
 * For every carrier account on the stack (Allegro "Wysyłam z Allegro", InPost,
 * DPD, DHL, Furgonetka) one run walks the operator's whole day on a REAL
 * sandbox: buy a courier label, ask what the account can do, list the pickup
 * windows, book a courier, read its status, cancel it where the carrier allows,
 * hand the parcel over and download the protocol. Each step is recorded with
 * the carrier's own answer, so the report says what works at the carrier and
 * what does not, rather than what a unit test with a fake carrier believes.
 *
 * Needs, per carrier, an ACTIVE connection on the stack and at least one ready
 * order from an active source. DPD is created here from `DPD_SANDBOX_LOGIN` /
 * `DPD_SANDBOX_PASSWORD` / `DPD_SANDBOX_FID` when the stack has none. A carrier
 * with neither is skipped, never faked.
 *
 * `retries: 0` in spirit: every case books a real sandbox shipment and courier,
 * and a silent retry would book a second one. Each carrier is its own test, so
 * one carrier failing does not hide what the others did.
 *
 * @module tests/shipping
 */
import type { Page } from '@playwright/test';

import { test, expect } from '../../src/fixtures/test';
import type { ApiClient } from '../../src/api/api-client';
import { ApiError } from '../../src/api/api-error';
import type { CourierPickup, GenerateLabelInput, OrderRecord, Shipment } from '../../src/api/api.types';
import {
  SYNTHETIC_COURIER_PARCEL,
  buildCourierRecipient,
  buildPickupRecipient,
  ensureCarrierRouting,
  resolveDispatchedShipment,
  resolveOrderDeliveryMethodId,
} from '../../src/support/shipments';
import { shot } from '../../src/support/shot';

const SHOTS = 'courier-pickup';
const RECIPIENT_PHONE = '500100200';
/** A Kraków locker the InPost sandbox knows (same as the Furgonetka sandbox spec). */
const INPOST_LOCKER = 'KRA80M';

/** The carriers this run tries, in the order the screen lists them. */
const CARRIERS = [
  { platformType: 'allegro', label: 'Allegro (Wysyłam z Allegro)', allegroOrdersOnly: true },
  { platformType: 'inpost', label: 'InPost' },
  { platformType: 'dpd', label: 'DPD' },
  { platformType: 'dhl', label: 'DHL' },
  { platformType: 'furgonetka', label: 'Furgonetka' },
] as const;

/** One step of one carrier's run, as the report prints it. */
interface StepRecord {
  step: string;
  ok: boolean;
  detail: string;
}

const report = new Map<string, StepRecord[]>();
const claimedOrders = new Set<string>();

// Not serial: one carrier failing must not stop the others from running.
test.describe.configure({ mode: 'default' });

test.describe('courier pickup + handover - live carrier sandboxes', () => {
  // Per test, not afterAll: a failed test restarts the worker, which would split one report.
  test.afterEach(async ({}, testInfo) => {
    const label = [...report.keys()].find((k) => testInfo.title.startsWith(k));
    if (!label) return;
    const text = [`## ${label}`, ...report.get(label)!.map((s) => `- [${s.ok ? 'ok' : 'FAIL'}] ${s.step}: ${s.detail}`)].join('\n');
    console.log(`\n${text}\n`);
    await testInfo.attach('courier-pickup-report.md', { body: text, contentType: 'text/markdown' });
  });

  for (const carrier of CARRIERS) {
    test(`${carrier.label}: label, pickup, cancel, handover, protocol`, async ({ api, page }, testInfo) => {
      test.setTimeout(240_000);
      const steps: StepRecord[] = [];
      report.set(carrier.label, steps);
      const record = (step: string, ok: boolean, detail: string): void => {
        steps.push({ step, ok, detail });
      };

      const connectionId =
        (await activeConnection(api, carrier.platformType)) ??
        (carrier.platformType === 'dpd' ? await createDpdConnection(api) : null);
      if (!connectionId) {
        record('connection', false, 'no active connection and no sandbox credentials - skipped');
        test.skip(true, `no ${carrier.platformType} connection`);
        return;
      }
      record('connection', true, connectionId);

      // 1. A real courier label.
      const order = await claimOrder(api, (o) =>
        // Allegro Delivery books couriers only for a courier delivery method, never a locker or point.
        'allegroOrdersOnly' in carrier
          ? o.sourcePlatformType === 'allegro' && /kurier/i.test(shippingMethodName(o))
          : true,
      );
      if (!order) {
        record('label', false, 'no ready order from an active source left');
        test.skip(true, 'no order');
        return;
      }
      let shipment: Shipment;
      try {
        shipment = await dispatch(api, order, connectionId, carrier.platformType);
        record('label', true, `${shipment.providerShipmentId ?? '(no carrier id)'} carrier=${shipment.carrier ?? '-'}`);
      } catch (error) {
        record('label', false, describe(error));
        throw error;
      }
      const carrierCode = shipment.carrier ?? undefined;

      // 2. What the account says it can do.
      const caps = await api.courierPickups.capabilities(connectionId, carrierCode);
      record(
        'capabilities',
        true,
        `canBook=${caps.canBook} proposesWindows=${caps.proposesWindows} canCancel=${caps.canCancel} issuesProtocol=${String(caps.issuesProtocol)}`,
      );

      await openHandover(page);
      await shot(page, testInfo, `${carrier.platformType}-01-before`, SHOTS);

      // 3. Windows and booking, where the carrier books couriers.
      const bookOnce = async (step: string): Promise<CourierPickup | null> => {
        const readyDate = nextBusinessDay();
        try {
          const answer = caps.proposesWindows
            ? await api.courierPickups.windows({ connectionId, shipmentIds: [shipment.id], readyDate })
            : { windows: [], dayOnly: true };
          record(
            `${step}: windows`,
            true,
            answer.windows.length > 0
              ? answer.windows.slice(0, 4).map((w) => `${w.date} ${w.from}-${w.to}`).join(', ')
              : `none (dayOnly=${answer.dayOnly})`,
          );
          const window = answer.windows[0];
          if (!window && !answer.dayOnly) {
            record(step, false, 'no window and the carrier takes no day-only booking');
            return null;
          }
          const booked = await api.courierPickups.book({
            connectionId,
            shipmentIds: [shipment.id],
            readyDate: window?.date ?? readyDate,
            window,
          });
          record(step, booked.status !== 'refused', pickupLine(booked));
          return booked;
        } catch (error) {
          record(step, false, describe(error));
          return null;
        }
      };
      let pickup: CourierPickup | null = null;
      const droppedOff = caps.dropOffMethods.includes(shipment.shippingMethod);
      if (droppedOff) {
        // The seller drops this one off: OpenLinker must not book a courier for it.
        const refused = await api.courierPickups
          .windows({ connectionId, shipmentIds: [shipment.id] })
          .then(() => null, (error: unknown) => error);
        record(
          'no courier for a drop-off',
          refused instanceof ApiError && refused.status === 400,
          refused instanceof ApiError ? `HTTP ${refused.status}` : 'windows were offered',
        );
      } else if (caps.canBook) {
        pickup = await bookOnce('book');
      } else {
        record('book', true, 'carrier books no courier from OpenLinker (expected for this account)');
      }

      // 4. Status read-back.
      if (pickup) {
        try {
          pickup = await api.courierPickups.refresh(pickup.id);
          record('status', pickup.status !== 'refused', pickupLine(pickup));
        } catch (error) {
          record('status', false, describe(error));
        }
        await openHandover(page);
        await shot(page, testInfo, `${carrier.platformType}-02-booked`, SHOTS);
      }

      // 5. Cancel, where the carrier allows it.
      if (pickup && caps.canCancel && pickup.status === 'confirmed' && !caps.canCancelConfirmed) {
        // The carrier drops only a queued order; OpenLinker must refuse at once, not ask it.
        const refused = await api.courierPickups.cancel(pickup.id).then(() => null, (error: unknown) => error);
        record(
          'cancel after confirm',
          refused instanceof ApiError && refused.status === 422,
          refused instanceof ApiError ? `HTTP ${refused.status}: only the carrier panel can call it off` : 'was cancelled',
        );
      } else if (pickup && caps.canCancel && pickup.status !== 'refused') {
        try {
          const cancelled = await api.courierPickups.cancel(pickup.id);
          record('cancel', cancelled.status === 'cancelled', pickupLine(cancelled));
          // A real day books the courier again after calling one off; the handover then follows it.
          if (cancelled.status === 'cancelled') pickup = await bookOnce('rebook after cancel');
        } catch (error) {
          record('cancel', false, describe(error));
        }
      } else if (pickup) {
        record('cancel', true, 'not offered for this carrier (expected)');
      }

      // 6. Handover and protocol.
      try {
        const result = await api.courierHandovers.create(connectionId, [shipment.id]);
        const outcome = result.shipments.map((s) => `${s.outcome}${s.relayQueued ? '+relay' : ''}`).join(',');
        const handover = result.handover;
        record('handover', handover !== null, `outcome=${outcome} hasProtocol=${handover?.hasProtocol ?? '-'}`);
        if (handover?.hasProtocol) {
          const pdf = await api.courierHandovers.protocol(handover.id);
          record('protocol', pdf.ok && pdf.byteLength > 0, `${pdf.status} ${pdf.contentType ?? '-'} ${pdf.byteLength} B`);
        } else if (handover?.protocolIssue === 'later') {
          // Not a failure: the carrier issues it on the shipment day, and the handover stands.
          record('protocol', true, `comes later: ${handover.protocolIssueMessage ?? '-'}`);
        } else if (handover?.protocolIssue === 'failed') {
          record('protocol', false, `refused: ${handover.protocolIssueMessage ?? '-'}`);
        } else {
          record('protocol', droppedOff || caps.issuesProtocol !== true, 'carrier issued no protocol');
        }
      } catch (error) {
        record('handover', false, describe(error));
      }
      await openHandover(page);
      await shot(page, testInfo, `${carrier.platformType}-03-after`, SHOTS);

      const failed = steps.filter((s) => !s.ok);
      expect.soft(failed, failed.map((s) => `${s.step}: ${s.detail}`).join('\n')).toEqual([]);
    });
  }
});

async function activeConnection(api: ApiClient, platformType: string): Promise<string | null> {
  const list = await api.connections.list({ platformType, status: 'active' });
  return list.find((c) => (c.enabledCapabilities ?? []).includes('ShippingProviderManager'))?.id ?? null;
}

async function createDpdConnection(api: ApiClient): Promise<string | null> {
  const login = process.env.DPD_SANDBOX_LOGIN;
  const password = process.env.DPD_SANDBOX_PASSWORD;
  const fid = process.env.DPD_SANDBOX_FID;
  if (!login || !password || !fid) return null;
  const created = await api.connections.create({
    platformType: 'dpd',
    name: `DPD sandbox ${new Date().toISOString().slice(0, 16)}`,
    credentials: { login, password },
    config: {
      environment: 'sandbox',
      payerFid: fid,
      masterFid: fid,
      senderAddress: {
        company: 'OpenLinker Test',
        name: 'Jan Nadawca',
        address: 'Osmańska 2',
        city: 'Warszawa',
        postalCode: '02-222',
        countryCode: 'PL',
        phone: '500600700',
        email: 'sandbox@openlinker.io',
      },
    },
  } as Parameters<ApiClient['connections']['create']>[0]);
  return created.id;
}

async function claimOrder(api: ApiClient, accept: (o: OrderRecord & { sourcePlatformType?: string }) => boolean): Promise<OrderRecord | null> {
  const page = await api.orders.list({ limit: 100 });
  const sources = new Map<string, { active: boolean; platformType: string }>();
  for (const order of page.items) {
    if (order.recordStatus !== 'ready' || claimedOrders.has(order.internalOrderId)) continue;
    if (!sources.has(order.sourceConnectionId)) {
      const source = await api.connections.getById(order.sourceConnectionId);
      sources.set(order.sourceConnectionId, { active: source.status === 'active', platformType: source.platformType });
    }
    const source = sources.get(order.sourceConnectionId)!;
    if (!source.active || !accept({ ...order, sourcePlatformType: source.platformType })) continue;
    if ((await api.shipments.active(order.internalOrderId).catch(() => order)) !== null) continue;
    claimedOrders.add(order.internalOrderId);
    return order;
  }
  return null;
}

async function dispatch(api: ApiClient, order: OrderRecord, connectionId: string, platformType: string): Promise<Shipment> {
  const deliveryMethodId = resolveOrderDeliveryMethodId(order);
  // A carrier hosted on the order's own source (Allegro Delivery) is brokered by the source.
  const kind = order.sourceConnectionId === connectionId ? 'source_brokered' : 'ol_managed_carrier';
  // Furgonetka brokers several carriers; the route has to name one (its DPD courier service here).
  const serviceId =
    platformType === 'furgonetka'
      ? ((await api.shippingServices.list(connectionId)).services.find(
          (s) => s.carrier === 'dpd' && s.methods.includes('kurier'),
        )?.id ?? null)
      : null;
  await ensureCarrierRouting(api, order.sourceConnectionId, deliveryMethodId, connectionId, serviceId, kind);
  // The InPost sandbox org has no courier contract (trucker id), so InPost runs a locker parcel
  // posted with a courier collection (sending_method dispatch_order), which is what a pickup order serves.
  const input: GenerateLabelInput =
    platformType === 'inpost'
      ? {
          sourceConnectionId: order.sourceConnectionId,
          sourceDeliveryMethodId: deliveryMethodId,
          orderId: order.internalOrderId,
          deliveryIntent: 'pickup_point',
          paczkomatId: INPOST_LOCKER,
          recipient: { ...buildPickupRecipient(order), phone: RECIPIENT_PHONE },
          parcel: { ...SYNTHETIC_COURIER_PARCEL, template: 'small' },
        }
      : {
          sourceConnectionId: order.sourceConnectionId,
          sourceDeliveryMethodId: deliveryMethodId,
          orderId: order.internalOrderId,
          deliveryIntent: 'address',
          // Allegro Delivery refuses a phone without the international prefix.
          recipient: {
            ...buildCourierRecipient(order),
            phone: platformType === 'allegro' ? `+48${RECIPIENT_PHONE}` : RECIPIENT_PHONE,
            // Furgonetka refuses a receiver name with anything but letters ("notAlpha").
            ...(platformType === 'furgonetka' ? { name: 'Jan Kowalski' } : {}),
          },
          parcel: { ...SYNTHETIC_COURIER_PARCEL },
        };
  return resolveDispatchedShipment(api, await api.shipments.generateLabel(input), order.internalOrderId);
}

function shippingMethodName(order: OrderRecord): string {
  const shipping = (order.orderSnapshot as { shipping?: { methodName?: unknown } }).shipping;
  return typeof shipping?.methodName === 'string' ? shipping.methodName : '';
}

/** Tomorrow, or Monday when tomorrow is a weekend: couriers book working days. */
function nextBusinessDay(): string {
  const d = new Date();
  do d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6);
  return d.toISOString().slice(0, 10);
}

function pickupLine(p: CourierPickup): string {
  const window = p.window ? `${p.window.date} ${p.window.from}-${p.window.to}` : 'no window';
  return `status=${p.status} ${window} ref=${p.carrierPickupReference ?? '-'}${p.errorMessage ? ` error="${p.errorMessage}"` : ''}`;
}

function describe(error: unknown): string {
  if (error instanceof ApiError) return `HTTP ${error.status} ${JSON.stringify(error.body).slice(0, 400)}`;
  return String(error).slice(0, 400);
}

async function openHandover(page: Page): Promise<void> {
  await page.goto('/shipments/handover');
  await page.waitForLoadState('networkidle');
}


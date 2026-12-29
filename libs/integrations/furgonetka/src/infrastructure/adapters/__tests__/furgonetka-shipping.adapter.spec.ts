/**
 * Furgonetka shipping adapter - unit tests over a scripted HTTP client.
 *
 * Routes are keyed `METHOD path`; a value is the reply, an Error is thrown,
 * and a function computes the reply (to script a sequence).
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  isBookingIdempotent,
  LabelNotReadyException,
  ShippingProviderRejectionException,
  type GenerateLabelCommand,
} from '@openlinker/core/shipping';

import { FurgonetkaApiException } from '../../../domain/exceptions/furgonetka-api.exception';
import type { FurgonetkaConnectionConfig } from '../../../domain/types/furgonetka-config.types';
import type { FurgonetkaBinaryResponse, IFurgonetkaHttpClient } from '../../http/furgonetka-http-client.interface';
import { deriveFurgonetkaCommandUuid } from '../../mappers/furgonetka-shipping.mapper';
import { FurgonetkaShippingAdapter } from '../furgonetka-shipping.adapter';

function fixture<T>(name: string): T {
  return (JSON.parse(readFileSync(resolve(__dirname, '..', '__fixtures__', name), 'utf8')) as { body: T }).body;
}

/** A reply, an Error to throw, or a function computing the reply. */
type Route = unknown;

function fakeHttp(routes: Record<string, Route>): { http: IFurgonetkaHttpClient; calls: string[]; bodies: Record<string, unknown> } {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const answer = (key: string, body?: unknown): Promise<unknown> => {
    calls.push(key);
    if (body !== undefined) {
      bodies[key] = body;
    }
    if (!(key in routes)) {
      return Promise.reject(new Error(`unscripted call ${key}`));
    }
    const route = routes[key];
    if (route instanceof Error) {
      return Promise.reject(route);
    }
    return Promise.resolve(typeof route === 'function' ? (route as (b: unknown) => unknown)(body) : route);
  };
  const http: IFurgonetkaHttpClient = {
    get: <T>(path: string) => answer(`GET ${path}`) as Promise<T>,
    post: <T>(path: string, body: unknown) => answer(`POST ${path}`, body) as Promise<T>,
    put: <T>(path: string, body: unknown) => answer(`PUT ${path}`, body) as Promise<T>,
    delete: async (path: string) => {
      await answer(`DELETE ${path}`);
    },
    getBinary: (path: string) => answer(`GET ${path}`) as Promise<FurgonetkaBinaryResponse>,
    postBinary: (path: string, body: unknown) => answer(`POST ${path}`, body) as Promise<FurgonetkaBinaryResponse>,
  };
  return { http, calls, bodies };
}

const SHIPMENT_ID = 'ol_shipment_9f1c2e3d4b5a69788796a5b4c3d2e1f0';
const REF = '9f1c2e3d4b5a69788796a5b4c3d2e1f0';
const ORDER_PATH = `/order-commands/${deriveFurgonetkaCommandUuid(`furgonetka-order:${SHIPMENT_ID}`)}`;
const CANCEL_PATH = `/cancel-command/${deriveFurgonetkaCommandUuid('furgonetka-cancel:22112526')}`;

const config: FurgonetkaConnectionConfig = {
  environment: 'sandbox',
  senderAddress: {
    name: 'Anna Nadawca',
    street: 'Marszałkowska 10',
    postcode: '00-590',
    city: 'Warszawa',
    countryCode: 'PL',
    email: 'nadawca@example.com',
    phone: '500600700',
  },
  defaultServices: { kurier: '12283095', pickup: 'inpost' },
};

const noWait = { sleep: (): Promise<void> => Promise.resolve(), pollIntervalMs: 0 };
const services = fixture<unknown>('account-services.json');
const ordered = fixture<Record<string, unknown>>('package-ordered-dpd.json');
const commandExists = new FurgonetkaApiException(
  400,
  [{ path: '/uuid', message: 'Operacja już istnieje.', details: '', code: 'commandExists' }],
  'exists',
);

function command(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return {
    shipmentId: SHIPMENT_ID,
    orderId: 'ol_order_1',
    connectionId: 'c1',
    shippingMethod: 'kurier',
    recipient: {
      name: 'Jan Testowy',
      email: 'jan@example.com',
      phone: '501502503',
      address: { street: 'Długa 5', buildingNumber: '5', city: 'Kraków', postCode: '31-147', countryCode: 'PL' },
    },
    parcel: { dimensions: { length: 300, width: 200, height: 100 }, weightGrams: 2000 },
    ...overrides,
  };
}

async function rejectionCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ShippingProviderRejectionException) {
      return error.providerCode;
    }
    throw error;
  }
  throw new Error('expected a rejection');
}

describe('FurgonetkaShippingAdapter', () => {
  describe('static declarations', () => {
    it('should offer courier and pickup only, and always need dimensions', () => {
      const adapter = new FurgonetkaShippingAdapter(fakeHttp({}).http, config);
      expect(adapter.getSupportedMethods()).toEqual(['kurier', 'pickup']);
      expect(adapter.getParcelRequirements()).toEqual({ requiresDimensions: true });
    });
  });

  describe('generateLabel', () => {
    it('should create, order and read the package', async () => {
      const { http, calls, bodies } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': { package_id: '22112526' },
        [`PUT ${ORDER_PATH}`]: { uuid: 'x' },
        [`GET ${ORDER_PATH}`]: fixture('order-command-successful.json'),
        'GET /packages/22112526': ordered,
      });
      const result = await new FurgonetkaShippingAdapter(http, config, noWait).generateLabel(command());

      expect(result).toEqual({
        providerShipmentId: '22112526',
        trackingNumber: '0000905642858Q',
        labelPdfRef: 'furgonetka:label:22112526',
        carrier: 'dpd',
        serviceCode: 'dpd',
      });
      expect(bodies['POST /packages']).toMatchObject({ service_id: 12283095, user_reference_number: REF });
      expect((bodies['POST /packages'] as { receiver: { street: string } }).receiver.street).toBe('Długa 5');
      expect(bodies[`PUT ${ORDER_PATH}`]).toEqual({
        packages: [{ id: 22112526 }],
        label: { file_format: 'pdf', page_format: 'a6' },
      });
      expect(calls).not.toContain('DELETE /packages/22112526');
    });

    it('should prefer the routed service id over the connection default', async () => {
      const { http, bodies } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': new FurgonetkaApiException(400, [], 'stop'),
      });
      await expect(
        new FurgonetkaShippingAdapter(http, config, noWait).generateLabel(command({ providerServiceId: '12283097' })),
      ).rejects.toThrow();
      expect(bodies['POST /packages']).toMatchObject({ service_id: 12283097 });
    });

    it('should refuse without any service, with an unknown one, or with one that cannot ship the method', async () => {
      const { http } = fakeHttp({ 'GET /account/services': services });
      const noDefaults = new FurgonetkaShippingAdapter(http, { ...config, defaultServices: null }, noWait);
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);

      expect(await rejectionCode(noDefaults.generateLabel(command()))).toBe('preflight.missing-service');
      expect(await rejectionCode(adapter.generateLabel(command({ providerServiceId: '999' })))).toBe(
        'preflight.unknown-service',
      );
      expect(await rejectionCode(adapter.generateLabel(command({ providerServiceId: '12283109' })))).toBe(
        'preflight.unknown-service',
      );
      // ORLEN Paczka delivers to points only.
      expect(await rejectionCode(adapter.generateLabel(command({ providerServiceId: '12283101' })))).toBe(
        'preflight.service-method-mismatch',
      );
      expect(await rejectionCode(adapter.generateLabel(command({ shippingMethod: 'paczkomat' })))).toBe(
        'preflight.unsupported-method',
      );
    });

    it('should adopt the package an earlier attempt ordered and delete the spare it just created', async () => {
      const { http, calls } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': { package_id: '99999999' },
        [`PUT ${ORDER_PATH}`]: commandExists,
        [`GET ${ORDER_PATH}`]: fixture('order-command-successful.json'),
        'DELETE /packages/99999999': undefined,
        'GET /packages/22112526': ordered,
      });
      const result = await new FurgonetkaShippingAdapter(http, config, noWait).generateLabel(command());

      expect(result.providerShipmentId).toBe('22112526');
      expect(calls).toContain('DELETE /packages/99999999');
    });

    it('should order under a second uuid when the earlier attempt failed, never re-reading the failure', async () => {
      const second = `/order-commands/${deriveFurgonetkaCommandUuid(`furgonetka-order:${SHIPMENT_ID}:22112526`)}`;
      const { http } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': { package_id: '22112526' },
        [`PUT ${ORDER_PATH}`]: commandExists,
        [`GET ${ORDER_PATH}`]: { status: 'error', errors: [{ message: 'saldo' }], successfully_ordered_packages: [] },
        [`PUT ${second}`]: { uuid: 'y' },
        [`GET ${second}`]: fixture('order-command-successful.json'),
        'GET /packages/22112526': ordered,
      });
      const result = await new FurgonetkaShippingAdapter(http, config, noWait).generateLabel(command());
      expect(result.providerShipmentId).toBe('22112526');
    });

    it('should reject an empty balance readably and delete the unpaid cart package', async () => {
      const { http, calls } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': { package_id: '22112526' },
        [`PUT ${ORDER_PATH}`]: { uuid: 'x' },
        [`GET ${ORDER_PATH}`]: {
          status: 'error',
          errors: [{ message: 'Cena przesyłek jest większa niż posiadane saldo' }],
          successfully_ordered_packages: [],
        },
        'DELETE /packages/22112526': undefined,
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);

      expect(await rejectionCode(adapter.generateLabel(command()))).toBe('command.insufficient-balance');
      expect(calls).toContain('DELETE /packages/22112526');
    });

    it('should give up retryably when the order command stays in progress', async () => {
      let clock = 0;
      const { http } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': { package_id: '22112526' },
        [`PUT ${ORDER_PATH}`]: { uuid: 'x' },
        [`GET ${ORDER_PATH}`]: () => {
          clock += 1_000;
          return { status: 'queueing' };
        },
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, { ...noWait, now: (): number => clock, commandBudgetMs: 3_000 });

      const error = await adapter.generateLabel(command()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(ShippingProviderRejectionException);
    });

    it('should tag a refused point as target_point', async () => {
      const { http } = fakeHttp({
        'GET /account/services': services,
        'POST /packages': new FurgonetkaApiException(
          400,
          fixture<{ errors: FurgonetkaApiException['errors'] }>('validate-error-bad-point.json').errors,
          'bad point',
        ),
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);
      const pickup = command({ shippingMethod: 'pickup', paczkomatId: 'kra80m' });

      expect(await rejectionCode(adapter.generateLabel(pickup))).toBe('target_point');
    });
  });

  describe('fetchLabel and generateProtocol', () => {
    it('should report a label that is not ready yet', async () => {
      const { http } = fakeHttp({
        'GET /packages/1/label': { status: 204, contentType: '', bytes: new Uint8Array(0) },
      });
      await expect(
        new FurgonetkaShippingAdapter(http, config).fetchLabel({ providerShipmentId: '1' }),
      ).rejects.toBeInstanceOf(LabelNotReadyException);
    });

    it('should return the label PDF without the charset parameter', async () => {
      const bytes = new Uint8Array([37, 80, 68, 70]);
      const { http } = fakeHttp({
        'GET /packages/1/label': { status: 200, contentType: 'application/pdf; charset=utf-8', bytes },
      });
      expect(await new FurgonetkaShippingAdapter(http, config).fetchLabel({ providerShipmentId: '1' })).toEqual({
        contentType: 'application/pdf',
        body: bytes,
      });
    });

    it('should ask for one protocol covering every package', async () => {
      const { http, bodies } = fakeHttp({
        'POST /packages/protocol': { status: 200, contentType: 'application/pdf', bytes: new Uint8Array([1]) },
      });
      await new FurgonetkaShippingAdapter(http, config).generateProtocol({ providerShipmentIds: ['1', '2'] });
      expect(bodies['POST /packages/protocol']).toEqual({ packages: [{ id: '1' }, { id: '2' }] });
    });
  });

  describe('cancelShipment', () => {
    const waitingCopy = fixture<{ packages: Array<Record<string, unknown>> }>(
      'packages-list-after-cancel-shows-waiting-copy.json',
    );
    const copyRef = String(waitingCopy.packages[0].user_reference_number);
    const listWaiting = `GET /packages?list_type=waiting&query=${copyRef}&limit=20`;

    it('should delete a package still in the cart', async () => {
      const { http, calls } = fakeHttp({
        'GET /packages/22112526': { ...ordered, state: 'waiting' },
        'DELETE /packages/22112526': undefined,
      });
      await new FurgonetkaShippingAdapter(http, config, noWait).cancelShipment({ providerShipmentId: '22112526' });
      expect(calls).toEqual(['GET /packages/22112526', 'DELETE /packages/22112526']);
    });

    it('should treat an already cancelled package as cancelled', async () => {
      const { http, calls } = fakeHttp({ 'GET /packages/22112526': { ...ordered, state: 'cancelled' } });
      await new FurgonetkaShippingAdapter(http, config, noWait).cancelShipment({ providerShipmentId: '22112526' });
      expect(calls).toEqual(['GET /packages/22112526']);
    });

    it('should cancel an ordered package and delete only the waiting copy with the exact reference', async () => {
      const { http, calls, bodies } = fakeHttp({
        'GET /packages/22112526': { ...ordered, user_reference_number: copyRef },
        [`PUT ${CANCEL_PATH}`]: { uuid: 'c' },
        [`GET ${CANCEL_PATH}`]: fixture('cancel-command-successful.json'),
        [listWaiting]: {
          packages: [...waitingCopy.packages, { package_id: '1', state: 'waiting', user_reference_number: `${copyRef}x` }],
        },
        'DELETE /packages/22112529': undefined,
      });
      await new FurgonetkaShippingAdapter(http, config, noWait).cancelShipment({ providerShipmentId: '22112526' });

      expect(bodies[`PUT ${CANCEL_PATH}`]).toEqual({ packages: [{ id: 22112526 }] });
      expect(calls).toContain('DELETE /packages/22112529');
      expect(calls).not.toContain('DELETE /packages/1');
    });

    it('should accept a cancel command that says the package was already cancelled', async () => {
      let reads = 0;
      const { http } = fakeHttp({
        'GET /packages/22112526': () => (reads++ === 0 ? ordered : { ...ordered, state: 'cancelled' }),
        [`PUT ${CANCEL_PATH}`]: commandExists,
        [`GET ${CANCEL_PATH}`]: fixture('cancel-command-already-cancelled.json'),
        'GET /packages?list_type=waiting&query=9f1c2e3d4b5a69788796a5b4c3d2e1f0&limit=20': { packages: [] },
      });
      await expect(
        new FurgonetkaShippingAdapter(http, config, noWait).cancelShipment({ providerShipmentId: '22112526' }),
      ).resolves.toBeUndefined();
    });

    it('should report a refusal after delivery', async () => {
      const { http } = fakeHttp({
        'GET /packages/22112526': ordered,
        [`PUT ${CANCEL_PATH}`]: { uuid: 'c' },
        [`GET ${CANCEL_PATH}`]: fixture('cancel-command-refused-after-delivery.json'),
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);
      expect(await rejectionCode(adapter.cancelShipment({ providerShipmentId: '22112526' }))).toBe(
        'command.cancel-refused',
      );
    });
  });

  describe('findShipmentByReference', () => {
    const path = `GET /packages?list_type=all&query=${REF}&limit=20`;
    const pkg = (id: string, state: string, ref = REF): Record<string, unknown> => ({
      ...ordered,
      package_id: id,
      state,
      user_reference_number: ref,
    });

    it('should adopt the single ordered package carrying the exact reference', async () => {
      const { http } = fakeHttp({
        [path]: { packages: [pkg('1', 'ordered'), pkg('2', 'waiting'), pkg('3', 'cancelled'), pkg('4', 'ordered', `${REF}0`)] },
      });
      expect(
        await new FurgonetkaShippingAdapter(http, config).findShipmentByReference({ reference: SHIPMENT_ID }),
      ).toEqual({ providerShipmentId: '1', trackingNumber: '0000905642858Q' });
    });

    it('should adopt nothing when there is no match or more than one', async () => {
      const none = fakeHttp({ [path]: { packages: [pkg('2', 'waiting')] } });
      const many = fakeHttp({ [path]: { packages: [pkg('1', 'ordered'), pkg('5', 'ordered')] } });
      expect(
        await new FurgonetkaShippingAdapter(none.http, config).findShipmentByReference({ reference: SHIPMENT_ID }),
      ).toBeNull();
      expect(
        await new FurgonetkaShippingAdapter(many.http, config).findShipmentByReference({ reference: SHIPMENT_ID }),
      ).toBeNull();
    });
  });

  describe('getTracking and findPickupPoints', () => {
    it('should read status from tracking and carrier from the package', async () => {
      const { http } = fakeHttp({
        'GET /packages/22112526': ordered,
        'GET /packages/22112526/tracking': fixture('tracking-delivered.json'),
      });
      const snapshot = await new FurgonetkaShippingAdapter(http, config).getTracking({ providerShipmentId: '22112526' });
      expect(snapshot).toMatchObject({ status: 'delivered', carrier: 'dpd', trackingNumber: '0000905642858Q' });
    });

    it('should search points in the default pickup service network', async () => {
      const { http, bodies } = fakeHttp({
        'GET /account/services': services,
        'POST /points/map': fixture('points-map-inpost.json'),
      });
      const points = await new FurgonetkaShippingAdapter(http, config).findPickupPoints({ city: 'Kraków' });

      expect(points[0].providerId).toBe('KRA80M');
      expect(bodies['POST /points/map']).toMatchObject({ filters: { services: ['inpost'] } });
    });
  });

  // Courier pickup (#831). Shapes from the official OpenAPI; nothing here ran
  // against api.sandbox.furgonetka.pl.
  describe('courier pickup', () => {
    it('takes a day-only booking', () => {
      expect(new FurgonetkaShippingAdapter(fakeHttp({}).http, config).acceptsDayOnlyPickup()).toBe(true);
    });

    const PICKUP_ID = 'ol_courierpickup_1';
    const PICKUP_UUID = deriveFurgonetkaCommandUuid(`furgonetka-pickup:${PICKUP_ID}`);
    const PICKUP_PATH = `/pickup-commands/${PICKUP_UUID}`;
    const WINDOW = { date: '2026-12-16', from: '10:00', to: '13:00' };
    const proposals = {
      packages: [
        {
          package_id: '101',
          proposals: [
            { date: '2026-12-16', min_time: '10:00', max_time: '13:00', available: true, hash: 'h1' },
            { date: '2026-12-16', min_time: '13:00', max_time: '16:00', available: true, hash: 'h2' },
            { date: '2026-12-17', min_time: '09:00', max_time: '12:00', available: false, hash: 'h3' },
          ],
        },
        {
          package_id: '102',
          proposals: [
            { date: '2026-12-16', min_time: '10:00:00', max_time: '13:00:00', available: true, hash: 'h1' },
            { date: '2026-12-17', min_time: '09:00', max_time: '12:00', available: true, hash: 'h3' },
          ],
        },
      ],
    };
    const bookInput = {
      providerShipmentIds: ['101', '102'],
      parcels: { parcelCount: 2, totalWeightGrams: 3000 },
      readyDate: null,
      window: WINDOW,
      reference: PICKUP_ID,
    };
    const confirmed = { status: 'successful', errors: [], pickup_details: [{ pickup_id: 'NR123', package_ids: [101, 102] }] };

    it('should list only windows available for every package', async () => {
      const { http, bodies } = fakeHttp({ 'POST /packages/pickup-date-proposals': proposals });
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);

      const windows = await adapter.listPickupWindows({ ...bookInput, readyDate: '2026-12-16' });

      expect(windows).toEqual([WINDOW]);
      expect(bodies['POST /packages/pickup-date-proposals']).toEqual({
        packages: [{ id: '101' }, { id: '102' }],
        ready_date: '2026-12-16',
      });
    });

    it('should declare its booking idempotent: the command UUID comes from the reference', () => {
      const { http } = fakeHttp({});
      expect(isBookingIdempotent(new FurgonetkaShippingAdapter(http, config, noWait))).toBe(true);
    });

    it('should book the window with its hash and confirm it', async () => {
      const { http, bodies } = fakeHttp({
        'POST /packages/pickup-date-proposals': proposals,
        [`PUT ${PICKUP_PATH}`]: { uuid: PICKUP_UUID },
        [`GET ${PICKUP_PATH}`]: confirmed,
      });
      const snapshot = await new FurgonetkaShippingAdapter(http, config, noWait).bookPickup(bookInput);

      expect(bodies[`PUT ${PICKUP_PATH}`]).toEqual({
        packages: [{ id: '101' }, { id: '102' }],
        pickup_date: { date: '2026-12-16', min_time: '10:00', max_time: '13:00', hash: 'h1' },
      });
      expect(snapshot).toEqual({
        status: 'confirmed',
        ref: { commandId: PICKUP_UUID, pickupId: 'NR123' },
        carrierPickupReference: 'NR123',
        window: WINDOW,
        refusalReason: null,
      });
    });

    it('should stay requested while the command is still running when the inline poll ends', async () => {
      const { http } = fakeHttp({
        'POST /packages/pickup-date-proposals': proposals,
        [`PUT ${PICKUP_PATH}`]: { uuid: PICKUP_UUID },
        [`GET ${PICKUP_PATH}`]: { status: 'running', errors: [] },
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, { ...noWait, commandBudgetMs: 0 });

      const snapshot = await adapter.bookPickup(bookInput);

      expect(snapshot.status).toBe('requested');
      expect(snapshot.ref.commandId).toBe(PICKUP_UUID);
    });

    it('should report a carrier refusal with Furgonetka\'s own message', async () => {
      const { http } = fakeHttp({
        'POST /packages/pickup-date-proposals': proposals,
        [`PUT ${PICKUP_PATH}`]: { uuid: PICKUP_UUID },
        [`GET ${PICKUP_PATH}`]: {
          status: 'error',
          errors: [{ code: 'carrierValidationError', path: '/pickup_date', message: 'Kurier nie dojeżdża w tym terminie.' }],
        },
      });
      const snapshot = await new FurgonetkaShippingAdapter(http, config, noWait).bookPickup(bookInput);

      expect(snapshot.status).toBe('refused');
      expect(snapshot.refusalReason).toContain('Kurier nie dojeżdża w tym terminie.');
    });

    it('should follow the first command on a retry instead of booking again', async () => {
      const { http, calls } = fakeHttp({
        'POST /packages/pickup-date-proposals': proposals,
        [`PUT ${PICKUP_PATH}`]: commandExists,
        [`GET ${PICKUP_PATH}`]: confirmed,
      });
      const snapshot = await new FurgonetkaShippingAdapter(http, config, noWait).bookPickup(bookInput);

      expect(snapshot.status).toBe('confirmed');
      expect(calls.filter((c) => c.startsWith('PUT'))).toEqual([`PUT ${PICKUP_PATH}`]);
    });

    it('should follow an existing command when the booked window is no longer offered', async () => {
      const { http, calls } = fakeHttp({
        'POST /packages/pickup-date-proposals': { packages: [] },
        [`GET ${PICKUP_PATH}`]: confirmed,
      });
      const snapshot = await new FurgonetkaShippingAdapter(http, config, noWait).bookPickup(bookInput);

      expect(snapshot.status).toBe('confirmed');
      expect(calls.some((c) => c.startsWith('PUT'))).toBe(false);
    });

    it('should refuse a window that is not offered when no command exists', async () => {
      const { http, calls } = fakeHttp({
        'POST /packages/pickup-date-proposals': proposals,
        [`GET ${PICKUP_PATH}`]: new FurgonetkaApiException(404, [], 'not found'),
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);

      expect(await rejectionCode(adapter.bookPickup({ ...bookInput, window: { date: '2026-12-18', from: '08:00', to: '10:00' } }))).toBe(
        'pickup.refused',
      );
      expect(calls.some((c) => c.startsWith('PUT'))).toBe(false);
    });

    it('should book the day alone without a window, and refuse with neither', async () => {
      const { http, bodies } = fakeHttp({
        [`PUT ${PICKUP_PATH}`]: { uuid: PICKUP_UUID },
        [`GET ${PICKUP_PATH}`]: confirmed,
      });
      const adapter = new FurgonetkaShippingAdapter(http, config, noWait);

      await adapter.bookPickup({ ...bookInput, window: null, readyDate: '2026-12-16' });
      expect(bodies[`PUT ${PICKUP_PATH}`]).toEqual({
        packages: [{ id: '101' }, { id: '102' }],
        pickup_date: { date: '2026-12-16' },
      });
      expect(await rejectionCode(adapter.bookPickup({ ...bookInput, window: null }))).toBe(
        'preflight.pickup-window-required',
      );
    });

    it('should read the command again for the status', async () => {
      const { http } = fakeHttp({ [`GET ${PICKUP_PATH}`]: confirmed });
      const snapshot = await new FurgonetkaShippingAdapter(http, config).getPickupStatus({
        ref: { commandId: PICKUP_UUID, pickupId: null },
      });

      expect(snapshot.status).toBe('confirmed');
      expect(snapshot.carrierPickupReference).toBe('NR123');
    });

    it('should say a pickup Furgonetka already ordered cannot be called off through the API', () => {
      expect(new FurgonetkaShippingAdapter(fakeHttp({}).http, config).cancelsConfirmedPickup()).toBe(false);
    });

    it('should cancel by deleting the command, and turn a late cancel into a refusal', async () => {
      const ok = fakeHttp({ [`DELETE ${PICKUP_PATH}`]: undefined });
      await new FurgonetkaShippingAdapter(ok.http, config).cancelPickup({ ref: { commandId: PICKUP_UUID, pickupId: 'NR123' } });
      expect(ok.calls).toEqual([`DELETE ${PICKUP_PATH}`]);

      const late = fakeHttp({
        [`DELETE ${PICKUP_PATH}`]: new FurgonetkaApiException(
          400,
          [{ path: '/uuid', message: 'Nie można anulować podjazdu.', details: '', code: '' }],
          'refused',
        ),
      });
      const adapter = new FurgonetkaShippingAdapter(late.http, config);
      expect(await rejectionCode(adapter.cancelPickup({ ref: { commandId: PICKUP_UUID, pickupId: null } }))).toBe(
        'api.http-400',
      );
    });
  });

  it('should say the courier comes to the sender address, and nothing when it is not set (#831)', () => {
    expect(new FurgonetkaShippingAdapter(fakeHttp({}).http, config).pickupAddress()).toEqual({
      name: 'Anna Nadawca',
      street: 'Marszałkowska 10',
      postalCode: '00-590',
      city: 'Warszawa',
      countryCode: 'PL',
    });
    expect(new FurgonetkaShippingAdapter(fakeHttp({}).http, { ...config, senderAddress: null }).pickupAddress()).toBeNull();
  });
});

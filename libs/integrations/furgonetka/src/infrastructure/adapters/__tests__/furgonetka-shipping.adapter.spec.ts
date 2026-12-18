/**
 * Furgonetka shipping adapter - unit tests over a scripted HTTP client.
 *
 * Routes are keyed `METHOD path`; a value is the reply, an Error is thrown,
 * and a function computes the reply (to script a sequence).
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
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
});

/**
 * Furgonetka shipping mapper - unit tests against recorded sandbox replies.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ShippingProviderRejectionException, type GenerateLabelCommand } from '@openlinker/core/shipping';

import { FurgonetkaApiException } from '../../../domain/exceptions/furgonetka-api.exception';
import type { FurgonetkaConnectionConfig } from '../../../domain/types/furgonetka-config.types';
import type {
  FurgonetkaAccountServicesResponse,
  FurgonetkaCreatePackageRequest,
  FurgonetkaPackage,
  FurgonetkaPointsMapResponse,
  FurgonetkaTrackingResponse,
} from '../../../domain/types/furgonetka-shipping.types';
import {
  buildCreatePackageRequest,
  buildPointsMapRequest,
  canonicalFurgonetkaCarrier,
  deriveFurgonetkaCommandUuid,
  isShippingService,
  mapFurgonetkaTrackingState,
  toCommandRejection,
  toFurgonetkaRejection,
  toGenerateLabelResult,
  toPickupPoint,
  toReceiverStreet,
  toShipmentReference,
  toShippingServiceOption,
  toTrackingSnapshot,
  toReceiverIdentity,
} from '../furgonetka-shipping.mapper';

function fixture<T>(name: string): T {
  const raw = readFileSync(resolve(__dirname, '..', '..', 'adapters', '__fixtures__', name), 'utf8');
  return (JSON.parse(raw) as { body: T }).body;
}

const SHIPMENT_ID = 'ol_shipment_9f1c2e3d4b5a69788796a5b4c3d2e1f0';

const config: FurgonetkaConnectionConfig = {
  environment: 'sandbox',
  codIban: 'PL61109010140000071219812874',
  senderAddress: {
    name: 'Anna Nadawca',
    company: 'Sklep Testowy Sp. z o.o.',
    street: 'Marszałkowska 10',
    postcode: '00-590',
    city: 'Warszawa',
    countryCode: 'PL',
    email: 'nadawca@example.com',
    phone: '500600700',
  },
};

function courierCommand(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return {
    shipmentId: SHIPMENT_ID,
    orderId: 'ol_order_1',
    connectionId: 'c1',
    shippingMethod: 'kurier',
    recipient: {
      name: 'Jan Testowy',
      email: 'jan.testowy@example.com',
      phone: '501502503',
      address: { street: 'Długa', buildingNumber: '5', city: 'Kraków', postCode: '31-147', countryCode: 'PL' },
    },
    parcel: { dimensions: { length: 300, width: 200, height: 100 }, weightGrams: 2000 },
    insuredValue: { amount: '100', currency: 'PLN' },
    ...overrides,
  };
}

function expectRejection(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ShippingProviderRejectionException);
    expect((error as ShippingProviderRejectionException).providerCode).toBe(code);
    return;
  }
  throw new Error(`expected a ${code} rejection`);
}

describe('toShipmentReference', () => {
  it('should send the 32-hex tail of an OL shipment id', () => {
    expect(toShipmentReference(SHIPMENT_ID)).toBe('9f1c2e3d4b5a69788796a5b4c3d2e1f0');
  });

  it('should leave an already-short reference alone and cap anything else at 36 characters', () => {
    expect(toShipmentReference('9f1c2e3d')).toBe('9f1c2e3d');
    expect(toShipmentReference('x'.repeat(50))).toHaveLength(36);
  });
});

describe('deriveFurgonetkaCommandUuid', () => {
  it('should be stable per seed, distinct across seeds and UUID-shaped', () => {
    const a = deriveFurgonetkaCommandUuid('furgonetka-order:s1');
    expect(deriveFurgonetkaCommandUuid('furgonetka-order:s1')).toBe(a);
    expect(deriveFurgonetkaCommandUuid('furgonetka-order:s2')).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('toReceiverIdentity', () => {
  it.each(['Jan Kowalski', 'Łukasz Żółwiński', 'Anna Kowalska-Nowak', "Seán O'Brien", 'Jan K.'])(
    'should send %s as the person, the way Furgonetka accepted it on the sandbox',
    (name) => {
      expect(toReceiverIdentity(name)).toEqual({ name });
    },
  );

  it.each(['Sklep 24 Sp. z o.o.', 'Jan "Mały" Nowak', 'Jo Ko'])(
    'should send %s as the company, which Furgonetka refuses as a person (notAlpha, notSizeMin)',
    (name) => {
      expect(toReceiverIdentity(name)).toEqual({ company: name });
    },
  );
});

describe('buildCreatePackageRequest', () => {
  it('should produce the recorded DPD courier request', () => {
    const recorded = fixture<FurgonetkaCreatePackageRequest>('request-package-dpd-courier.json');
    const body = buildCreatePackageRequest(courierCommand(), config, 12283095);

    expect(body).toEqual({
      ...recorded,
      parcels: [{ ...recorded.parcels[0], description: 'Paczka' }],
    });
  });

  it('should convert millimetres to centimetres and grams to kilograms', () => {
    const body = buildCreatePackageRequest(
      courierCommand({ parcel: { dimensions: { length: 255, width: 105, height: 80 }, weightGrams: 450 } }),
      config,
      1,
    );
    expect(body.parcels[0]).toMatchObject({ depth: 25.5, width: 10.5, height: 8, weight: 0.45 });
  });

  it('should omit the weight and the declared value when the caller gives none', () => {
    const body = buildCreatePackageRequest(
      courierCommand({ parcel: { dimensions: { length: 300, width: 200, height: 100 } }, insuredValue: undefined }),
      config,
      1,
    );
    expect(body.parcels[0]).not.toHaveProperty('weight');
    expect(body.parcels[0]).not.toHaveProperty('value');
  });

  it('should send the point code exactly as given for a pickup shipment, with no address', () => {
    const body = buildCreatePackageRequest(
      courierCommand({
        shippingMethod: 'pickup',
        paczkomatId: 'KRA80M',
        recipient: { name: 'Jan Testowy', email: 'j@example.com', phone: '501502503' },
      }),
      config,
      12283100,
    );
    expect(body.receiver).toEqual({ name: 'Jan Testowy', email: 'j@example.com', phone: '501502503', point: 'KRA80M' });
  });

  it('should map COD with the connection IBAN and the sender company', () => {
    const body = buildCreatePackageRequest(courierCommand({ cod: { amount: '39.99', currency: 'PLN' } }), config, 1);
    expect(body).not.toHaveProperty('cod');
    expect(body.additional_services?.cod).toEqual({
      amount: 39.99,
      express: false,
      iban: 'PL61109010140000071219812874',
      name: 'Sklep Testowy Sp. z o.o.',
    });
  });

  it('should declare a COD parcel at no less than its COD amount', () => {
    const cod = { amount: '55.29', currency: 'PLN' };
    const valueOf = (overrides: Partial<GenerateLabelCommand>): number | undefined =>
      buildCreatePackageRequest(courierCommand(overrides), config, 1).parcels[0]?.value;
    expect(valueOf({ cod, insuredValue: undefined })).toBe(55.29);
    expect(valueOf({ cod, insuredValue: { amount: '20', currency: 'PLN' } })).toBe(55.29);
    expect(valueOf({ cod, insuredValue: { amount: '300', currency: 'PLN' } })).toBe(300);
    expect(valueOf({ insuredValue: undefined })).toBeUndefined();
  });

  it('should insure for the order value by default, in PLN only', () => {
    const valueOf = (overrides: Partial<GenerateLabelCommand>): number | undefined =>
      buildCreatePackageRequest(courierCommand(overrides), config, 1).parcels[0]?.value;
    expect(valueOf({ insuredValue: undefined, orderValue: { amount: '54.89', currency: 'PLN' } })).toBe(54.89);
    expect(valueOf({ insuredValue: undefined, orderValue: { amount: '20.00', currency: 'EUR' } })).toBeUndefined();
    expect(valueOf({ orderValue: { amount: '54.89', currency: 'PLN' } })).toBe(100);
  });

  it('should refuse COD without an IBAN, in another currency, or a missing sender', () => {
    expectRejection(
      () => buildCreatePackageRequest(courierCommand({ cod: { amount: '10', currency: 'PLN' } }), { ...config, codIban: null }, 1),
      'preflight.missing-cod-iban',
    );
    expectRejection(
      () => buildCreatePackageRequest(courierCommand({ cod: { amount: '10', currency: 'EUR' } }), config, 1),
      'preflight.unsupported-cod',
    );
    expectRejection(
      () => buildCreatePackageRequest(courierCommand(), { ...config, senderAddress: null }, 1),
      'preflight.missing-sender-address',
    );
  });

  it('should refuse a parcel without dimensions, a pickup without a point and a courier without an address', () => {
    expectRejection(
      () => buildCreatePackageRequest(courierCommand({ parcel: { weightGrams: 100 } }), config, 1),
      'preflight.missing-parcel-dimensions',
    );
    expectRejection(
      () => buildCreatePackageRequest(courierCommand({ shippingMethod: 'pickup' }), config, 1),
      'preflight.missing-paczkomat-id',
    );
    expectRejection(
      () =>
        buildCreatePackageRequest(
          courierCommand({ recipient: { name: 'J', email: 'j@example.com', phone: '1' } }),
          config,
          1,
        ),
      'preflight.missing-recipient-address',
    );
  });
});

describe('toReceiverStreet', () => {
  const address = { city: 'Kraków', postCode: '31-147', countryCode: 'PL' };

  it('should append the building number when the street lacks it', () => {
    expect(toReceiverStreet({ ...address, street: 'Długa', buildingNumber: '5' })).toBe('Długa 5');
  });

  it('should not duplicate a building number already in the street', () => {
    expect(toReceiverStreet({ ...address, street: 'Długa 5', buildingNumber: '5' })).toBe('Długa 5');
    expect(toReceiverStreet({ ...address, street: 'Długa 5/3', buildingNumber: '5' })).toBe('Długa 5/3');
    expect(toReceiverStreet({ ...address, street: 'Długa 5/3', buildingNumber: '5/3' })).toBe('Długa 5/3');
  });

  it('should keep the street as given when the building number is empty', () => {
    expect(toReceiverStreet({ ...address, street: 'Długa 15', buildingNumber: '' })).toBe('Długa 15');
    expect(toReceiverStreet({ ...address, street: 'Długa 15', buildingNumber: '5' })).toBe('Długa 15 5');
  });
});

describe('services', () => {
  it('should list carrier services only, with the canonical carrier and the methods each can ship', () => {
    const services = fixture<FurgonetkaAccountServicesResponse>('account-services.json').services ?? [];
    const options = services.filter(isShippingService).map(toShippingServiceOption);

    expect(options.map((o) => o.carrier)).not.toContain('postivo');
    expect(options.map((o) => o.carrier)).not.toContain('furgonetka_gielda');
    expect(options.find((o) => o.carrier === 'dpd')).toEqual({
      id: '12283095',
      name: 'DPD',
      carrier: 'dpd',
      methods: ['kurier', 'pickup'],
    });
    expect(options.find((o) => o.carrier === 'orlen')?.methods).toEqual(['pickup']);
    expect(options.find((o) => o.carrier === 'meest')?.methods).toEqual(['kurier']);
  });

  it('should canonicalise Furgonetka carrier codes and pass unknown codes through', () => {
    expect(canonicalFurgonetkaCarrier('poczta')).toBe('poczta-polska');
    expect(canonicalFurgonetkaCarrier('ambroexpress')).toBe('ambro-express');
    expect(canonicalFurgonetkaCarrier('deligoo')).toBe('deligoo');
  });
});

describe('rejections', () => {
  it('should tag a refused receiver point as target_point', () => {
    const errors = fixture<{ errors: FurgonetkaApiException['errors'] }>('validate-error-bad-point.json').errors;
    const rejection = toFurgonetkaRejection(new FurgonetkaApiException(400, errors, 'bad'));
    expect(rejection).toBeInstanceOf(ShippingProviderRejectionException);
    expect((rejection as ShippingProviderRejectionException).providerCode).toBe('target_point');
  });

  it('should wrap other 4xx answers as api.http-NNN and leave everything else alone', () => {
    const error = new FurgonetkaApiException(409, [{ path: '', message: 'terms', details: '', code: 'x' }], 'm');
    expect((toFurgonetkaRejection(error) as ShippingProviderRejectionException).providerCode).toBe('api.http-409');
    const server = new FurgonetkaApiException(503, [], 'm');
    expect(toFurgonetkaRejection(server)).toBe(server);
  });

  it('should give an empty balance its own code', () => {
    const rejection = toCommandRejection(
      { status: 'error', errors: [{ message: 'Cena przesyłek jest większa niż posiadane saldo' }] },
      'order the label',
    );
    expect(rejection.providerCode).toBe('command.insufficient-balance');
  });
});

describe('tracking', () => {
  it.each([
    ['ordered', 'generated'],
    ['collect-problem', 'generated'],
    ['collected', 'dispatched'],
    ['transit', 'in-transit'],
    ['delivery', 'in-transit'],
    ['delivery-problem', 'in-transit'],
    ['delivered', 'delivered'],
    ['returned', 'failed'],
    ['canceled', 'cancelled'],
  ])('should map %s to %s', (state, status) => {
    expect(mapFurgonetkaTrackingState(state)).toBe(status);
  });

  it('should return null for an unknown state', () => {
    expect(mapFurgonetkaTrackingState('lost-in-space')).toBeNull();
  });

  it('should build a delivered snapshot from the newest event, with the real carrier and waybill', () => {
    const pkg = fixture<FurgonetkaPackage>('package-ordered-dpd.json');
    const events = fixture<FurgonetkaTrackingResponse>('tracking-delivered.json').tracking ?? [];

    expect(toTrackingSnapshot(pkg, events)).toEqual({
      status: 'delivered',
      providerStatus: 'delivered',
      carrier: 'dpd',
      trackingNumber: '0000905642858Q',
      dispatchedAt: new Date('2026-12-07T04:02:57+01:00'),
      deliveredAt: new Date('2026-12-07T04:32:57+01:00'),
    });
  });

  it('should read an ordered package with no events yet as generated', () => {
    const pkg = fixture<FurgonetkaPackage>('package-ordered-dpd.json');
    const events = fixture<FurgonetkaTrackingResponse>('tracking-empty.json').tracking ?? [];
    expect(toTrackingSnapshot(pkg, events).status).toBe('generated');
  });

  it.each([
    ['delivery-problem', 'in-transit'],
    ['returned', 'failed'],
  ])('should report %s as an exception on top of the %s status (#4517)', (state, status) => {
    const pkg = fixture<FurgonetkaPackage>('package-ordered-dpd.json');
    const snapshot = toTrackingSnapshot(pkg, [{ state }]);
    expect(snapshot.status).toBe(status);
    expect(snapshot.exception).toBe(state);
  });

  it('should report no exception for an ordinary transit event', () => {
    const pkg = fixture<FurgonetkaPackage>('package-ordered-dpd.json');
    expect(toTrackingSnapshot(pkg, [{ state: 'transit' }]).exception).toBeUndefined();
  });

  it('should read a cancelled package as cancelled even without a canceled event', () => {
    const pkg = { ...fixture<FurgonetkaPackage>('package-ordered-dpd.json'), state: 'cancelled' };
    expect(toTrackingSnapshot(pkg, [{ state: 'ordered' }]).status).toBe('cancelled');
  });
});

describe('labels and points', () => {
  it('should return the package id, waybill, carrier and service of an ordered package', () => {
    expect(toGenerateLabelResult(fixture<FurgonetkaPackage>('package-ordered-dpd.json'))).toEqual({
      providerShipmentId: '22112526',
      trackingNumber: '0000905642858Q',
      labelPdfRef: 'furgonetka:label:22112526',
      carrier: 'dpd',
      serviceCode: 'dpd',
    });
  });

  it('should map a Furgonetka point to a pickup point', () => {
    const [point] = fixture<FurgonetkaPointsMapResponse>('points-map-inpost.json').points ?? [];
    const mapped = toPickupPoint(point);
    expect(mapped).toMatchObject({
      providerId: 'KRA80M',
      address: { line1: 'Worcella 6', city: 'Kraków', postalCode: '31-154', country: 'PL' },
      status: 'active',
      pointType: 'apm',
      lat: 50.06646,
      lon: 19.94355,
    });
    expect(mapped.openingHours?.mo).toEqual({ intervals: [{ open: '00:00', close: '23:59' }] });
  });

  it('should search points by phrase within the service network, and not at all without a phrase', () => {
    expect(buildPointsMapRequest({ city: 'Kraków', searchText: 'Długa 5' }, 'inpost')).toEqual({
      location: { search_phrase: 'Długa 5, Kraków', points_max_distance: 5 },
      filters: { services: ['inpost'], country_codes: ['PL'], limit: 20 },
    });
    expect(buildPointsMapRequest({}, 'inpost')).toBeNull();
  });
});

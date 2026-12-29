/**
 * DHL Shipment Mapper - unit tests
 *
 * Pre-flight validation (the checks the sandbox does not make), the
 * `createShipments` body for AH / SP with and without COD + insurance, label
 * decoding and pickup-point mapping from recorded sandbox responses.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/mappers/__tests__
 */
import { XMLParser } from 'fast-xml-parser';
import type { GenerateLabelCommand, PickupPoint } from '@openlinker/core/shipping';
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import { loadFixture } from '../../../__tests__/fixtures/load-fixture';
import type { DhlConnectionConfig } from '../../../domain/types/dhl-config.types';
import type { DhlItemList, DhlLabel, DhlServicePoint } from '../../../domain/types/dhl-soap.types';
import {
  buildCreateShipmentsBody,
  buildPointSearchBody,
  decodeLabel,
  extractShipmentId,
  interleavePointTypes,
  toDhlPostcode,
  toGenerateLabelResult,
  toPickupPoint,
  validateGenerateLabelCommand,
} from '../dhl-shipment.mapper';

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  isArray: (name: string): boolean => name === 'item',
});

function resultOf<T>(fixture: string, method: string): T {
  const parsed = parser.parse(loadFixture(fixture)) as Record<string, Record<string, Record<string, Record<string, T>>>>;
  return parsed.Envelope.Body[`${method}Response`][`${method}Result`];
}

const CONFIG: DhlConnectionConfig = {
  environment: 'sandbox',
  accountNumber: '6000000',
  senderAddress: {
    company: 'OpenLinker Test',
    name: 'Jan Nadawca',
    street: 'Osmańska',
    houseNumber: '2',
    city: 'Warszawa',
    postalCode: '02-495',
    phone: '500600700',
    email: 'sender@example.com',
  },
};

function courierCmd(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return {
    shipmentId: 'ol_shipment_0123456789abcdef0123456789abcdef',
    orderId: 'ol_order_1',
    connectionId: 'conn-dhl',
    shippingMethod: 'kurier',
    recipient: {
      name: 'Anna Odbiorca',
      email: 'anna@example.com',
      phone: '+48 600 700 800',
      address: { street: 'Rynek Główny', buildingNumber: '1', city: 'Kraków', postCode: '30-001', countryCode: 'PL' },
    },
    parcel: { weightGrams: 1520, dimensions: { length: 300, width: 200, height: 150 } },
    ...overrides,
  };
}

function pickupCmd(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return courierCmd({
    shippingMethod: 'pickup',
    paczkomatId: '4501493',
    recipient: { name: 'Anna Odbiorca', email: 'anna@example.com', phone: '600700800' },
    ...overrides,
  });
}

function expectPreflight(cmd: GenerateLabelCommand, code: string): void {
  let caught: unknown;
  try {
    validateGenerateLabelCommand(cmd);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ShippingProviderRejectionException);
  expect((caught as ShippingProviderRejectionException).providerCode).toBe(code);
}

describe('validateGenerateLabelCommand', () => {
  it('should accept a valid courier and a valid service-point command', () => {
    expect(() => validateGenerateLabelCommand(courierCmd())).not.toThrow();
    expect(() => validateGenerateLabelCommand(pickupCmd())).not.toThrow();
  });

  it('should reject an unsupported method before any DHL call', () => {
    expectPreflight(courierCmd({ shippingMethod: 'paczkomat' }), 'preflight.unsupported-method');
  });

  it('should reject an invalid recipient postcode', () => {
    const cmd = courierCmd();
    cmd.recipient = {
      ...cmd.recipient,
      address: { street: 'Rynek', buildingNumber: '1', city: 'Kraków', postCode: '3000', countryCode: 'PL' },
    };
    expectPreflight(cmd, 'preflight.invalid-recipient-postcode');
  });

  it('should reject a missing recipient phone', () => {
    const cmd = courierCmd();
    cmd.recipient = { ...cmd.recipient, phone: '' };
    expectPreflight(cmd, 'preflight.missing-recipient-phone');
  });

  it('should reject a parcel over 31.5 kg', () => {
    expectPreflight(
      courierCmd({ parcel: { weightGrams: 40_000, dimensions: { length: 300, width: 200, height: 150 } } }),
      'preflight.weight-over-limit',
    );
  });

  it('should reject a parcel without weight or dimensions', () => {
    expectPreflight(courierCmd({ parcel: { dimensions: { length: 1, width: 1, height: 1 } } }), 'preflight.missing-dimensions-or-weight');
    expectPreflight(courierCmd({ parcel: { weightGrams: 1000 } }), 'preflight.missing-parcel-dimensions');
  });

  it('should reject a courier command without an address and a pickup without a point', () => {
    const cmd = courierCmd();
    cmd.recipient = { ...cmd.recipient, address: undefined };
    expectPreflight(cmd, 'preflight.missing-recipient-address');
    expectPreflight(pickupCmd({ paczkomatId: undefined }), 'preflight.missing-paczkomat-id');
  });

  it('should reject a non-PLN cash-on-delivery amount', () => {
    expectPreflight(courierCmd({ cod: { amount: '10.00', currency: 'EUR' } }), 'preflight.unsupported-currency');
  });
});

describe('buildCreateShipmentsBody', () => {
  it('should build a courier (AH) shipment billed to the SAP account', () => {
    const xml = buildCreateShipmentsBody(courierCmd(), CONFIG, '2026-12-08');

    expect(xml).toContain('<product>AH</product>');
    expect(xml).toContain(
      '<payment><paymentMethod>BANK_TRANSFER</paymentMethod><payerType>SHIPPER</payerType><accountNumber>6000000</accountNumber></payment>',
    );
    expect(xml).toContain('<shipmentDate>2026-12-08</shipmentDate>');
    expect(xml).toContain('<reference>ol_shipment_0123456789abcdef0123456789abcdef</reference>');
    // DHL rejects a dashed postcode (fault 117).
    expect(xml).toContain('<postalCode>02495</postalCode>');
    expect(xml).toContain('<postalCode>30001</postalCode>');
    expect(xml).toContain('<houseNumber>1</houseNumber>');
    expect(xml).toContain('<width>20</width><height>15</height><length>30</length><weight>1.6</weight>');
    expect(xml).not.toContain('servicePointAccountNumber');
    expect(xml).not.toContain('collectOnDelivery');
    expect(xml).not.toContain('<insurance>');
  });

  it('should build a service-point (SP) shipment without a street address', () => {
    const xml = buildCreateShipmentsBody(pickupCmd(), CONFIG, '2026-12-08');

    expect(xml).toContain('<product>SP</product>');
    expect(xml).toContain('<servicePointAccountNumber>4501493</servicePointAccountNumber>');
    expect(xml).toContain('<receiver><country>PL</country><name>Anna Odbiorca</name>');
    expect(xml).not.toContain('<street>Rynek');
  });

  it('should add insurance equal to the COD amount when only COD is given', () => {
    const xml = buildCreateShipmentsBody(courierCmd({ cod: { amount: '123.45', currency: 'PLN' } }), CONFIG, '2026-12-08');

    expect(xml).toContain(
      '<collectOnDelivery>true</collectOnDelivery><collectOnDeliveryValue>123.45</collectOnDeliveryValue><collectOnDeliveryForm>BANK_TRANSFER</collectOnDeliveryForm>',
    );
    expect(xml).toContain('<insurance>true</insurance><insuranceValue>123.45</insuranceValue>');
  });

  it('should never insure below the COD amount', () => {
    const xml = buildCreateShipmentsBody(
      pickupCmd({ cod: { amount: '50.00', currency: 'PLN' }, insuredValue: { amount: '20.00', currency: 'PLN' } }),
      CONFIG,
      '2026-12-08',
    );
    expect(xml).toContain('<insuranceValue>50.00</insuranceValue>');
  });

  it('should insure the declared value without COD', () => {
    const xml = buildCreateShipmentsBody(courierCmd({ insuredValue: { amount: '500', currency: 'PLN' } }), CONFIG, '2026-12-08');
    expect(xml).toContain('<insurance>true</insurance><insuranceValue>500.00</insuranceValue>');
    expect(xml).not.toContain('collectOnDelivery');
  });

  it('should escape user-supplied text', () => {
    const cmd = courierCmd();
    cmd.recipient = { ...cmd.recipient, name: 'A & B <Co>' };
    expect(buildCreateShipmentsBody(cmd, CONFIG, '2026-12-08')).toContain('<name>A &amp; B &lt;Co&gt;</name>');
  });
});

describe('response mapping', () => {
  it('should extract the shipment id from a recorded createShipments response', () => {
    const result = resultOf<DhlItemList<{ shipmentId?: string }>>('resp-create-ah.xml', 'createShipments');
    expect(extractShipmentId(result)).toBe('90041425303');
  });

  it('should reject a create response without a shipment id', () => {
    expect(() => extractShipmentId({ item: [{}] })).toThrow(ShippingProviderRejectionException);
  });

  it('should use the shipment id as waybill and label key', () => {
    expect(toGenerateLabelResult('90041425314', 'pickup')).toEqual({
      providerShipmentId: '90041425314',
      trackingNumber: '90041425314',
      labelPdfRef: '90041425314',
      serviceCode: 'SP',
    });
  });

  it('should decode a BLP label as PDF', () => {
    const label = decodeLabel(resultOf<DhlItemList<DhlLabel>>('resp-labels-BLP.xml', 'getLabels'), '90041425303');
    expect(label.contentType).toBe('application/pdf');
    expect(Buffer.from(label.body).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('should report a ZBLP label as ZPL', () => {
    const label = decodeLabel(resultOf<DhlItemList<DhlLabel>>('resp-labels-ZBLP.xml', 'getLabels'), '90041425303');
    expect(label.contentType).toBe('application/zpl');
    expect(Buffer.from(label.body).subarray(0, 3).toString()).toBe('^XA');
  });

  it('should map a recorded service point with id, address, coordinates and hours', () => {
    const result = resultOf<{ points: DhlItemList<DhlServicePoint> }>('resp-points.xml', 'getNearestServicepoints');
    const point = toPickupPoint(result.points.item![0]);

    expect(point).toMatchObject({
      providerId: '4501493',
      name: 'DHL POP Relay na poziomie -1',
      address: { line1: 'Pawia 5', city: 'Kraków', postalCode: '31-154', country: 'PL' },
      status: 'active',
      lat: 50.068738,
      lon: 19.946322,
      pointType: 'pop',
      type: ['PARCELSHOP'],
    });
    expect(point?.openingHours?.mo).toEqual({ intervals: [{ open: '06:00', close: '23:00' }] });
  });

  it('should treat a missing schedule as closed and skip a point without sap', () => {
    const point = toPickupPoint({ sap: '1', type: 'PARCELSTATION', monOpen: '', monClose: '' });
    expect(point?.openingHours?.mo).toEqual({ intervals: null });
    expect(point?.pointType).toBe('apm');
    expect(toPickupPoint({ name: 'no id' })).toBeNull();
  });
});

describe('buildPointSearchBody', () => {
  it('should always send the mandatory country and a digits-only postcode', () => {
    expect(buildPointSearchBody({ postalCode: '30-001', city: 'Kraków' })).toBe(
      '<structure><country>PL</country><postcode>30001</postcode><city>Kraków</city><radius>5</radius></structure>',
    );
  });

  it('should send an empty city when only a postcode is known (DHL faults 101 on an absent element)', () => {
    expect(buildPointSearchBody({ postalCode: '30-001' })).toBe(
      '<structure><country>PL</country><postcode>30001</postcode><city></city><radius>5</radius></structure>',
    );
  });

  it('should return null for a city-only query (DHL refuses a search without a postcode)', () => {
    expect(buildPointSearchBody({ city: 'Kraków' })).toBeNull();
  });

  it('should return null when no postcode is known', () => {
    expect(buildPointSearchBody({})).toBeNull();
  });

  it('should strip non-digits from a postcode', () => {
    expect(toDhlPostcode('02-495')).toBe('02495');
  });
});

describe('interleavePointTypes', () => {
  const point = (providerId: string, pointType?: 'apm' | 'pop'): PickupPoint => ({
    providerId,
    name: providerId,
    address: { line1: '', city: 'Kraków', postalCode: '31-870', country: 'PL' },
    status: 'active',
    ...(pointType ? { pointType } : {}),
  });

  it('should bring lockers DHL lists last into the head of the list when slicing to a limit', () => {
    const dhlOrder = [point('p1', 'pop'), point('p2', 'pop'), point('p3', 'pop'), point('b1', 'apm'), point('b2', 'apm')];

    const result = interleavePointTypes(dhlOrder).slice(0, 2).map((p) => p.providerId);

    expect(result).toEqual(['p1', 'b1']);
  });

  it('should keep DHL order within each kind and drop nothing when point types are missing', () => {
    const result = interleavePointTypes([point('a'), point('b1', 'apm'), point('b'), point('b2', 'apm')]);

    expect(result.map((p) => p.providerId)).toEqual(['a', 'b1', 'b', 'b2']);
  });
});

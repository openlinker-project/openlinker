/**
 * Allegro Shipment Mapper — unit tests (#833)
 *
 * @module libs/integrations/allegro/src/infrastructure/mappers/__tests__
 */
import type { GenerateLabelCommand } from '@openlinker/core/shipping';

import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import type { AllegroSenderContact } from '../../../domain/types/allegro-config.types';
import type { AllegroShipmentResource } from '../../../domain/types/allegro-shipment.types';
import {
  buildCreateShipmentInput,
  deriveCommandId,
  describeShipmentState,
  extractCarrierId,
  extractCarrierWaybill,
  formatCommandErrors,
  mapShipmentStateToStatus,
  normalizeAllegroCarrierId,
  listMissingAllegroSenderFields,
  readAllegroSender,
  toGenerateLabelResult,
  toAllegroPhone,
} from '../allegro-shipment.mapper';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const SENDER: AllegroSenderContact = {
  name: 'Sklep',
  email: 'sklep@sklep.pl',
  phone: '+48123123123',
  address: {
    street: 'ul. Testowa',
    buildingNumber: '3',
    city: 'Warszawa',
    postCode: '02-222',
    countryCode: 'PL',
  },
};

function makeCommand(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return {
    shipmentId: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    connectionId: 'conn-allegro',
    shippingMethod: 'kurier',
    deliveryMethodId: 'allegro-courier-uuid',
    recipient: {
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'buyer@allegromail.pl',
      phone: '+48500600700',
      address: {
        street: 'Krakowska',
        buildingNumber: '12',
        city: 'Poznań',
        postCode: '60-001',
        countryCode: 'PL',
      },
    },
    parcel: { dimensions: { length: 200, width: 150, height: 100 }, weightGrams: 1200 },
    ...overrides,
  };
}

describe('deriveCommandId', () => {
  it('is deterministic for the same seed', () => {
    expect(deriveCommandId('ol_shipment_1')).toBe(deriveCommandId('ol_shipment_1'));
  });

  it('produces a valid v5-shaped UUID', () => {
    expect(deriveCommandId('ol_shipment_1')).toMatch(UUID_RE);
  });

  it('differs across seeds (distinct shipments / create vs cancel)', () => {
    expect(deriveCommandId('ol_shipment_1')).not.toBe(deriveCommandId('ol_shipment_2'));
    expect(deriveCommandId('ol_shipment_1')).not.toBe(deriveCommandId('cancel:ol_shipment_1'));
  });
});

describe('buildCreateShipmentInput', () => {
  it('maps a courier command: receiver address, mm→cm / g→kg packages, referenceNumber, deliveryMethodId', () => {
    const input = buildCreateShipmentInput(makeCommand(), SENDER);

    expect(input.deliveryMethodId).toBe('allegro-courier-uuid');
    expect(input.referenceNumber).toBe('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(input.labelFormat).toBe('PDF');
    expect(input.sender).toEqual({
      name: 'Sklep',
      email: 'sklep@sklep.pl',
      phone: '+48123123123',
      street: 'ul. Testowa 3',
      postalCode: '02-222',
      city: 'Warszawa',
      countryCode: 'PL',
    });
    expect(input.receiver).toEqual({
      name: 'Jan Kowalski',
      email: 'buyer@allegromail.pl',
      phone: '+48500600700',
      street: 'Krakowska 12',
      postalCode: '60-001',
      city: 'Poznań',
      countryCode: 'PL',
    });
    expect(input.packages).toEqual([
      {
        type: 'PACKAGE',
        length: { value: 20, unit: 'CENTIMETER' },
        width: { value: 15, unit: 'CENTIMETER' },
        height: { value: 10, unit: 'CENTIMETER' },
        weight: { value: 1.2, unit: 'KILOGRAMS' },
      },
    ]);
  });

  it('sets receiver.point and prefers an explicit recipient.name for a paczkomat command', () => {
    const input = buildCreateShipmentInput(
      makeCommand({
        shippingMethod: 'paczkomat',
        paczkomatId: 'POZ08A',
        recipient: {
          name: 'ACME Sp. z o.o.',
          email: 'buyer@allegromail.pl',
          phone: '+48500600700',
        },
      }),
      SENDER,
    );

    expect(input.receiver.point).toBe('POZ08A');
    expect(input.receiver.name).toBe('ACME Sp. z o.o.');
    expect(input.receiver.street).toBeUndefined();
  });

  it('throws a typed rejection (preflight.missing-delivery-method-id) when the resolved deliveryMethodId is absent (#885)', () => {
    const call = (): unknown => buildCreateShipmentInput(makeCommand({ deliveryMethodId: undefined }), SENDER);
    expect(call).toThrow(ShippingProviderRejectionException);
    try {
      call();
    } catch (error) {
      expect(error).toMatchObject({
        providerName: 'allegro',
        providerCode: 'preflight.missing-delivery-method-id',
      });
    }
  });

  it('throws a typed rejection (preflight.missing-parcel-dimensions) when parcel dimensions are missing (#885)', () => {
    const call = (): unknown =>
      buildCreateShipmentInput(makeCommand({ parcel: { weightGrams: 1200 } }), SENDER);
    expect(call).toThrow(ShippingProviderRejectionException);
    try {
      call();
    } catch (error) {
      expect(error).toMatchObject({
        providerName: 'allegro',
        providerCode: 'preflight.missing-parcel-dimensions',
      });
    }
  });

  it('throws a typed rejection (preflight.missing-parcel-dimensions) when parcel weight is missing (#885)', () => {
    const call = (): unknown =>
      buildCreateShipmentInput(
        makeCommand({ parcel: { dimensions: { length: 200, width: 150, height: 100 } } }),
        SENDER,
      );
    expect(call).toThrow(ShippingProviderRejectionException);
    try {
      call();
    } catch (error) {
      expect(error).toMatchObject({
        providerName: 'allegro',
        providerCode: 'preflight.missing-parcel-dimensions',
      });
    }
  });
});

describe('buildCreateShipmentInput sender', () => {
  it('sends the connection sender on every create (Allegro requires input.sender)', () => {
    const input = buildCreateShipmentInput(makeCommand(), SENDER);

    expect(input.sender).toEqual({
      name: 'Sklep',
      email: 'sklep@sklep.pl',
      phone: '+48123123123',
      street: 'ul. Testowa 3',
      postalCode: '02-222',
      city: 'Warszawa',
      countryCode: 'PL',
    });
  });

  it('refuses pre-call (preflight.missing-sender-address) when the connection has no sender', () => {
    const call = (): unknown => buildCreateShipmentInput(makeCommand(), null);

    expect(call).toThrow(ShippingProviderRejectionException);
    expect(call).toThrow(/senderAddress/);
  });
});

describe('readAllegroSender', () => {
  const valid = {
    senderAddress: {
      name: 'Sklep',
      email: 'sklep@sklep.pl',
      phone: '+48123123123',
      address: {
        street: 'ul. Testowa',
        buildingNumber: '3',
        city: 'Warszawa',
        postCode: '02-222',
        countryCode: 'PL',
      },
    },
  };

  it('reads a complete sender from the config blob', () => {
    expect(readAllegroSender(valid)).toEqual(valid.senderAddress);
  });

  it('returns null when the config has no sender', () => {
    expect(readAllegroSender({})).toBeNull();
    expect(readAllegroSender(undefined)).toBeNull();
  });

  it('returns null for a half-filled sender rather than sending a partial one', () => {
    expect(
      readAllegroSender({
        senderAddress: { ...valid.senderAddress, address: { street: 'ul. Testowa' } },
      }),
    ).toBeNull();
  });
});

describe('mapShipmentStateToStatus', () => {
  it('maps a canceled shipment to cancelled', () => {
    const resource: AllegroShipmentResource = { id: 's1', canceledDate: '2026-05-26T10:00:00Z' };
    expect(mapShipmentStateToStatus(resource)).toBe('cancelled');
    expect(describeShipmentState(resource)).toBe('canceled');
  });

  it('maps a shipment with a carrier waybill to dispatched', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [{ transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: '6800000001' }] }],
    };
    expect(mapShipmentStateToStatus(resource)).toBe('dispatched');
    expect(describeShipmentState(resource)).toBe('waybill-assigned');
  });

  it('maps a freshly-created shipment (no waybill, not canceled) to generated', () => {
    const resource: AllegroShipmentResource = { id: 's1', packages: [{}] };
    expect(mapShipmentStateToStatus(resource)).toBe('generated');
    expect(describeShipmentState(resource)).toBe('created');
  });
});

describe('extractCarrierWaybill', () => {
  it('returns undefined when there are no packages', () => {
    expect(extractCarrierWaybill({ id: 's1' })).toBeUndefined();
  });

  it('returns undefined when no transportingInfo carries a waybill', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [{ transportingInfo: [{ carrierId: 'INPOST' }] }],
    };
    expect(extractCarrierWaybill(resource)).toBeUndefined();
  });

  it('returns the first non-empty carrierWaybill in document order', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [
        { transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: '6800000001' }] },
        { transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: '6800000002' }] },
      ],
    };
    expect(extractCarrierWaybill(resource)).toBe('6800000001');
  });

  it('skips empty-string waybills and returns the next non-empty value', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [
        { transportingInfo: [{ carrierWaybill: '' }, { carrierWaybill: '6800000003' }] },
      ],
    };
    expect(extractCarrierWaybill(resource)).toBe('6800000003');
  });
});

describe('toGenerateLabelResult', () => {
  it('returns an opaque label ref carrying the provider shipment id and null tracking', () => {
    expect(toGenerateLabelResult('allegro-ship-1')).toEqual({
      providerShipmentId: 'allegro-ship-1',
      trackingNumber: null,
      labelPdfRef: 'allegro-delivery:label:allegro-ship-1',
    });
  });
});

describe('formatCommandErrors', () => {
  it('prefers userMessage, falls back to message then code', () => {
    expect(
      formatCommandErrors([
        { userMessage: 'Sender zip outside service area' },
        { message: 'raw message' },
        { code: 'SOME_CODE' },
      ]),
    ).toBe('Sender zip outside service area; raw message; SOME_CODE');
  });

  it('returns a fallback when there is no error detail', () => {
    expect(formatCommandErrors(undefined)).toBe('Allegro returned no error detail');
    expect(formatCommandErrors([])).toBe('Allegro returned no error detail');
  });
});

describe('normalizeAllegroCarrierId (#769)', () => {
  it.each([
    ['INPOST', 'inpost'],
    ['DPD', 'dpd'],
    ['DHL', 'dhl'],
    ['ORLEN', 'orlen'],
    ['ORLEN_PACZKA', 'orlen'],
    ['ALLEGRO_ONE_BOX', 'allegro-one-box'],
    ['ALLEGRO_ONE_PUNKT', 'allegro-one-punkt'],
    ['ALLEGRO_ONE_KURIER', 'allegro-one-kurier'],
    ['POCZTA', 'poczta-polska'],
    ['POCZTA_POLSKA', 'poczta-polska'],
    ['UPS', 'ups'],
    ['PACKETA', 'packeta'],
    ['GLS', 'gls'],
    ['FEDEX', 'fedex'],
    ['AMBRO_EXPRESS', 'ambro-express'],
  ])('should map %s to canonical %s', (raw, expected) => {
    expect(normalizeAllegroCarrierId(raw)).toBe(expected);
  });

  it('should lowercase-passthrough an unknown value (graceful FE degradation — copy-text only)', () => {
    expect(normalizeAllegroCarrierId('SHOPIFY_SHIPPING')).toBe('shopify_shipping');
  });

  it('should return undefined when input is undefined', () => {
    expect(normalizeAllegroCarrierId(undefined)).toBeUndefined();
  });
});

describe('extractCarrierId (#769)', () => {
  it('should return undefined when there are no packages', () => {
    expect(extractCarrierId({ id: 's1' })).toBeUndefined();
  });

  it('should return undefined when no transportingInfo carries a carrierId', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [{ transportingInfo: [{ carrierWaybill: '6800000001' }] }],
    };
    expect(extractCarrierId(resource)).toBeUndefined();
  });

  it('should return the canonical-form carrier from the first transportingInfo entry', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [{ transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: '6800000001' }] }],
    };
    expect(extractCarrierId(resource)).toBe('inpost');
  });

  it('should walk packages in document order and return the first found', () => {
    const resource: AllegroShipmentResource = {
      id: 's1',
      packages: [
        { transportingInfo: [{ carrierId: 'DPD', carrierWaybill: 'first' }] },
        { transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: 'second' }] },
      ],
    };
    expect(extractCarrierId(resource)).toBe('dpd');
  });
});

describe('listMissingAllegroSenderFields', () => {
  it('names every missing field of a partly filled sender', () => {
    expect(
      listMissingAllegroSenderFields({
        senderAddress: { email: 'a@b.pl', address: { street: 'x', city: '' } },
      }),
    ).toEqual(['phone', 'address.buildingNumber', 'address.city', 'address.postCode', 'address.countryCode']);
  });

  it('reports nothing when there is no sender at all', () => {
    expect(listMissingAllegroSenderFields({})).toEqual([]);
  });

  it('puts the missing fields into the preflight message', () => {
    expect(() => buildCreateShipmentInput(makeCommand(), null, ['phone'])).toThrow(/missing: phone/);
  });
});

describe('toAllegroPhone', () => {
  it.each([
    ['500600700', 'PL', '+48500600700'],
    ['500 600 700', 'PL', '+48500600700'],
    ['48500600700', 'PL', '+48500600700'],
    ['0048500600700', 'PL', '+48500600700'],
    ['+48 500-600-700', 'PL', '+48500600700'],
    ['777888999', 'CZ', '+420777888999'],
  ])('should give %s in %s the international prefix Allegro Delivery requires', (raw, country, expected) => {
    expect(toAllegroPhone(raw, country)).toBe(expected);
  });

  it('should leave a number from a country it has no prefix for as written', () => {
    expect(toAllegroPhone('0711 123456', 'DE')).toBe('0711 123456');
  });
});

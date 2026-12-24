/**
 * DHL Shipping Adapter - courier pickup (#831) unit tests
 *
 * `listPickupWindows` / `bookPickup` / `getPickupStatus` / `cancelPickup`
 * driven through the real `DhlSoapClient` over SOAP replies.
 *
 * The `getPostalCodeServices` and `bookCourier` replies are HAND-BUILT from
 * the production WSDL (`https://dhl24.com.pl/webapi2?wsdl`): nothing ran
 * against `sandbox.dhl24.com.pl` for them, and the time format of
 * `exPickupFrom` / `exPickupTo` is documented nowhere. The cancel replies are
 * the recorded sandbox responses already in `fixtures/`.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters/__tests__
 */
import {
  ShippingProviderRejectionException,
  isPickupCanceller,
  isPickupScheduler,
  isPickupWindowProposer,
  type BookPickupInput,
} from '@openlinker/core/shipping';
import { loadFixture } from '../../../__tests__/fixtures/load-fixture';
import { DhlAmbiguousWriteException } from '../../../domain/exceptions/dhl-ambiguous-write.exception';
import { DhlCourierOrderValidationException } from '../../../domain/exceptions/dhl-soap-fault.exception';
import type { DhlConnectionConfig } from '../../../domain/types/dhl-config.types';
import type { DhlSoapMethod } from '../../../domain/types/dhl-soap.types';
import { DhlSoapClient } from '../../http/dhl-soap-client';
import { DhlShippingAdapter } from '../dhl-shipping.adapter';

const CONFIG: DhlConnectionConfig = {
  environment: 'sandbox',
  accountNumber: '6000000',
  senderAddress: {
    name: 'Jan Nadawca',
    street: 'Osmańska',
    houseNumber: '2',
    city: 'Warszawa',
    postalCode: '02-495',
    phone: '500600700',
  },
};

// Saturday 12 Dec 2026, 10:00 Warsaw: the booking day moves to Monday 14 Dec.
const SATURDAY = new Date('2026-12-12T09:00:00Z');

const NS = 'https://sandbox.dhl24.com.pl/webapi2/provider/service.html?ws=1';

/** `getLabelsData` naming each shipment's label day; unlisted ids get one shared day. */
function labelsData(days: Record<string, string>, ids = ['90041425303', '90041425314']): string {
  const all = [...new Set([...ids, ...Object.keys(days)])];
  return envelope(
    'getLabelsData',
    all
      .map(
        (id) =>
          `<item><shipmentId>${id}</shipmentId><shipmentTime><shipmentDate>${days[id] ?? '2026-12-14'}</shipmentDate></shipmentTime></item>`,
      )
      .join(''),
  );
}

function envelope(method: string, result: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ns1="${NS}">` +
    `<SOAP-ENV:Body><ns1:${method}Response><${method}Result>${result}</${method}Result></ns1:${method}Response></SOAP-ENV:Body>` +
    '</SOAP-ENV:Envelope>'
  );
}

function fault(code: string, text: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body>' +
    `<SOAP-ENV:Fault><faultcode>${code}</faultcode><faultstring>${text}</faultstring></SOAP-ENV:Fault>` +
    '</SOAP-ENV:Body></SOAP-ENV:Envelope>'
  );
}

function postalServices(from: string, to: string): string {
  return envelope(
    'getPostalCodeServices',
    '<domesticExpress9>false</domesticExpress9><domesticExpress12>true</domesticExpress12>' +
      '<deliveryEvening>true</deliveryEvening><pickupOnSaturday>false</pickupOnSaturday>' +
      '<deliverySaturday>false</deliverySaturday><drPickupFrom>10:00</drPickupFrom><drPickupTo>17:30</drPickupTo>' +
      `<exPickupFrom>${from}</exPickupFrom><exPickupTo>${to}</exPickupTo>`,
  );
}

/** A function answers each call afresh, for a method called more than once. */
type Reply = string | Error | (() => string);

function makeAdapter(
  responses: Partial<Record<DhlSoapMethod, Reply>>,
  config: DhlConnectionConfig = CONFIG,
): { adapter: DhlShippingAdapter; sent: (method: DhlSoapMethod) => string[] } {
  const fetchMock = jest.fn((_url: string, init: RequestInit) => {
    const soapAction = (init.headers as Record<string, string>).SOAPAction;
    const method = soapAction.slice(soapAction.lastIndexOf('#') + 1, -1) as DhlSoapMethod;
    const given = responses[method] ?? (method === 'getLabelsData' ? labelsData({}) : undefined);
    const reply = typeof given === 'function' ? given() : given;
    if (reply === undefined) {
      return Promise.reject(new Error(`unexpected DHL call ${method}`));
    }
    if (reply instanceof Error) {
      return Promise.reject(reply);
    }
    const status = reply.includes('<SOAP-ENV:Fault>') ? 500 : 200;
    return Promise.resolve({ ok: status === 200, status, text: () => Promise.resolve(reply) } as unknown as Response);
  });
  const soap = new DhlSoapClient(
    'sandbox',
    { username: 'OPENLINKER_test', password: 'pw' },
    { initialDelayMs: 1, maxRetries: 0 },
    fetchMock as unknown as typeof fetch,
  );
  const sent = (method: DhlSoapMethod): string[] =>
    (fetchMock.mock.calls as [string, RequestInit][])
      .filter(([, init]) => (init.headers as Record<string, string>).SOAPAction.endsWith(`#${method}"`))
      .map(([, init]) => String(init.body));
  return { adapter: new DhlShippingAdapter(soap, config, () => SATURDAY), sent };
}

const WINDOW = { date: '2026-12-14', from: '10:00', to: '15:00' };

function bookInput(overrides: Partial<BookPickupInput> = {}): BookPickupInput {
  return {
    providerShipmentIds: ['90041425303', '90041425314'],
    parcels: { parcelCount: 2, totalWeightGrams: 4000 },
    readyDate: null,
    window: WINDOW,
    reference: 'ol_courierpickup_0123456789abcdef0123456789abcdef',
    ...overrides,
  };
}

describe('DhlShippingAdapter courier pickup', () => {
  it('should declare the three pickup sub-capabilities', () => {
    const { adapter } = makeAdapter({});
    expect(isPickupWindowProposer(adapter)).toBe(true);
    expect(isPickupScheduler(adapter)).toBe(true);
    expect(isPickupCanceller(adapter)).toBe(true);
  });

  describe('listPickupWindows', () => {
    it('should return the standard-parcel hours for the booking day at the sender postcode', async () => {
      const { adapter, sent } = makeAdapter({ getPostalCodeServices: postalServices('10:00', '15:00') });

      const windows = await adapter.listPickupWindows({
        providerShipmentIds: ['90041425303'],
        parcels: { parcelCount: 1, totalWeightGrams: 2000 },
        readyDate: null,
      });

      expect(windows).toEqual([WINDOW]);
      const body = sent('getPostalCodeServices')[0];
      expect(body).toContain('<postCode>02495</postCode>');
      expect(body).toContain('<pickupDate>2026-12-14</pickupDate>');
    });

    it('should ask for the ready date and read HH:MM:SS hours', async () => {
      const { adapter, sent } = makeAdapter({ getPostalCodeServices: postalServices('9:00:00', '16:30:00') });

      const windows = await adapter.listPickupWindows({
        providerShipmentIds: ['90041425303'],
        parcels: { parcelCount: 1, totalWeightGrams: null },
        readyDate: '2026-12-16',
      });

      expect(windows).toEqual([{ date: '2026-12-16', from: '09:00', to: '16:30' }]);
      expect(sent('getPostalCodeServices')[0]).toContain('<pickupDate>2026-12-16</pickupDate>');
    });

    it.each([
      ['empty hours', postalServices('', '')],
      ['nil hours', envelope('getPostalCodeServices', '<exPickupFrom xsi:nil="true"/><exPickupTo xsi:nil="true"/><drPickupFrom xsi:nil="true"/><drPickupTo xsi:nil="true"/>')],
      ['an empty result', envelope('getPostalCodeServices', '')],
    ])('should return no window when DHL answers %s', async (_label, reply) => {
      const { adapter } = makeAdapter({ getPostalCodeServices: reply });
      await expect(
        adapter.listPickupWindows({
          providerShipmentIds: ['1'],
          parcels: { parcelCount: 1, totalWeightGrams: null },
          readyDate: null,
        }),
      ).resolves.toEqual([]);
    });

    it('should refuse before calling DHL when the sender postcode is missing', async () => {
      const config = { ...CONFIG, senderAddress: { ...CONFIG.senderAddress, postalCode: '' } };
      const { adapter, sent } = makeAdapter({}, config);
      await expect(
        adapter.listPickupWindows({
          providerShipmentIds: ['1'],
          parcels: { parcelCount: 1, totalWeightGrams: null },
          readyDate: null,
        }),
      ).rejects.toMatchObject({ providerCode: 'preflight.missing-sender-address' });
      expect(sent('getPostalCodeServices')).toHaveLength(0);
    });
  });

  describe('bookPickup', () => {
    it('should book the window for the shipments and return the confirmed order', async () => {
      const { adapter, sent } = makeAdapter({
        bookCourier: envelope('bookCourier', '<item>90015941226WWW</item>'),
      });

      await expect(adapter.bookPickup(bookInput())).resolves.toEqual({
        status: 'confirmed',
        ref: { commandId: null, pickupId: '90015941226WWW' },
        carrierPickupReference: '90015941226WWW',
        window: WINDOW,
        refusalReason: null,
      });
      const body = sent('bookCourier')[0];
      expect(body).toContain(
        '<pickupDate>2026-12-14</pickupDate><pickupTimeFrom>10:00</pickupTimeFrom><pickupTimeTo>15:00</pickupTimeTo>',
      );
      expect(body).toContain('<additionalInfo>ol_courierpickup_0123456789abcdef0123456789abcdef</additionalInfo>');
      expect(body).toContain(
        '<shipmentIdList><item>90041425303</item><item>90041425314</item></shipmentIdList>',
      );
    });

    it('should book one courier per label day in the same window, since DHL refuses mixed days', async () => {
      const replies = [envelope('bookCourier', '<item>AAA</item>'), envelope('bookCourier', '<item>BBB</item>')];
      const { adapter, sent } = makeAdapter({
        getLabelsData: labelsData({ '90041425303': '2026-12-15', '90041425314': '2026-12-08' }),
        bookCourier: () => replies.shift() as string,
      });

      const snapshot = await adapter.bookPickup(bookInput());

      expect(snapshot.ref.pickupId).toBe('AAA,BBB');
      const bodies = sent('bookCourier');
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).toContain('<shipmentIdList><item>90041425314</item></shipmentIdList>');
      expect(bodies[1]).toContain('<shipmentIdList><item>90041425303</item></shipmentIdList>');
    });

    it('should name a parcel labelled from another address and book nothing', async () => {
      const shipper = (street: string, house: string, postal: string): string =>
        `<shipper><postalCode>${postal}</postalCode><city>Warszawa</city><street>${street}</street><houseNumber>${house}</houseNumber></shipper>`;
      const { adapter, sent } = makeAdapter({
        getLabelsData: envelope(
          'getLabelsData',
          `<item><shipmentId>90041425303</shipmentId>${shipper('Osmańska', '2', '02495')}</item>` +
            `<item><shipmentId>90041425314</shipmentId>${shipper('Marszałkowska', '10', '00-590')}</item>`,
        ),
      });

      const error = await adapter.bookPickup(bookInput()).catch((e: unknown) => e);

      expect(error).toMatchObject({
        providerCode: 'pickup.sender-address-mismatch',
        providerDetails: { rejectedProviderShipmentIds: ['90041425314'] },
      });
      expect(sent('bookCourier')).toHaveLength(0);
    });

    it('should book parcels for a DHL point apart from door parcels, and keep the door courier when the point order is refused', async () => {
      const item = (id: string, point: boolean): string =>
        `<item><shipmentId>${id}</shipmentId><shipmentTime><shipmentDate>2026-12-14</shipmentDate></shipmentTime>` +
        `${point ? '<servicepoint><servicePointAccountNumber>4501493</servicePointAccountNumber></servicepoint>' : ''}</item>`;
      const replies = [
        envelope('bookCourier', '<item>DOOR</item>'),
        '<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>111</faultcode><faultstring>Błędy walidacji zamówienia: inne miejsce nadania</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>',
      ];
      const { adapter, sent } = makeAdapter({
        getLabelsData: envelope('getLabelsData', item('90041425303', false) + item('90041425314', true)),
        bookCourier: () => replies.shift() as string,
        cancelCourierBooking: envelope('cancelCourierBooking', '<item><id>DOOR</id><result>true</result></item>'),
      });

      const snapshot = await adapter.bookPickup(bookInput());

      expect(sent('bookCourier')).toHaveLength(2);
      // The door courier DHL accepted is coming: it stays booked, and the
      // point parcel it refused is reported as left out, never cancelled away.
      expect(snapshot).toMatchObject({
        status: 'confirmed',
        carrierPickupReference: 'DOOR',
        bookedProviderShipmentIds: ['90041425303'],
        rejectionCode: 'dhl.fault.111',
      });
      expect(sent('cancelCourierBooking')).toHaveLength(0);
    });

    it('should name only the parcel DHL names in its refusal', async () => {
      const { adapter } = makeAdapter({
        bookCourier:
          '<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>106</faultcode><faultstring>Błędy walidacji przesyłki: Po przesyłkę o id 90041425314 jest już zamówiony kurier</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>',
      });

      const error = await adapter.bookPickup(bookInput()).catch((e: unknown) => e);

      expect(error).toMatchObject({
        providerCode: 'pickup.already-booked',
        providerDetails: { rejectedProviderShipmentIds: ['90041425314'] },
      });
    });

    it('should offer the parcel hours, not the narrower freight hours', async () => {
      const { adapter } = makeAdapter({
        getPostalCodeServices: envelope(
          'getPostalCodeServices',
          '<exPickupFrom>08:00</exPickupFrom><exPickupTo>19:00</exPickupTo><drPickupFrom>10:00</drPickupFrom><drPickupTo>17:30</drPickupTo>',
        ),
      });

      const windows = await adapter.listPickupWindows({
        providerShipmentIds: ['90041425303'],
        parcels: { parcelCount: 1, totalWeightGrams: 2000 },
        readyDate: null,
      });

      expect(windows).toEqual([{ ...WINDOW, from: '08:00', to: '19:00' }]);
    });

    it('should keep every order id DHL returns, so all can be cancelled', async () => {
      const { adapter } = makeAdapter({
        bookCourier: envelope('bookCourier', '<item>90015941226WWW</item><item>90016211226WWW</item>'),
      });
      const snapshot = await adapter.bookPickup(bookInput());
      expect(snapshot.ref.pickupId).toBe('90015941226WWW,90016211226WWW');
      expect(snapshot.carrierPickupReference).toBe('90015941226WWW, 90016211226WWW');
    });

    it('should cut the reference to the 50 characters additionalInfo allows', async () => {
      const { adapter, sent } = makeAdapter({ bookCourier: envelope('bookCourier', '<item>1WWW</item>') });
      await adapter.bookPickup(bookInput({ reference: 'x'.repeat(60) }));
      expect(sent('bookCourier')[0]).toContain(`<additionalInfo>${'x'.repeat(50)}</additionalInfo>`);
    });

    it('should surface DHL courier-order validation (fault 111) as a refusal', async () => {
      const { adapter } = makeAdapter({
        bookCourier: fault('111', 'Kurier nie może przyjechać w podanym przedziale czasowym'),
      });
      const error = (await adapter.bookPickup(bookInput()).catch((e: unknown) => e)) as Error;
      expect(error).toBeInstanceOf(DhlCourierOrderValidationException);
      expect(error).toBeInstanceOf(ShippingProviderRejectionException);
      expect(error.message).toContain('przedziale czasowym');
    });

    it('should not retry a booking whose answer was lost', async () => {
      const { adapter, sent } = makeAdapter({ bookCourier: new Error('socket hang up') });
      await expect(adapter.bookPickup(bookInput())).rejects.toBeInstanceOf(DhlAmbiguousWriteException);
      expect(sent('bookCourier')).toHaveLength(1);
    });

    it('should refuse before calling DHL without a window', async () => {
      const { adapter, sent } = makeAdapter({});
      await expect(adapter.bookPickup(bookInput({ window: null }))).rejects.toMatchObject({
        providerCode: 'preflight.pickup-window-required',
      });
      expect(sent('bookCourier')).toHaveLength(0);
    });

    it('should not report a booking DHL answered without an order id', async () => {
      const { adapter } = makeAdapter({ bookCourier: envelope('bookCourier', '') });
      await expect(adapter.bookPickup(bookInput())).rejects.toMatchObject({
        providerCode: 'command.missing-pickup-order-id',
      });
    });
  });

  describe('getPickupStatus', () => {
    it('should report the stored order as confirmed without calling DHL', async () => {
      const { adapter } = makeAdapter({});
      await expect(
        adapter.getPickupStatus({ ref: { commandId: null, pickupId: '90015941226WWW' } }),
      ).resolves.toMatchObject({ status: 'confirmed', carrierPickupReference: '90015941226WWW', window: null });
    });

    it('should refuse a ref without an order id', async () => {
      const { adapter } = makeAdapter({});
      await expect(adapter.getPickupStatus({ ref: { commandId: null, pickupId: null } })).rejects.toMatchObject({
        providerCode: 'preflight.missing-pickup-id',
      });
    });
  });

  describe('cancelPickup', () => {
    it('should cancel the order on the recorded sandbox confirmation', async () => {
      const { adapter, sent } = makeAdapter({ cancelCourierBooking: loadFixture('resp-cancel.xml') });
      await expect(
        adapter.cancelPickup({ ref: { commandId: null, pickupId: '90015941226WWW' } }),
      ).resolves.toBeUndefined();
      expect(sent('cancelCourierBooking')[0]).toContain('<orders><item>90015941226WWW</item></orders>');
    });

    it('should send every stored order id', async () => {
      const { adapter, sent } = makeAdapter({
        cancelCourierBooking: envelope(
          'cancelCourierBooking',
          '<item><id>A1WWW</id><result>true</result></item><item><id>B2WWW</id><result>true</result></item>',
        ),
      });
      await adapter.cancelPickup({ ref: { commandId: null, pickupId: 'A1WWW,B2WWW' } });
      expect(sent('cancelCourierBooking')[0]).toContain('<orders><item>A1WWW</item><item>B2WWW</item></orders>');
    });

    it('should refuse with DHL text when the order cannot be cancelled', async () => {
      const { adapter } = makeAdapter({
        cancelCourierBooking: envelope(
          'cancelCourierBooking',
          '<item><id>90015941226WWW</id><result>false</result><error>Zlecenie jest w trakcie realizacji</error></item>',
        ),
      });
      await expect(
        adapter.cancelPickup({ ref: { commandId: null, pickupId: '90015941226WWW' } }),
      ).rejects.toMatchObject({
        providerCode: 'pickup.refused',
        message: expect.stringContaining('Zlecenie jest w trakcie realizacji') as unknown,
      });
    });

    it('should refuse when DHL confirms nothing for the order', async () => {
      const { adapter } = makeAdapter({ cancelCourierBooking: envelope('cancelCourierBooking', '') });
      await expect(
        adapter.cancelPickup({ ref: { commandId: null, pickupId: '90015941226WWW' } }),
      ).rejects.toMatchObject({ providerCode: 'pickup.refused' });
    });
  });

  it('should say the courier comes to the sender address, house number on the street line (#831)', () => {
    expect(makeAdapter({}).adapter.pickupAddress()).toEqual({
      name: 'Jan Nadawca',
      street: 'Osmańska 2',
      postalCode: '02-495',
      city: 'Warszawa',
      countryCode: 'PL',
    });
  });
});

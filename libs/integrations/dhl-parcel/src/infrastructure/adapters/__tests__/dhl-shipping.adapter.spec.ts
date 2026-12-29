/**
 * DHL Shipping Adapter - unit tests
 *
 * Every capability against a mocked `IDhlSoapClient`: create (incl. the
 * holiday date retry and the no-second-shipment guarantee), label, tracking,
 * pickup points, cancel (per-item `result=false`), handover protocol (one day,
 * several days, nothing to report) and the reference reconciler. A second
 * block drives the adapter through the real SOAP client over the recorded
 * sandbox responses, so DHL's own texts keep matching the adapter's rules.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters/__tests__
 */
import {
  DispatchProtocolNotReadyException,
  ShippingProviderRejectionException,
  isDispatchProtocolReader,
  isLabelDocumentReader,
  isParcelRequirementsReader,
  isPickupPointFinder,
  isShipmentCanceller,
  isShipmentReferenceReconciler,
  type GenerateLabelCommand,
} from '@openlinker/core/shipping';
import { loadFixture } from '../../../__tests__/fixtures/load-fixture';
import { DhlNetworkException } from '../../../domain/exceptions/dhl-network.exception';
import {
  DhlShipmentValidationException,
  toDhlFaultException,
} from '../../../domain/exceptions/dhl-soap-fault.exception';
import type { DhlConnectionConfig } from '../../../domain/types/dhl-config.types';
import type { DhlSoapMethod } from '../../../domain/types/dhl-soap.types';
import type { DhlCallOptions, IDhlSoapClient } from '../../http/dhl-soap-client.interface';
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

// Tuesday 8 Dec 2026, 10:00 Warsaw.
const NOW = new Date('2026-12-08T09:00:00Z');

const PDF_BASE64 = Buffer.from('%PDF-1.5 test').toString('base64');

function cmd(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return {
    shipmentId: 'ol_shipment_abc',
    orderId: 'ol_order_1',
    connectionId: 'conn-dhl',
    shippingMethod: 'kurier',
    recipient: {
      name: 'Anna Odbiorca',
      email: 'anna@example.com',
      phone: '600700800',
      address: { street: 'Rynek Główny', buildingNumber: '1', city: 'Kraków', postCode: '30-001', countryCode: 'PL' },
    },
    parcel: { weightGrams: 2000, dimensions: { length: 300, width: 200, height: 150 } },
    ...overrides,
  };
}

type Handler = (body: string, options?: DhlCallOptions) => unknown;

function makeAdapter(handlers: Partial<Record<DhlSoapMethod, Handler>>): {
  adapter: DhlShippingAdapter;
  call: jest.Mock;
} {
  const call = jest.fn((method: DhlSoapMethod, body: string, options?: DhlCallOptions) => {
    const handler = handlers[method];
    if (!handler) {
      return Promise.reject(new Error(`unexpected DHL call ${method}`));
    }
    try {
      return Promise.resolve(handler(body, options));
    } catch (error) {
      return Promise.reject(error);
    }
  });
  const soap = { call } as unknown as IDhlSoapClient;
  return { adapter: new DhlShippingAdapter(soap, CONFIG, () => NOW), call };
}

function methods(call: jest.Mock): string[] {
  return (call.mock.calls as unknown[][]).map((c) => String(c[0]));
}

/** Argument `arg` of the `index`-th SOAP call. */
function argOf(call: jest.Mock, index: number, arg: number): unknown {
  return (call.mock.calls as unknown[][])[index][arg];
}

describe('DhlShippingAdapter', () => {
  it('should declare kurier and pickup and every implemented sub-capability', () => {
    const { adapter } = makeAdapter({});
    expect(adapter.getSupportedMethods()).toEqual(['kurier', 'pickup']);
    expect(isLabelDocumentReader(adapter)).toBe(true);
    expect(isPickupPointFinder(adapter)).toBe(true);
    expect(isShipmentCanceller(adapter)).toBe(true);
    expect(isDispatchProtocolReader(adapter)).toBe(true);
    expect(isShipmentReferenceReconciler(adapter)).toBe(true);
    expect(isParcelRequirementsReader(adapter)).toBe(true);
    expect(adapter.getParcelRequirements('kurier')).toEqual({ requiresDimensions: true });
    expect(adapter.getParcelRequirements('pickup')).toEqual({ requiresDimensions: true });
  });

  describe('generateLabel', () => {
    it.each([
      ['kurier', 'AH', {}],
      ['pickup', 'SP', { paczkomatId: '4501493' }],
      ['kurier', 'AH', { cod: { amount: '123.45', currency: 'PLN' } }],
      ['pickup', 'SP', { paczkomatId: '4501493', insuredValue: { amount: '500', currency: 'PLN' } }],
    ] as const)('should create a %s (%s) shipment and return waybill + label key', async (method, product, extra) => {
      const { adapter, call } = makeAdapter({ createShipments: () => ({ item: [{ shipmentId: '90041425303' }] }) });

      const result = await adapter.generateLabel(cmd({ shippingMethod: method, ...extra }));

      expect(result).toEqual({
        providerShipmentId: '90041425303',
        trackingNumber: '90041425303',
        labelPdfRef: '90041425303',
        serviceCode: product,
      });
      const body = String(argOf(call, 0, 1));
      expect(body).toContain(`<product>${product}</product>`);
      expect(body).toContain('<shipmentDate>2026-12-08</shipmentDate>');
      expect(argOf(call, 0, 2)).toBeUndefined(); // never marked idempotent
    });

    it('should throw for an unsupported method before calling DHL', async () => {
      const { adapter, call } = makeAdapter({});
      await expect(adapter.generateLabel(cmd({ shippingMethod: 'paczkomat' }))).rejects.toMatchObject({
        providerCode: 'preflight.unsupported-method',
      });
      expect(call).not.toHaveBeenCalled();
    });

    it.each([
      ['invalid postcode', { recipient: { ...cmd().recipient, address: { ...cmd().recipient.address, postCode: 'ABC' } } }],
      ['missing phone', { recipient: { ...cmd().recipient, phone: '' } }],
      ['over-limit weight', { parcel: { weightGrams: 31_600, dimensions: { length: 1, width: 1, height: 1 } } }],
    ] as const)('should reject %s before calling DHL with a clear message', async (_label, overrides) => {
      const { adapter, call } = makeAdapter({});
      const error = await adapter.generateLabel(cmd(overrides as Partial<GenerateLabelCommand>)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ShippingProviderRejectionException);
      expect((error as Error).message.length).toBeGreaterThan(10);
      expect(call).not.toHaveBeenCalled();
    });

    it('should retry once on the first date DHL allows when the requested date is refused', async () => {
      const call = jest
        .fn()
        .mockRejectedValueOnce(
          toDhlFaultException(
            '106',
            'Błędy walidacji przesyłki: Data nadania przesyłki jest niepoprawna ( dostępne terminy to: 2026-12-12, 2026-12-15, 2026-12-16 ).',
          ),
        )
        .mockResolvedValueOnce({ item: [{ shipmentId: '90041425999' }] });
      // Saturday 12 Dec: OL books Monday 14th; DHL refuses it (as on a public holiday).
      const adapter = new DhlShippingAdapter(
        { call } as unknown as IDhlSoapClient,
        CONFIG,
        () => new Date('2026-12-12T09:00:00Z'),
      );

      const result = await adapter.generateLabel(cmd());

      expect(result.providerShipmentId).toBe('90041425999');
      expect(String(argOf(call, 0, 1))).toContain('<shipmentDate>2026-12-14</shipmentDate>');
      expect(String(argOf(call, 1, 1))).toContain('<shipmentDate>2026-12-15</shipmentDate>');
    });

    it('should not retry a validation fault that is not about the date', async () => {
      const { adapter, call } = makeAdapter({
        createShipments: () => {
          throw toDhlFaultException('106', 'Podany numer punktu serwisowego jest błędny');
        },
      });
      await expect(adapter.generateLabel(cmd({ shippingMethod: 'pickup', paczkomatId: '1' }))).rejects.toBeInstanceOf(
        DhlShipmentValidationException,
      );
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('should not create a second shipment when the label fetch fails after create', async () => {
      let labelCalls = 0;
      const { adapter, call } = makeAdapter({
        createShipments: () => ({ item: [{ shipmentId: '90041425303' }] }),
        getLabels: () => {
          labelCalls += 1;
          if (labelCalls === 1) {
            throw new DhlNetworkException('DHL getLabels failed: timeout');
          }
          return { item: [{ labelType: 'BLP', labelData: PDF_BASE64, labelMimeType: 'application/pdf' }] };
        },
      });

      const created = await adapter.generateLabel(cmd());
      await expect(adapter.fetchLabel({ providerShipmentId: created.providerShipmentId })).rejects.toBeInstanceOf(
        DhlNetworkException,
      );
      const label = await adapter.fetchLabel({ providerShipmentId: created.providerShipmentId });

      expect(Buffer.from(label.body).toString()).toBe('%PDF-1.5 test');
      expect(methods(call).filter((m) => m === 'createShipments')).toHaveLength(1);
    });
  });

  it('should fetch the label in the configured format', async () => {
    const call = jest
      .fn()
      .mockResolvedValue({ item: [{ labelType: 'ZBLP', labelData: Buffer.from('^XA').toString('base64') }] });
    const adapter = new DhlShippingAdapter({ call } as unknown as IDhlSoapClient, { ...CONFIG, labelType: 'ZBLP' });

    const label = await adapter.fetchLabel({ providerShipmentId: '90041425303' });

    expect(label.contentType).toBe('application/zpl');
    expect(call).toHaveBeenCalledWith(
      'getLabels',
      '<itemsToPrint><item><labelType>ZBLP</labelType><shipmentId>90041425303</shipmentId></item></itemsToPrint>',
      { idempotent: true },
    );
  });

  it('should read tracking events into a snapshot', async () => {
    const { adapter } = makeAdapter({
      getTrackAndTraceInfo: () => ({
        shipmentId: '90041425303',
        events: { item: [{ status: 'DOR', timestamp: '2026-12-09 14:30:00' }] },
      }),
    });
    await expect(adapter.getTracking({ providerShipmentId: '90041425303' })).resolves.toMatchObject({
      status: 'delivered',
      carrier: 'dhl',
    });
  });

  describe('findPickupPoints', () => {
    it('should return points with the sap as id, honouring the limit', async () => {
      const point = { sap: '4501493', name: 'POP', address: { city: 'Kraków', postcode: '31154', street: 'Pawia', houseNumber: '5' } };
      const { adapter, call } = makeAdapter({
        getNearestServicepoints: () => ({ points: { item: [point, { ...point, sap: '4501495' }] } }),
      });

      const points = await adapter.findPickupPoints({ postalCode: '30-001', limit: 1 });

      expect(points).toHaveLength(1);
      expect(points[0].providerId).toBe('4501493');
      expect(String(argOf(call, 0, 1))).toContain('<country>PL</country>');
    });

    it('should not call DHL for a query without postcode or city', async () => {
      const { adapter, call } = makeAdapter({});
      await expect(adapter.findPickupPoints({})).resolves.toEqual([]);
      expect(call).not.toHaveBeenCalled();
    });
  });

  describe('cancelShipment', () => {
    it('should delete the shipment', async () => {
      const { adapter, call } = makeAdapter({
        deleteShipments: () => ({ item: [{ id: '90041425325', result: 'true', error: '' }] }),
      });
      await expect(adapter.cancelShipment({ providerShipmentId: '90041425325' })).resolves.toBeUndefined();
      expect(call).toHaveBeenCalledWith('deleteShipments', '<shipments><item>90041425325</item></shipments>');
    });

    it('should explain a booked courier with DHL text and the remedy', async () => {
      const dhlText =
        'Nie można usunąć przesyłki, ponieważ po przesyłkę został zamówiony już kurier (zlecenie jest w trakcie realizacji)';
      const { adapter } = makeAdapter({
        deleteShipments: () => ({ item: [{ id: '90041427052', result: 'false', error: dhlText }] }),
      });
      const error = (await adapter.cancelShipment({ providerShipmentId: '90041427052' }).catch((e: unknown) => e)) as ShippingProviderRejectionException;
      expect(error.providerCode).toBe('dhl.courier-booked');
      expect(error.message).toContain(dhlText);
      expect(error.message).toContain('Cancel the courier booking');
    });

    it('should surface any other per-item refusal with DHL text', async () => {
      const { adapter } = makeAdapter({
        deleteShipments: () => ({ item: [{ id: '1', result: 'false', error: 'Nie znaleziono przesyłki o zadanym identyfikatorze' }] }),
      });
      await expect(adapter.cancelShipment({ providerShipmentId: '1' })).rejects.toMatchObject({
        providerCode: 'dhl.delete-refused',
        message: expect.stringContaining('Nie znaleziono przesyłki') as unknown,
      });
    });
  });

  describe('generateProtocol', () => {
    it('should produce the PDF for the shipments day with auth inside pnpRequest', async () => {
      const { adapter, call } = makeAdapter({
        getLabelsData: () => ({
          item: [
            { shipmentId: '1', shipmentTime: { shipmentDate: '2026-12-08' } },
            { shipmentId: '2', shipmentTime: { shipmentDate: '2026-12-08' } },
          ],
        }),
        getPnp: () => ({ fileName: 'pnp_2026-12-08_all.pdf', fileData: PDF_BASE64 }),
      });

      const doc = await adapter.generateProtocol({ providerShipmentIds: ['1', '2'] });

      expect(doc.contentType).toBe('application/pdf');
      expect(Buffer.from(doc.body).toString()).toBe('%PDF-1.5 test');
      expect(call).toHaveBeenCalledWith('getPnp', '<date>2026-12-08</date><type>ALL</type>', {
        idempotent: true,
        auth: { wrapper: 'pnpRequest' },
      });
    });

    it('should refuse shipments booked for different days', async () => {
      const { adapter } = makeAdapter({
        getLabelsData: () => ({
          item: [
            { shipmentId: '1', shipmentTime: { shipmentDate: '2026-12-08' } },
            { shipmentId: '2', shipmentTime: { shipmentDate: '2026-12-09' } },
          ],
        }),
      });
      await expect(adapter.generateProtocol({ providerShipmentIds: ['1', '2'] })).rejects.toMatchObject({
        providerCode: 'dhl.protocol-date',
      });
    });

    it('should give one protocol per label day, oldest first, each named by its day', async () => {
      const { adapter, call } = makeAdapter({
        getLabelsData: () => ({
          item: [
            { shipmentId: '1', shipmentTime: { shipmentDate: '2026-12-16' } },
            { shipmentId: '2', shipmentTime: { shipmentDate: '2026-12-08' } },
            { shipmentId: '3', shipmentTime: { shipmentDate: '2026-12-16' } },
          ],
        }),
        getPnp: () => ({ fileName: 'pnp.pdf', fileData: PDF_BASE64 }),
      });

      const docs = await adapter.generateProtocols({ providerShipmentIds: ['1', '2', '3'] });

      expect(docs.map((d) => d.label)).toEqual(['2026-12-08', '2026-12-16']);
      expect(call).toHaveBeenCalledWith('getPnp', '<date>2026-12-08</date><type>ALL</type>', expect.anything());
      expect(call).toHaveBeenCalledWith('getPnp', '<date>2026-12-16</date><type>ALL</type>', expect.anything());
    });

    it('should report an empty day as a protocol that comes later, not a broken request', async () => {
      const { adapter } = makeAdapter({
        getLabelsData: () => ({ item: [{ shipmentId: '1', shipmentTime: { shipmentDate: '2026-12-08' } }] }),
        getPnp: () => {
          throw toDhlFaultException('121', 'Brak przesyłek do zaraportowania');
        },
      });
      const error = await adapter.generateProtocol({ providerShipmentIds: ['1'] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(DispatchProtocolNotReadyException);
      expect((error as Error).message).toContain('for 2026-12-08 on that day');
    });
  });

  describe('findShipmentByReference', () => {
    function reconcileAdapter(references: Record<string, string>): ReturnType<typeof makeAdapter> {
      return makeAdapter({
        getMyShipments: (body) =>
          body.includes('<offset>0</offset>')
            ? { item: Object.keys(references).map((shipmentId) => ({ shipmentId })) }
            : '',
        getLabelsData: () => ({
          item: Object.entries(references).map(([shipmentId, reference]) => ({ shipmentId, reference })),
        }),
      });
    }

    it('should find the orphan by exact reference', async () => {
      const { adapter, call } = reconcileAdapter({ '1': 'ol_shipment_other', '2': 'ol_shipment_abc' });

      await expect(adapter.findShipmentByReference({ reference: 'ol_shipment_abc' })).resolves.toEqual({
        providerShipmentId: '2',
        trackingNumber: '2',
      });
      expect(String(argOf(call, 0, 1))).toBe(
        '<createdFrom>2026-12-05</createdFrom><createdTo>2026-12-08</createdTo><offset>0</offset>',
      );
    });

    it('should return null when nothing matches', async () => {
      const { adapter } = reconcileAdapter({ '1': 'ol_shipment_abcdef' });
      await expect(adapter.findShipmentByReference({ reference: 'ol_shipment_abc' })).resolves.toBeNull();
    });

    it('should return null for an ambiguous match', async () => {
      const { adapter } = reconcileAdapter({ '1': 'ol_shipment_abc', '2': 'ol_shipment_abc' });
      await expect(adapter.findShipmentByReference({ reference: 'ol_shipment_abc' })).resolves.toBeNull();
    });

    it('should return null without reading labels when the account has no recent shipments', async () => {
      const { adapter, call } = reconcileAdapter({});
      await expect(adapter.findShipmentByReference({ reference: 'ol_shipment_abc' })).resolves.toBeNull();
      expect(methods(call)).toEqual(['getMyShipments']);
    });
  });
});

describe('DhlShippingAdapter on recorded sandbox responses', () => {
  /**
   * Each method answers with its fixtures in order, the last one repeating.
   * DHL sends a fault with HTTP 500, as the sandbox did.
   */
  function fixtureAdapter(
    responses: Partial<Record<DhlSoapMethod, string[]>>,
    now: Date = NOW,
  ): { adapter: DhlShippingAdapter; fetchMock: jest.Mock; sentBodies: (method: DhlSoapMethod) => string[] } {
    const served: Partial<Record<DhlSoapMethod, number>> = {};
    const fetchMock = jest.fn((_url: string, init: RequestInit) => {
      const soapAction = (init.headers as Record<string, string>).SOAPAction;
      const method = soapAction.slice(soapAction.lastIndexOf('#') + 1, -1) as DhlSoapMethod;
      const queue = responses[method];
      if (!queue) {
        return Promise.reject(new Error(`unexpected DHL call ${method}`));
      }
      const index = Math.min(served[method] ?? 0, queue.length - 1);
      served[method] = index + 1;
      const body = loadFixture(queue[index]);
      const status = body.includes('<SOAP-ENV:Fault>') ? 500 : 200;
      return Promise.resolve({
        ok: status === 200,
        status,
        text: () => Promise.resolve(body),
      } as unknown as Response);
    });
    const soap = new DhlSoapClient(
      'sandbox',
      { username: 'OPENLINKER_test', password: 'pw' },
      { initialDelayMs: 1, maxRetries: 0 },
      fetchMock as unknown as typeof fetch,
    );
    const sentBodies = (method: DhlSoapMethod): string[] =>
      (fetchMock.mock.calls as [string, RequestInit][])
        .filter(([, init]) => (init.headers as Record<string, string>).SOAPAction.endsWith(`#${method}"`))
        .map(([, init]) => String(init.body));
    return { adapter: new DhlShippingAdapter(soap, CONFIG, () => now), fetchMock, sentBodies };
  }

  it('should rebook on the first date listed in the recorded past-date fault', async () => {
    // Friday 4 Dec: OL books that day, the recorded fault lists 7-9 Dec.
    const { adapter, sentBodies } = fixtureAdapter(
      { createShipments: ['resp-err-pastdate.xml', 'resp-create-cod.xml'] },
      new Date('2026-12-04T09:00:00Z'),
    );

    const result = await adapter.generateLabel(cmd());

    expect(result.providerShipmentId).toBe('90041427041');
    const bodies = sentBodies('createShipments');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toContain('<shipmentDate>2026-12-04</shipmentDate>');
    expect(bodies[1]).toContain('<shipmentDate>2026-12-07</shipmentDate>');
  });

  it('should book a pickup-point shipment from the recorded response', async () => {
    const { adapter } = fixtureAdapter({ createShipments: ['resp-create-sp.xml'] });
    const result = await adapter.generateLabel(cmd({ shippingMethod: 'pickup', paczkomatId: '4501493' }));
    expect(result.providerShipmentId).toBe('90041425314');
  });

  it('should not rebook when the recorded fault is about the service point', async () => {
    const { adapter, sentBodies } = fixtureAdapter({ createShipments: ['resp-err-badsp.xml'] });
    await expect(adapter.generateLabel(cmd({ shippingMethod: 'pickup', paczkomatId: '1' }))).rejects.toBeInstanceOf(
      DhlShipmentValidationException,
    );
    expect(sentBodies('createShipments')).toHaveLength(1);
  });

  it.each(['resp-delete.xml', 'resp-delete-after-cancel.xml'])(
    'should accept the recorded deletion %s',
    async (fixture) => {
      const { adapter } = fixtureAdapter({ deleteShipments: [fixture] });
      await expect(adapter.cancelShipment({ providerShipmentId: '90041427052' })).resolves.toBeUndefined();
    },
  );

  it('should explain the recorded booked-courier refusal', async () => {
    const { adapter } = fixtureAdapter({ deleteShipments: ['resp-delete-booked.xml'] });
    await expect(adapter.cancelShipment({ providerShipmentId: '90041427052' })).rejects.toMatchObject({
      providerCode: 'dhl.courier-booked',
    });
  });

  it('should report the recorded empty day as a protocol that comes later', async () => {
    const { adapter } = fixtureAdapter({
      getLabelsData: ['resp-labelsdata.xml'],
      getPnp: ['resp-pnp-DR.xml'],
    });
    const error = await adapter.generateProtocol({ providerShipmentIds: ['90041427041'] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DispatchProtocolNotReadyException);
    expect((error as Error).message).toContain('for 2026-12-08 on that day');
  });

  it('should adopt the shipment whose recorded reference matches', async () => {
    // The second page repeats the first, which ends the listing.
    const { adapter } = fixtureAdapter({
      getMyShipments: ['resp-my.xml'],
      getLabelsData: ['resp-labelsdata.xml'],
    });
    await expect(adapter.findShipmentByReference({ reference: 'OL-TEST-COD' })).resolves.toEqual({
      providerShipmentId: '90041427041',
      trackingNumber: '90041427041',
    });
  });
});

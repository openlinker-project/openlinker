/**
 * Allegro Delivery Shipping Adapter — unit tests (#833)
 *
 * HTTP client fully mocked; the bounded poll runs with zero delays so the
 * async create/cancel command flow is exercised without real waits.
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters/__tests__
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  DispatchProtocolNotSupportedException,
  ShippingProviderRejectionException,
  isDispatchProtocolReader,
  isPickupCanceller,
  isBookingIdempotent,
  isPickupScheduler,
  isPickupWindowProposer,
  type BookPickupInput,
  type GenerateLabelCommand,
  type ShippingMethod,
} from '@openlinker/core/shipping';

import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import { AllegroShipmentPendingException } from '../../../domain/exceptions/allegro-shipment-pending.exception';
import type {
  AllegroShipmentCommandResult,
  AllegroShipmentResource,
} from '../../../domain/types/allegro-shipment.types';
import type {
  AllegroHttpResponse,
  IAllegroHttpClient,
} from '../../http/allegro-http-client.interface';
import { AllegroDeliveryShippingAdapter } from '../allegro-delivery-shipping.adapter';

const CREATE_PATH = '/shipment-management/shipments/create-commands';
const CANCEL_PATH = '/shipment-management/shipments/cancel-commands';
const PROPOSALS_PATH = '/shipment-management/pickup-proposals';
const PICKUP_PATH = '/shipment-management/pickups/create-commands';

function ok<T>(data: T, headers: Record<string, string> = {}): AllegroHttpResponse<T> {
  return { data, status: 200, headers };
}

function makeHttp(): jest.Mocked<IAllegroHttpClient> {
  return {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    postBinary: jest.fn(),
    postMultipart: jest.fn(),
    postExpectingBinary: jest.fn(),
  } as unknown as jest.Mocked<IAllegroHttpClient>;
}

function makeCommand(overrides: Partial<GenerateLabelCommand> = {}): GenerateLabelCommand {
  return {
    shipmentId: 'ol_shipment_1',
    orderId: 'ol_order_1',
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

const CONNECTION_WITH_SENDER = {
  config: {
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
  },
} as unknown as Connection;

describe('AllegroDeliveryShippingAdapter', () => {
  let http: jest.Mocked<IAllegroHttpClient>;
  let adapter: AllegroDeliveryShippingAdapter;

  beforeEach(() => {
    http = makeHttp();
    adapter = new AllegroDeliveryShippingAdapter('conn-allegro', http, CONNECTION_WITH_SENDER, {
      initialDelayMs: 0,
      maxDelayMs: 0,
      backoffFactor: 1,
      maxAttempts: 3,
    });
  });

  describe('getSupportedMethods', () => {
    it('declares the paczkomat and kurier modalities', () => {
      expect(adapter.getSupportedMethods()).toEqual(['paczkomat', 'kurier']);
    });
  });

  describe('generateLabel', () => {
    it('creates the shipment via an async command and returns an opaque label ref', async () => {
      http.post.mockResolvedValue(ok({}));
      http.get.mockResolvedValue(
        ok<AllegroShipmentCommandResult>({
          commandId: 'c1',
          status: 'SUCCESS',
          shipmentId: 'allegro-ship-1',
        }),
      );

      const result = await adapter.generateLabel(makeCommand());

      expect(result).toEqual({
        providerShipmentId: 'allegro-ship-1',
        trackingNumber: null,
        labelPdfRef: 'allegro-delivery:label:allegro-ship-1',
      });
      expect(http.post).toHaveBeenCalledWith(
        CREATE_PATH,
        expect.objectContaining({
          commandId: expect.any(String),
          input: expect.objectContaining({ deliveryMethodId: 'allegro-courier-uuid' }),
        }),
      );
    });

    it('polls through IN_PROGRESS until the command resolves SUCCESS', async () => {
      http.post.mockResolvedValue(ok({}));
      http.get
        .mockResolvedValueOnce(ok<AllegroShipmentCommandResult>({ commandId: 'c1', status: 'IN_PROGRESS' }))
        .mockResolvedValueOnce(
          ok<AllegroShipmentCommandResult>({ commandId: 'c1', status: 'SUCCESS', shipmentId: 'allegro-ship-2' }),
        );

      const result = await adapter.generateLabel(makeCommand());

      expect(result.providerShipmentId).toBe('allegro-ship-2');
      expect(http.get).toHaveBeenCalledTimes(2);
    });

    it('throws a readable rejection when the create command resolves ERROR', async () => {
      http.post.mockResolvedValue(ok({}));
      http.get.mockResolvedValue(
        ok<AllegroShipmentCommandResult>({
          commandId: 'c1',
          status: 'ERROR',
          errors: [
            {
              code: 'ALLEGRO_ONE_OUT_OF_AREA',
              userMessage: 'Sender zip outside the Allegro One service area',
            },
          ],
        }),
      );

      await expect(adapter.generateLabel(makeCommand())).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'ALLEGRO_ONE_OUT_OF_AREA',
        message: expect.stringContaining('Sender zip outside the Allegro One service area'),
        providerDetails: expect.objectContaining({ errors: expect.any(Array) }),
      });
    });

    describe('when Allegro already knows the command id (COMMAND_EXISTS)', () => {
      const commandExists = (): AllegroApiException =>
        new AllegroApiException('exists', 400, '{"errors":[{"code":"COMMAND_EXISTS"}]}', CREATE_PATH, [
          { code: 'COMMAND_EXISTS', message: 'An order with the submitted ID already exists' },
        ]);
      const sentIds = (): string[] =>
        http.post.mock.calls.map((call) => (call[1] as { commandId: string }).commandId);

      it('resumes a command that already SUCCEEDED instead of buying a second label', async () => {
        http.post.mockRejectedValueOnce(commandExists());
        http.get.mockResolvedValue(
          ok<AllegroShipmentCommandResult>({
            commandId: 'c1',
            status: 'SUCCESS',
            shipmentId: 'allegro-ship-9',
          }),
        );

        const result = await adapter.generateLabel(makeCommand());

        expect(result.providerShipmentId).toBe('allegro-ship-9');
        expect(http.post).toHaveBeenCalledTimes(1);
      });

      it('retries under a NEW command id when the earlier command FAILED', async () => {
        http.post.mockRejectedValueOnce(commandExists()).mockResolvedValueOnce(ok({}));
        http.get
          .mockResolvedValueOnce(ok<AllegroShipmentCommandResult>({ commandId: 'c1', status: 'ERROR' }))
          .mockResolvedValueOnce(
            ok<AllegroShipmentCommandResult>({
              commandId: 'c2',
              status: 'SUCCESS',
              shipmentId: 'allegro-ship-2',
            }),
          );

        const result = await adapter.generateLabel(makeCommand());

        expect(result.providerShipmentId).toBe('allegro-ship-2');
        const ids = sentIds();
        expect(ids).toHaveLength(2);
        expect(ids[1]).not.toBe(ids[0]);
      });

      it('keeps waiting on a command that is still IN_PROGRESS without resubmitting', async () => {
        http.post.mockRejectedValueOnce(commandExists());
        http.get
          .mockResolvedValueOnce(ok<AllegroShipmentCommandResult>({ commandId: 'c1', status: 'IN_PROGRESS' }))
          .mockResolvedValueOnce(
            ok<AllegroShipmentCommandResult>({
              commandId: 'c1',
              status: 'SUCCESS',
              shipmentId: 'allegro-ship-3',
            }),
          );

        const result = await adapter.generateLabel(makeCommand());

        expect(result.providerShipmentId).toBe('allegro-ship-3');
        expect(http.post).toHaveBeenCalledTimes(1);
      });

      it('gives up with a readable rejection when every fresh id is also refused', async () => {
        http.post.mockRejectedValue(commandExists());
        http.get.mockResolvedValue(ok<AllegroShipmentCommandResult>({ commandId: 'c', status: 'ERROR' }));

        await expect(adapter.generateLabel(makeCommand())).rejects.toMatchObject({
          name: 'ShippingProviderRejectionException',
          providerCode: 'command.retries-exhausted',
        });
      });
    });

    it('throws AllegroShipmentPendingException when the poll budget exhausts while IN_PROGRESS', async () => {
      http.post.mockResolvedValue(ok({}));
      http.get.mockResolvedValue(ok<AllegroShipmentCommandResult>({ commandId: 'c1', status: 'IN_PROGRESS' }));

      await expect(adapter.generateLabel(makeCommand())).rejects.toBeInstanceOf(
        AllegroShipmentPendingException,
      );
      expect(http.get).toHaveBeenCalledTimes(3); // maxAttempts
    });

    it('rejects an unsupported shipping method without calling the API (#885)', async () => {
      await expect(
        adapter.generateLabel(makeCommand({ shippingMethod: 'air-freight' as ShippingMethod })),
      ).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'preflight.unsupported-method',
      });
      expect(http.post).not.toHaveBeenCalled();
    });

    it('wraps an Allegro 4xx API failure on create as api.http-400 (#885)', async () => {
      http.post.mockRejectedValue(
        new AllegroApiException('DELIVERY_METHOD_NOT_AVAILABLE', 400),
      );

      await expect(adapter.generateLabel(makeCommand())).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'api.http-400',
        message: expect.stringContaining('DELIVERY_METHOD_NOT_AVAILABLE'),
      });
    });

    it("carries Allegro's own message and code when the 4xx names them", async () => {
      http.post.mockRejectedValue(
        new AllegroApiException('Allegro API error (400): /shipment-management', 400, '{}', '/shipment-management', [
          {
            code: 'VALIDATION_ERROR',
            message: 'phone invalid',
            userMessage: 'Numer telefonu musi zawierać prefiks międzynarodowy',
          },
        ]),
      );

      await expect(adapter.generateLabel(makeCommand())).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerCode: 'VALIDATION_ERROR',
        message: expect.stringContaining('Numer telefonu musi zawierać prefiks międzynarodowy'),
      });
    });

    it('wraps an Allegro 5xx API failure on create as api.http-500 (#885)', async () => {
      http.post.mockRejectedValue(
        new AllegroApiException('Service Unavailable', 503),
      );

      await expect(adapter.generateLabel(makeCommand())).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'api.http-503',
      });
    });

    it('falls back to api.http-unknown when status is undefined (#885)', async () => {
      http.post.mockRejectedValue(new AllegroApiException('timeout'));

      await expect(adapter.generateLabel(makeCommand())).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'api.http-unknown',
      });
    });

    it('rejects (before any API call) when no provider deliveryMethodId was resolved (#885)', async () => {
      await expect(
        adapter.generateLabel(makeCommand({ deliveryMethodId: undefined })),
      ).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'preflight.missing-delivery-method-id',
      });
      expect(http.post).not.toHaveBeenCalled();
    });
  });

  describe('getTracking', () => {
    it('maps a carrier-waybill shipment to dispatched', async () => {
      http.get.mockResolvedValue(
        ok<AllegroShipmentResource>({
          id: 'allegro-ship-1',
          packages: [{ transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: '6800000001' }] }],
        }),
      );

      await expect(adapter.getTracking({ providerShipmentId: 'allegro-ship-1' })).resolves.toEqual({
        status: 'dispatched',
        scanned: false,
        providerStatus: 'waybill-assigned',
        trackingNumber: '6800000001',
        carrier: 'inpost',
      });
    });

    it('populates trackingNumber from transportingInfo.carrierWaybill (#838)', async () => {
      http.get.mockResolvedValue(
        ok<AllegroShipmentResource>({
          id: 'allegro-ship-2',
          packages: [{ transportingInfo: [{ carrierId: 'INPOST', carrierWaybill: 'NEW-WAYBILL' }] }],
        }),
      );
      const snapshot = await adapter.getTracking({ providerShipmentId: 'allegro-ship-2' });
      expect(snapshot.trackingNumber).toBe('NEW-WAYBILL');
    });

    it('populates carrier from transportingInfo.carrierId in canonical-form (#769)', async () => {
      http.get.mockResolvedValue(
        ok<AllegroShipmentResource>({
          id: 'allegro-ship-2b',
          packages: [{ transportingInfo: [{ carrierId: 'DPD', carrierWaybill: 'NEW-WAYBILL' }] }],
        }),
      );
      const snapshot = await adapter.getTracking({ providerShipmentId: 'allegro-ship-2b' });
      expect(snapshot.carrier).toBe('dpd');
    });

    it('leaves trackingNumber + carrier undefined when no carrier waybill has been assigned yet', async () => {
      http.get.mockResolvedValue(ok<AllegroShipmentResource>({ id: 'allegro-ship-3', packages: [{}] }));
      const snapshot = await adapter.getTracking({ providerShipmentId: 'allegro-ship-3' });
      expect(snapshot.trackingNumber).toBeUndefined();
      expect(snapshot.carrier).toBeUndefined();
    });

    it('maps a canceled shipment to cancelled', async () => {
      http.get.mockResolvedValue(
        ok<AllegroShipmentResource>({ id: 'allegro-ship-1', canceledDate: '2026-05-26T10:00:00Z' }),
      );

      await expect(
        adapter.getTracking({ providerShipmentId: 'allegro-ship-1' }),
      ).resolves.toMatchObject({ status: 'cancelled' });
    });

    it('maps a freshly-created shipment to generated', async () => {
      http.get.mockResolvedValue(ok<AllegroShipmentResource>({ id: 'allegro-ship-1', packages: [{}] }));

      await expect(
        adapter.getTracking({ providerShipmentId: 'allegro-ship-1' }),
      ).resolves.toMatchObject({ status: 'generated' });
    });
  });

  describe('cancelShipment', () => {
    it('posts a cancel command and resolves on SUCCESS', async () => {
      http.post.mockResolvedValue(ok({}));
      http.get.mockResolvedValue(ok<AllegroShipmentCommandResult>({ commandId: 'c1', status: 'SUCCESS' }));

      await expect(adapter.cancelShipment({ providerShipmentId: 'allegro-ship-1' })).resolves.toBeUndefined();
      expect(http.post).toHaveBeenCalledWith(
        CANCEL_PATH,
        expect.objectContaining({ input: { shipmentId: 'allegro-ship-1' } }),
      );
    });

    it('throws a typed rejection when the cancel command resolves ERROR (#885)', async () => {
      http.post.mockResolvedValue(ok({}));
      http.get.mockResolvedValue(
        ok<AllegroShipmentCommandResult>({
          commandId: 'c1',
          status: 'ERROR',
          errors: [{ code: 'SHIPMENT_ALREADY_DISPATCHED', message: 'Shipment already dispatched' }],
        }),
      );

      await expect(
        adapter.cancelShipment({ providerShipmentId: 'allegro-ship-1' }),
      ).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'SHIPMENT_ALREADY_DISPATCHED',
      });
    });
  });

  describe('generateProtocol', () => {
    it('is a dispatch protocol reader', () => {
      expect(isDispatchProtocolReader(adapter)).toBe(true);
    });

    it('POSTs every shipment id in one request and returns the PDF', async () => {
      const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
      http.postExpectingBinary.mockResolvedValue({
        data: pdf,
        contentType: 'application/octet-stream',
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });

      const result = await adapter.generateProtocol({ providerShipmentIds: ['s-1', 's-2'] });

      expect(http.postExpectingBinary).toHaveBeenCalledWith(
        '/shipment-management/protocol',
        { shipmentIds: ['s-1', 's-2'] },
        { headers: { Accept: 'application/octet-stream' } },
      );
      expect(result).toEqual({ contentType: 'application/pdf', body: pdf });
    });

    it('reports a carrier with no protocol (204) as not supported, not as a failure', async () => {
      http.postExpectingBinary.mockResolvedValue({
        data: new Uint8Array(),
        contentType: '',
        status: 204,
        headers: {},
      });

      await expect(adapter.generateProtocol({ providerShipmentIds: ['s-1'] })).rejects.toBeInstanceOf(
        DispatchProtocolNotSupportedException,
      );
    });

    it('refuses an empty batch before calling Allegro', async () => {
      await expect(adapter.generateProtocol({ providerShipmentIds: [] })).rejects.toBeInstanceOf(
        ShippingProviderRejectionException,
      );
      expect(http.postExpectingBinary).not.toHaveBeenCalled();
    });
  });

  describe('fetchLabel', () => {
    it('names a generic octet-stream PDF by its signature, so it is not saved as .bin', async () => {
      const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4
      http.postExpectingBinary.mockResolvedValue({
        data: pdf,
        contentType: 'application/octet-stream',
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });

      const result = await adapter.fetchLabel({ providerShipmentId: 'allegro-ship-1' });

      expect(result.contentType).toBe('application/pdf');
    });

    it('keeps a non-PDF octet stream (e.g. a ZPL label) as reported', async () => {
      const zpl = new Uint8Array([0x5e, 0x58, 0x41]); // ^XA
      http.postExpectingBinary.mockResolvedValue({
        data: zpl,
        contentType: 'application/octet-stream',
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });

      const result = await adapter.fetchLabel({ providerShipmentId: 'allegro-ship-1' });

      expect(result.contentType).toBe('application/octet-stream');
    });

    it('POSTs the label request with the shipment id + page size and returns the bytes', async () => {
      const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
      http.postExpectingBinary.mockResolvedValue({
        data: bytes,
        contentType: 'application/pdf',
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });

      const result = await adapter.fetchLabel({ providerShipmentId: 'allegro-ship-1' });

      expect(http.postExpectingBinary).toHaveBeenCalledWith(
        '/shipment-management/label',
        { shipmentIds: ['allegro-ship-1'], pageSize: 'A6' },
        { headers: { Accept: 'application/octet-stream' } },
      );
      expect(result).toEqual({ contentType: 'application/pdf', body: bytes });
    });

    it('passes a non-PDF content type through unchanged (ZPL per seller setting)', async () => {
      http.postExpectingBinary.mockResolvedValue({
        data: new Uint8Array([0x5e, 0x58, 0x41]), // ^XA (ZPL)
        contentType: 'application/zpl',
        status: 200,
        headers: { 'content-type': 'application/zpl' },
      });

      const result = await adapter.fetchLabel({ providerShipmentId: 'allegro-ship-1' });

      expect(result.contentType).toBe('application/zpl');
    });

    it('defaults to application/pdf only when the response carries no content type', async () => {
      http.postExpectingBinary.mockResolvedValue({
        data: new Uint8Array([1, 2]),
        contentType: '',
        status: 200,
        headers: {},
      });

      const result = await adapter.fetchLabel({ providerShipmentId: 'allegro-ship-1' });

      expect(result.contentType).toBe('application/pdf');
    });

    it('wraps an Allegro API failure into a typed ShippingProviderRejectionException', async () => {
      http.postExpectingBinary.mockRejectedValue(
        new AllegroApiException('Label not found', 404, 'body', 'url'),
      );

      await expect(
        adapter.fetchLabel({ providerShipmentId: 'allegro-ship-1' }),
      ).rejects.toMatchObject({
        name: 'ShippingProviderRejectionException',
        providerName: 'allegro',
        providerCode: 'api.http-404',
      });
    });
  });

  describe('courier pickup (#831)', () => {
    const SENDER_ADDRESS = {
      name: 'Sklep',
      email: 'sklep@sklep.pl',
      phone: '+48123123123',
      street: 'ul. Testowa 3',
      postalCode: '02-222',
      city: 'Warszawa',
      countryCode: 'PL',
    };
    const WINDOW = { date: '2026-12-15', from: '10:00', to: '14:00' };

    function bookInput(overrides: Partial<BookPickupInput> = {}): BookPickupInput {
      return {
        providerShipmentIds: ['s1', 's2'],
        parcels: { parcelCount: 2, totalWeightGrams: 2000 },
        readyDate: null,
        window: WINDOW,
        reference: 'ol_pickup_1',
        ...overrides,
      };
    }

    it('is a scheduler and a window proposer, but cannot cancel', () => {
      expect(isPickupScheduler(adapter)).toBe(true);
      expect(isPickupWindowProposer(adapter)).toBe(true);
      expect(isPickupCanceller(adapter)).toBe(false);
      // The command id comes from the reference, so core may resend a booking with no answer.
      expect(isBookingIdempotent(adapter)).toBe(true);
    });

    describe('listPickupWindows', () => {
      it('returns only the windows offered for every shipment, sorted', async () => {
        http.post.mockResolvedValue(
          ok([
            {
              proposals: [
                {
                  shipmentId: 's1',
                  pickupTimes: [
                    { date: '2026-12-16', minTime: '09:00', maxTime: '12:00' },
                    { date: '2026-12-15', minTime: '10:00', maxTime: '14:00' },
                    { date: '2026-12-15', minTime: '14:00', maxTime: '18:00' },
                  ],
                },
                {
                  shipmentId: 's2',
                  pickupTimes: [
                    { date: '2026-12-15', minTime: '10:00', maxTime: '14:00' },
                    { date: '2026-12-16', minTime: '09:00', maxTime: '12:00' },
                  ],
                },
              ],
            },
          ]),
        );

        const windows = await adapter.listPickupWindows({
          providerShipmentIds: ['s1', 's2'],
          parcels: { parcelCount: 2, totalWeightGrams: null },
          readyDate: '2026-12-15',
        });

        expect(windows).toEqual([
          { date: '2026-12-15', from: '10:00', to: '14:00' },
          { date: '2026-12-16', from: '09:00', to: '12:00' },
        ]);
        expect(http.post).toHaveBeenCalledWith(PROPOSALS_PATH, {
          shipmentIds: ['s1', 's2'],
          readyDate: '2026-12-15',
          address: SENDER_ADDRESS,
        });
      });

      it('returns nothing when one shipment has no proposals', async () => {
        http.post.mockResolvedValue(
          ok([
            {
              proposals: [
                { shipmentId: 's1', pickupTimes: [{ date: '2026-12-15', minTime: '10:00', maxTime: '14:00' }] },
              ],
            },
          ]),
        );

        await expect(
          adapter.listPickupWindows({
            providerShipmentIds: ['s1', 's2'],
            parcels: { parcelCount: 2, totalWeightGrams: null },
            readyDate: null,
          }),
        ).resolves.toEqual([]);
        expect(http.post.mock.calls[0]?.[1]).not.toHaveProperty('readyDate');
      });

      it('refuses before calling Allegro when the connection has no sender address', async () => {
        const bare = new AllegroDeliveryShippingAdapter('conn-allegro', http, {
          config: {},
        } as unknown as Connection);

        await expect(
          bare.listPickupWindows({
            providerShipmentIds: ['s1'],
            parcels: { parcelCount: 1, totalWeightGrams: null },
            readyDate: null,
          }),
        ).rejects.toMatchObject({ providerCode: 'preflight.missing-sender-address' });
        expect(http.post).not.toHaveBeenCalled();
      });

      it('maps an API failure to api.http-<status>', async () => {
        http.post.mockRejectedValue(new AllegroApiException('Bad', 400));

        await expect(
          adapter.listPickupWindows({
            providerShipmentIds: ['s1'],
            parcels: { parcelCount: 1, totalWeightGrams: null },
            readyDate: null,
          }),
        ).rejects.toMatchObject({ providerCode: 'api.http-400' });
      });
    });

    describe('bookPickup', () => {
      it('confirms on SUCCESS with the pickup ids and the requested window', async () => {
        http.post.mockResolvedValue(ok({}));
        http.get.mockResolvedValue(
          ok({ commandId: 'x', status: 'SUCCESS', pickupId: 'pk-1', carrierPickupId: 'AD123' }),
        );

        const snapshot = await adapter.bookPickup(bookInput());

        const commandId = (http.post.mock.calls[0]?.[1] as { commandId: string }).commandId;
        expect(http.post).toHaveBeenCalledWith(PICKUP_PATH, {
          commandId,
          input: {
            shipmentIds: ['s1', 's2'],
            pickupTime: { date: '2026-12-15', minTime: '10:00', maxTime: '14:00' },
            address: SENDER_ADDRESS,
          },
        });
        expect(http.get).toHaveBeenCalledWith(`${PICKUP_PATH}/${commandId}`);
        expect(snapshot).toEqual({
          status: 'confirmed',
          ref: { commandId, pickupId: 'pk-1' },
          carrierPickupReference: 'AD123',
          window: WINDOW,
          refusalReason: null,
        });
      });

      it('derives the same command id from the same reference', async () => {
        http.post.mockResolvedValue(ok({}));
        http.get.mockResolvedValue(ok({ commandId: 'x', status: 'SUCCESS' }));

        await adapter.bookPickup(bookInput());
        await adapter.bookPickup(bookInput());
        await adapter.bookPickup(bookInput({ reference: 'ol_pickup_2' }));

        const ids = http.post.mock.calls.map((c) => (c[1] as { commandId: string }).commandId);
        expect(ids[0]).toBe(ids[1]);
        expect(ids[2]).not.toBe(ids[0]);
      });

      it('follows the existing command on COMMAND_EXISTS instead of booking again', async () => {
        http.post.mockRejectedValue(
          new AllegroApiException('exists', 400, undefined, PICKUP_PATH, [{ code: 'COMMAND_EXISTS', message: 'exists' }]),
        );
        http.get.mockResolvedValue(
          ok({ commandId: 'x', status: 'SUCCESS', pickupId: 'pk-1', carrierPickupId: 'AD123' }),
        );

        const snapshot = await adapter.bookPickup(bookInput());

        expect(http.post).toHaveBeenCalledTimes(1);
        expect(snapshot.status).toBe('confirmed');
      });

      it('returns refused with the carrier message on ERROR', async () => {
        http.post.mockResolvedValue(ok({}));
        http.get.mockResolvedValue(
          ok({
            commandId: 'x',
            status: 'ERROR',
            errors: [{ code: 'PICKUP_NOT_AVAILABLE', userMessage: 'Kurier nie przyjedzie w tym terminie' }],
          }),
        );

        const snapshot = await adapter.bookPickup(bookInput());

        expect(snapshot).toMatchObject({
          status: 'refused',
          ref: { pickupId: null },
          refusalReason: 'Kurier nie przyjedzie w tym terminie',
        });
      });

      it('returns requested, not an exception, when the command is still running', async () => {
        http.post.mockResolvedValue(ok({}));
        http.get.mockResolvedValue(ok({ commandId: 'x', status: 'IN_PROGRESS' }));

        const snapshot = await adapter.bookPickup(bookInput());

        expect(http.get).toHaveBeenCalledTimes(3);
        expect(snapshot).toMatchObject({ status: 'requested', ref: { pickupId: null } });
        expect(snapshot.ref.commandId).toEqual(expect.any(String));
      });

      it('says a protocol comes for DPD and DHL only, and that it is not known without a carrier', () => {
        expect(adapter.issuesProtocolFor('dpd')).toBe(true);
        expect(adapter.issuesProtocolFor('dhl')).toBe(true);
        expect(adapter.issuesProtocolFor('inpost')).toBe(false);
        expect(adapter.issuesProtocolFor(null)).toBeNull();
      });

      it('takes a day-only booking for InPost alone', () => {
        expect(adapter.acceptsDayOnlyPickup('inpost')).toBe(true);
        expect(adapter.acceptsDayOnlyPickup('dpd')).toBe(false);
        expect(adapter.acceptsDayOnlyPickup(null)).toBe(false);
      });

      it('books the day alone when Allegro proposed no window (InPost)', async () => {
        http.post.mockResolvedValue(ok({}));
        http.get.mockResolvedValue(ok({ commandId: 'x', status: 'SUCCESS', pickupId: 'p-1' }));

        const snapshot = await adapter.bookPickup(bookInput({ window: null, readyDate: '2026-12-16' }));

        const body = http.post.mock.calls[0][1] as { input: { pickupTime: unknown } };
        expect(body.input.pickupTime).toEqual({ date: '2026-12-16' });
        expect(snapshot).toMatchObject({ status: 'confirmed', window: null });
      });

      it('refuses a booking with neither a window nor a day before calling Allegro', async () => {
        await expect(adapter.bookPickup(bookInput({ window: null, readyDate: null }))).rejects.toMatchObject({
          providerCode: 'preflight.pickup-window-required',
        });
        expect(http.post).not.toHaveBeenCalled();
      });

      it('maps a 5xx on submit to api.http-503', async () => {
        http.post.mockRejectedValue(new AllegroApiException('down', 503));

        await expect(adapter.bookPickup(bookInput())).rejects.toBeInstanceOf(
          ShippingProviderRejectionException,
        );
        await expect(adapter.bookPickup(bookInput())).rejects.toMatchObject({
          providerCode: 'api.http-503',
        });
      });
    });

    describe('getPickupStatus', () => {
      it('re-reads the command and maps SUCCESS', async () => {
        http.get.mockResolvedValue(
          ok({ commandId: 'cmd-1', status: 'SUCCESS', pickupId: 'pk-1', carrierPickupId: 'AD123' }),
        );

        const snapshot = await adapter.getPickupStatus({ ref: { commandId: 'cmd-1', pickupId: null } });

        expect(http.get).toHaveBeenCalledWith(`${PICKUP_PATH}/cmd-1`);
        expect(snapshot).toEqual({
          status: 'confirmed',
          ref: { commandId: 'cmd-1', pickupId: 'pk-1' },
          carrierPickupReference: 'AD123',
          window: null,
          refusalReason: null,
        });
      });

      it('maps IN_PROGRESS to requested and ERROR to refused', async () => {
        http.get.mockResolvedValueOnce(ok({ commandId: 'cmd-1', status: 'IN_PROGRESS' }));
        http.get.mockResolvedValueOnce(
          ok({ commandId: 'cmd-1', status: 'ERROR', errors: [{ message: 'no courier' }] }),
        );
        const ref = { commandId: 'cmd-1', pickupId: null };

        await expect(adapter.getPickupStatus({ ref })).resolves.toMatchObject({ status: 'requested' });
        await expect(adapter.getPickupStatus({ ref })).resolves.toMatchObject({
          status: 'refused',
          refusalReason: 'no courier',
        });
      });

      it('maps a read failure to api.http-<status>', async () => {
        http.get.mockRejectedValue(new AllegroApiException('nf', 404));

        await expect(
          adapter.getPickupStatus({ ref: { commandId: 'cmd-1', pickupId: null } }),
        ).rejects.toMatchObject({ providerCode: 'api.http-404' });
      });
    });
  });

  it('should say the courier comes to the sender address (#831)', () => {
    expect(adapter.pickupAddress()).toEqual({
      name: 'Sklep',
      street: 'ul. Testowa 3',
      postalCode: '02-222',
      city: 'Warszawa',
      countryCode: 'PL',
    });
  });
});

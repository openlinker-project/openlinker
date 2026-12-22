/**
 * DPD Shipping Adapter - courier pickup unit tests (#831)
 *
 * Mocks `IDpdPackageSoapClient` with replies shaped after the public
 * DPDPackageObjServices XSD (as the parser yields them). Nothing here was run
 * against the DPD demo host.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/adapters
 */
import {
  isPickupCanceller,
  isBookingIdempotent,
  isPickupScheduler,
  isPickupWindowProposer,
  ShippingProviderRejectionException,
  type BookPickupInput,
} from '@openlinker/core/shipping';
import { DpdNetworkException } from '../../../domain/exceptions/dpd-network.exception';
import type { DpdConnectionConfig } from '../../../domain/types/dpd-config.types';
import type { IDpdHttpClient } from '../../http/dpd-http-client.interface';
import type { IDpdPackageSoapClient } from '../../http/dpd-package-soap-client.interface';
import { packPickupId, unpackPickupId } from '../../mappers/dpd-pickup.mapper';
import { DpdShippingAdapter } from '../dpd-shipping.adapter';

function makeConfig(overrides: Partial<DpdConnectionConfig['senderAddress']> = {}): DpdConnectionConfig {
  return {
    environment: 'sandbox',
    payerFid: '1495',
    senderAddress: {
      company: 'Sklep ACME',
      address: 'Magazynowa 1',
      city: 'Warszawa',
      postalCode: '02-274',
      countryCode: 'PL',
      phone: '+48500600700',
      ...overrides,
    },
  };
}

const WINDOW = { date: '2026-12-15', from: '10:00', to: '14:00' };

function bookInput(overrides: Partial<BookPickupInput> = {}): BookPickupInput {
  return {
    providerShipmentIds: ['WB1', 'WB2'],
    parcels: { parcelCount: 2, totalWeightGrams: 3250 },
    readyDate: null,
    window: WINDOW,
    reference: 'ol_courierpickup_1',
    ...overrides,
  };
}

// 2026-12-15 is a Tuesday; 11:30 UTC = 12:30 in Warsaw (CET).
const NOW = new Date('2026-12-15T11:30:00Z');
const AVAILABILITY = {
  status: 'OK',
  ranges: [
    { offset: '360', range: '09:00-17:00' },
    { offset: '180', range: '11:00-14:00' },
    { offset: '180', range: '14:00-17:00' },
  ],
};

describe('DpdShippingAdapter courier pickup', () => {
  let pickupClient: jest.Mocked<IDpdPackageSoapClient>;
  let adapter: DpdShippingAdapter;

  function build(config = makeConfig(), now = NOW): DpdShippingAdapter {
    return new DpdShippingAdapter(
      { request: jest.fn() } as jest.Mocked<IDpdHttpClient>,
      config,
      { getEventsForWaybill: jest.fn() },
      pickupClient,
      () => now,
    );
  }

  beforeEach(() => {
    pickupClient = { getCourierOrderAvailability: jest.fn(), packagesPickupCall: jest.fn() };
    adapter = build();
  });

  it('should declare the window, scheduler and canceller capabilities', () => {
    expect(isPickupWindowProposer(adapter)).toBe(true);
    expect(isPickupScheduler(adapter)).toBe(true);
    expect(isPickupCanceller(adapter)).toBe(true);
  });

  describe('listPickupWindows', () => {
    it('should ask for the sender postcode as digits and map ranges to the requested day', async () => {
      pickupClient.getCourierOrderAvailability.mockResolvedValue(AVAILABILITY);

      const windows = await adapter.listPickupWindows({
        providerShipmentIds: ['WB1'],
        parcels: { parcelCount: 1, totalWeightGrams: 1000 },
        readyDate: '2026-12-16',
      });

      expect(pickupClient.getCourierOrderAvailability).toHaveBeenCalledWith({ countryCode: 'PL', zipCode: '02274' });
      expect(windows).toEqual([
        { date: '2026-12-16', from: '09:00', to: '17:00' },
        { date: '2026-12-16', from: '11:00', to: '14:00' },
        { date: '2026-12-16', from: '14:00', to: '17:00' },
      ]);
    });

    it('should drop today windows whose order cut-off (end minus offset minutes) has passed', async () => {
      pickupClient.getCourierOrderAvailability.mockResolvedValue(AVAILABILITY);

      // 12:30 Warsaw: 09-17 closes at 11:00, 11-14 at 11:00, 14-17 at 14:00.
      const windows = await adapter.listPickupWindows({
        providerShipmentIds: ['WB1'],
        parcels: { parcelCount: 1, totalWeightGrams: 1000 },
        readyDate: null,
      });

      expect(windows).toEqual([{ date: '2026-12-15', from: '14:00', to: '17:00' }]);
    });

    it('should roll the earliest day over to the next weekday when nothing is left today', async () => {
      pickupClient.getCourierOrderAvailability.mockResolvedValue(AVAILABILITY);
      // Friday 2026-12-18, 17:00 Warsaw: nothing left, Saturday and Sunday are skipped.
      adapter = build(makeConfig(), new Date('2026-12-18T16:00:00Z'));

      const windows = await adapter.listPickupWindows({
        providerShipmentIds: ['WB1'],
        parcels: { parcelCount: 1, totalWeightGrams: 1000 },
        readyDate: null,
      });

      expect(windows.map((w) => w.date)).toEqual(['2026-12-21', '2026-12-21', '2026-12-21']);
    });

    it('should return no windows when DPD has no ranges for the postcode', async () => {
      pickupClient.getCourierOrderAvailability.mockResolvedValue({ status: 'RANGE_NOT_FOUND' });

      await expect(
        adapter.listPickupWindows({
          providerShipmentIds: ['WB1'],
          parcels: { parcelCount: 1, totalWeightGrams: 1000 },
          readyDate: '2026-12-16',
        }),
      ).resolves.toEqual([]);
    });

    it('should refuse before the call when the sender postcode is missing', async () => {
      adapter = build(makeConfig({ postalCode: '' }));

      await expect(
        adapter.listPickupWindows({
          providerShipmentIds: ['WB1'],
          parcels: { parcelCount: 1, totalWeightGrams: 1000 },
          readyDate: null,
        }),
      ).rejects.toMatchObject({ providerCode: 'preflight.missing-sender-address' });
      expect(pickupClient.getCourierOrderAvailability).not.toHaveBeenCalled();
    });
  });

  describe('bookPickup', () => {
    it('should send the heaviest parcel, not the batch total, as the max parcel weight', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({
        orderNumber: '20261215124',
        checkSum: '-1',
        statusInfo: { status: 'OK' },
      });

      await adapter.bookPickup(
        bookInput({ parcels: { parcelCount: 34, totalWeightGrams: 34000, maxParcelWeightGrams: 1000 } }),
      );

      const sent = pickupClient.packagesPickupCall.mock.calls[0][0] as {
        pickupCallSimplifiedDetails: { packagesParams: { parcelMaxWeight: number; parcelsWeight: number } };
      };
      expect(sent.pickupCallSimplifiedDetails.packagesParams).toMatchObject({ parcelMaxWeight: 1, parcelsWeight: 34 });
    });

    it('should give the courier the phone the operator typed, and the sender phone without one', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({
        orderNumber: '20261215125',
        checkSum: '-1',
        statusInfo: { status: 'OK' },
      });
      type Sent = { pickupCallSimplifiedDetails: { pickupCustomer: { customerPhone: string }; pickupSender: { senderPhone: string } } };

      await adapter.bookPickup(bookInput({ contact: { phone: ' 600 100 200 ', note: null } }));
      await adapter.bookPickup(bookInput({ contact: { phone: '  ', note: null } }));

      const [typed, blank] = pickupClient.packagesPickupCall.mock.calls.map((c) => c[0] as Sent);
      expect(typed.pickupCallSimplifiedDetails.pickupCustomer.customerPhone).toBe('600 100 200');
      // The sender stays the account's own number; only the courier's contact changes.
      expect(typed.pickupCallSimplifiedDetails.pickupSender.senderPhone).toBe('+48500600700');
      expect(blank.pickupCallSimplifiedDetails.pickupCustomer.customerPhone).toBe('+48500600700');
    });

    it('should not claim a resend is safe: DPD has no client reference to dedupe on', () => {
      expect(isBookingIdempotent(adapter)).toBe(false);
    });

    it('should INSERT the window, sender and parcel summary and return a confirmed booking', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({
        orderNumber: '20261215123',
        checkSum: '-482913',
        statusInfo: { status: 'OK' },
      });

      const snapshot = await adapter.bookPickup(bookInput());

      expect(pickupClient.packagesPickupCall).toHaveBeenCalledWith({
        operationType: 'INSERT',
        orderType: 'DOMESTIC',
        pickupCallSimplifiedDetails: {
          packagesParams: {
            dox: false,
            doxCount: 0,
            pallet: false,
            palletsCount: 0,
            parcelMaxWeight: 3.25,
            parcelsCount: 2,
            parcelsWeight: 3.25,
            standardParcel: true,
          },
          pickupCustomer: {
            customerFullName: 'Sklep ACME',
            customerName: 'Sklep ACME',
            customerPhone: '+48500600700',
          },
          pickupPayer: { payerName: 'Sklep ACME', payerNumber: '1495' },
          pickupSender: {
            senderAddress: 'Magazynowa 1',
            senderCity: 'Warszawa',
            senderFullName: 'Sklep ACME',
            senderName: 'Sklep ACME',
            senderPhone: '+48500600700',
            senderPostalCode: '02274',
          },
        },
        pickupDate: '2026-12-15',
        pickupTimeFrom: '10:00',
        pickupTimeTo: '14:00',
        waybillsReady: true,
      });
      expect(snapshot).toEqual({
        status: 'confirmed',
        ref: { commandId: null, pickupId: '20261215123:-482913' },
        carrierPickupReference: '20261215123',
        window: WINDOW,
        refusalReason: null,
      });
    });

    it('should throw the carrier refusal with its first error code', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({
        orderNumber: '',
        statusInfo: {
          status: 'VALIDATION_ERROR',
          errorDetails: [{ code: 'INCORRECT_PICKUP_TIME', description: 'Courier unavailable', fields: 'pickupTimeFrom' }],
        },
      });

      const error = await adapter.bookPickup(bookInput()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ShippingProviderRejectionException);
      expect(error).toMatchObject({ providerName: 'dpd', providerCode: 'INCORRECT_PICKUP_TIME' });
      expect((error as Error).message).toContain('Courier unavailable (pickupTimeFrom)');
    });

    it('should report an in-doubt outcome, not a refusal, when DPD says it could not answer', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({ statusInfo: { status: 'SERVICE_UNAVAILABLE' } });

      await expect(adapter.bookPickup(bookInput())).rejects.toBeInstanceOf(DpdNetworkException);
    });

    it('should report an in-doubt outcome when OK carries no order number', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({ orderNumber: '0000', statusInfo: { status: 'OK' } });

      await expect(adapter.bookPickup(bookInput())).rejects.toBeInstanceOf(DpdNetworkException);
    });

    it('should refuse before the call when the sender phone is missing', async () => {
      adapter = build(makeConfig({ phone: undefined }));

      await expect(adapter.bookPickup(bookInput())).rejects.toMatchObject({
        providerCode: 'preflight.missing-sender-address',
        message: expect.stringContaining('phone'),
      });
      expect(pickupClient.packagesPickupCall).not.toHaveBeenCalled();
    });

    it('should refuse without a window or a known weight', async () => {
      await expect(adapter.bookPickup(bookInput({ window: null }))).rejects.toMatchObject({
        providerCode: 'preflight.pickup-window-required',
      });
      await expect(
        adapter.bookPickup(bookInput({ parcels: { parcelCount: 2, totalWeightGrams: null } })),
      ).rejects.toMatchObject({ providerCode: 'preflight.missing-dimensions-or-weight' });
      expect(pickupClient.packagesPickupCall).not.toHaveBeenCalled();
    });
  });

  describe('getPickupStatus', () => {
    it('should rebuild the confirmed booking from the stored ref', async () => {
      await expect(
        adapter.getPickupStatus({ ref: { commandId: null, pickupId: '20261215123:7' } }),
      ).resolves.toMatchObject({ status: 'confirmed', carrierPickupReference: '20261215123' });
    });
  });

  describe('cancelPickup', () => {
    it('should CANCEL with the order number and checksum from the ref', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({ statusInfo: { status: 'OK' } });

      await adapter.cancelPickup({ ref: { commandId: null, pickupId: '20261215123:-482913' } });

      expect(pickupClient.packagesPickupCall).toHaveBeenCalledWith({
        checkSum: '-482913',
        operationType: 'CANCEL',
        orderNumber: '20261215123',
      });
    });

    it('should surface the carrier refusal of a cancel', async () => {
      pickupClient.packagesPickupCall.mockResolvedValue({
        statusInfo: { status: 'NOT_FOUND', errorDetails: [{ description: 'Order already closed' }] },
      });

      await expect(
        adapter.cancelPickup({ ref: { commandId: null, pickupId: '20261215123:1' } }),
      ).rejects.toMatchObject({ providerCode: 'NOT_FOUND', message: expect.stringContaining('already closed') });
    });

    it('should refuse an unreadable ref before the call', async () => {
      await expect(adapter.cancelPickup({ ref: { commandId: null, pickupId: null } })).rejects.toMatchObject({
        providerCode: 'preflight.missing-pickup-id',
      });
      expect(pickupClient.packagesPickupCall).not.toHaveBeenCalled();
    });
  });

  describe('pickupId packing', () => {
    it('should round-trip order number and checksum, and accept a ref without checksum', () => {
      expect(unpackPickupId({ commandId: null, pickupId: packPickupId('123', '-9') })).toEqual({
        orderNumber: '123',
        checkSum: '-9',
      });
      expect(unpackPickupId({ commandId: null, pickupId: packPickupId('123', null) })).toEqual({
        orderNumber: '123',
        checkSum: null,
      });
      expect(() => unpackPickupId({ commandId: null, pickupId: '123:abc' })).toThrow(
        ShippingProviderRejectionException,
      );
    });
  });

  it('should say the courier comes to the sender address (#831)', () => {
    expect(build().pickupAddress()).toEqual({
      name: 'Sklep ACME',
      street: 'Magazynowa 1',
      postalCode: '02-274',
      city: 'Warszawa',
      countryCode: 'PL',
    });
    expect(build(makeConfig({ city: '' })).pickupAddress()).toBeNull();
  });
});

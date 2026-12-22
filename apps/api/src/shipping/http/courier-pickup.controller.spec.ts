/**
 * Courier Pickup Controller unit tests (#831)
 *
 * The error mapping is the contract the screen reads by `code` (ADR-081), and
 * the role gates decide who may book or call a courier off. Both are pinned
 * here; the handover list's range refusal is pinned beside them.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import {
  CourierPickupNotFoundException,
  InvalidPickupBatchException,
  PickupCancellationNotSupportedException,
  PickupRetryNotSafeException,
  PickupSchedulingNotSupportedException,
  ShipmentAlreadyInPickupException,
  ShippingProviderRejectionException,
  type ICourierHandoverService,
  type ICourierPickupService,
} from '@openlinker/core/shipping';
import type { IOrderRecordService } from '@openlinker/core/orders';

import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { CourierHandoverController } from './courier-handover.controller';
import { CourierPickupController } from './courier-pickup.controller';

function bodyOf(error: unknown): { status: number; code: unknown; params: unknown } {
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  const body = http.getResponse() as { code?: unknown; params?: unknown };
  return { status: http.getStatus(), code: body.code, params: body.params };
}

describe('CourierPickupController (#831)', () => {
  let service: jest.Mocked<ICourierPickupService>;
  let controller: CourierPickupController;

  beforeEach(() => {
    service = {
      describeCapabilities: jest.fn(),
      listWindows: jest.fn(),
      book: jest.fn(),
      refreshStatus: jest.fn(),
      retry: jest.fn(),
      cancel: jest.fn(),
      markMissed: jest.fn(),
      listPickups: jest.fn(),
      pollStatus: jest.fn(),
    } as unknown as jest.Mocked<ICourierPickupService>;
    controller = new CourierPickupController(service);
  });

  describe('error mapping', () => {
    it.each([
      [new ShipmentAlreadyInPickupException(['s1', 's2']), HttpStatus.CONFLICT, 'SHIPMENT_ALREADY_IN_PICKUP', { shipmentIds: 's1,s2' }],
      [new PickupCancellationNotSupportedException('conn-1'), HttpStatus.UNPROCESSABLE_ENTITY, 'PICKUP_CANCELLATION_UNSUPPORTED', { connectionId: 'conn-1' }],
      [new PickupSchedulingNotSupportedException('conn-1'), HttpStatus.UNPROCESSABLE_ENTITY, 'PICKUP_SCHEDULING_UNSUPPORTED', { connectionId: 'conn-1' }],
      [new InvalidPickupBatchException('mixed carriers'), HttpStatus.BAD_REQUEST, 'PICKUP_BATCH_INVALID', { reason: 'mixed carriers' }],
      [new CourierPickupNotFoundException('pk-1'), HttpStatus.NOT_FOUND, 'COURIER_PICKUP_NOT_FOUND', { pickupId: 'pk-1' }],
      [new PickupRetryNotSafeException('pk-1', 'conn-1'), HttpStatus.CONFLICT, 'PICKUP_RETRY_UNSAFE', { pickupId: 'pk-1', connectionId: 'conn-1' }],
      [new ShippingProviderRejectionException('dpd', 'pickup.window', 'no courier'), HttpStatus.BAD_GATEWAY, 'SHIPPING_PROVIDER_REJECTED', { provider: 'dpd', providerCode: 'pickup.window' }],
    ])('should map %p to its coded status', async (thrown, status, code, params) => {
      service.retry.mockRejectedValue(thrown);

      const error = await controller.retry('pk-1').catch((e: unknown) => e);

      expect(bodyOf(error)).toEqual({ status, code, params });
    });

    it('should map a refusal on every route, not only one', async () => {
      const conflict = new ShipmentAlreadyInPickupException(['s1']);
      service.book.mockRejectedValue(conflict);
      service.cancel.mockRejectedValue(new PickupCancellationNotSupportedException('conn-1'));
      service.listWindows.mockRejectedValue(new InvalidPickupBatchException('empty'));

      const user = { id: 'u-1' } as Parameters<CourierPickupController['book']>[1];
      const booked = await controller
        .book({ connectionId: 'conn-1', shipmentIds: ['s1'] } as Parameters<CourierPickupController['book']>[0], user)
        .catch((e: unknown) => e);
      const cancelled = await controller.cancel('pk-1').catch((e: unknown) => e);
      const windows = await controller
        .windows({ connectionId: 'conn-1', shipmentIds: [] } as Parameters<CourierPickupController['windows']>[0])
        .catch((e: unknown) => e);

      expect(bodyOf(booked).code).toBe('SHIPMENT_ALREADY_IN_PICKUP');
      expect(bodyOf(cancelled).code).toBe('PICKUP_CANCELLATION_UNSUPPORTED');
      expect(bodyOf(windows).code).toBe('PICKUP_BATCH_INVALID');
    });

    it('should let an unexpected error through for the global filter', async () => {
      const unexpected = new Error('boom');
      service.refreshStatus.mockRejectedValue(unexpected);

      await expect(controller.refresh('pk-1')).rejects.toBe(unexpected);
    });
  });

  describe('role gates', () => {
    const proto = CourierPickupController.prototype as unknown as Record<string, object>;
    const roles = (route: string): unknown => Reflect.getMetadata(ROLES_KEY, proto[route]);

    it.each(['windows', 'book', 'refresh', 'retry', 'cancel', 'missed'])(
      'should keep %s to the roles that may act on shipments, never a viewer',
      (route) => {
        expect(roles(route)).toEqual(['admin', 'operator']);
      },
    );

    it.each(['capabilities', 'list'])('should let a viewer read %s', (route) => {
      expect(roles(route)).toEqual(['admin', 'operator', 'viewer']);
    });
  });
});

describe('CourierHandoverController list range (#831)', () => {
  const controller = new CourierHandoverController(
    { listHandovers: jest.fn().mockResolvedValue([]) } as unknown as ICourierHandoverService,
    { findByIds: jest.fn() } as unknown as IOrderRecordService,
  );

  it.each([
    ['an end before the start', '2026-12-10T00:00:00Z', '2026-12-09T00:00:00Z'],
    ['a range too wide', '2026-01-01T00:00:00Z', '2026-12-01T00:00:00Z'],
  ])('should refuse %s with a coded error the screen can read', async (_label, since, until) => {
    const error = await controller.list({ connectionId: 'conn-1', since, until }).catch((e: unknown) => e);

    const body = bodyOf(error);
    expect(body.status).toBe(HttpStatus.BAD_REQUEST);
    expect(body.code).toBe('COURIER_HANDOVER_RANGE_INVALID');
    expect(body.params).toEqual({ maxDays: expect.any(Number) });
  });
});

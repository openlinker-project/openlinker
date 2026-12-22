/**
 * Shipment Repository — Unit Tests
 *
 * Mocks the TypeORM repository; no Docker. Verifies CRUD, append-only
 * order multiplicity, active-shipment lookup, ID-format invariant
 * (`ol_shipment_*`), partial-patch update semantics, and not-found
 * exception handling.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/repositories
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  In,
  IsNull,
  MoreThan,
  Not,
  type Repository,
  type UpdateResult,
} from 'typeorm';

import { WAYBILL_RELAY_MAX_FAILURES } from '../../../domain/types/waybill-relay-failure.types';
import { ShipmentNotFoundException } from '../../../domain/exceptions/shipment-not-found.exception';
import { TerminalShipmentStatusValues } from '../../../domain/types/shipment-status.types';
import { ShipmentOrmEntity } from '../entities/shipment.orm-entity';
import { ShipmentRepository } from './shipment.repository';

describe('ShipmentRepository', () => {
  let repository: ShipmentRepository;
  let ormRepository: jest.Mocked<Repository<ShipmentOrmEntity>>;

  const now = new Date('2026-05-19T10:00:00Z');

  const buildOrm = (overrides: Partial<ShipmentOrmEntity> = {}): ShipmentOrmEntity => ({
    id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    connectionId: '00000000-0000-0000-0000-000000000001',
    direction: 'outbound',
    shippingMethod: 'paczkomat',
    deliveryIntent: 'pickup_point',
    status: 'draft',
    providerShipmentId: null,
    paczkomatId: 'POZ08A',
    sourceDeliveryMethodId: null,
    trackingNumber: null,
    carrier: null,
    labelPdfRef: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    voidInDoubtAt: null,
    parcelTemplate: null,
    parcelLengthMm: null,
    parcelWidthMm: null,
    parcelHeightMm: null,
    parcelWeightGrams: null,
    serviceCode: null,
    codAmount: null,
    codCurrency: null,
    errorMessage: null,
    providerCode: null,
    providerFieldErrors: null,
    waybillRelayedAt: null,
    reservationConsumedAt: null,
    createdAt: now,
    updatedAt: now,
    fulfillmentWorkId: null,
    // #2073 waybill-relay failure history — a fresh row has none.
    waybillRelayFailureCount: 0,
    waybillRelayFirstFailedAt: null,
    waybillRelayLastFailedAt: null,
    waybillRelayLastFailureReason: null,
    waybillRelayLastFailureConnectionId: null,
    // #3506 delivered-relay tracking — a fresh row has none.
    deliveredRelayedAt: null,
    deliveredRelayFailureCount: 0,
    deliveredRelayLastFailureAt: null,
    // #4467 - an ordinary label.
    labelReason: null,
    replacesShipmentId: null,
    supersededAt: null,
    ...overrides,
  });

  const buildUpdateResult = (affected: number): UpdateResult =>
    ({ affected, raw: [], generatedMaps: [] }) as UpdateResult;

  beforeEach(async () => {
    const mockOrmRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      findAndCount: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      // #2073 — `releaseWaybillRelay` is raw parameterized SQL (the increment
      // and the COALESCE are expressions the object form cannot carry).
      query: jest.fn(),
    } as unknown as jest.Mocked<Repository<ShipmentOrmEntity>>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ShipmentRepository,
        {
          provide: getRepositoryToken(ShipmentOrmEntity),
          useValue: mockOrmRepo,
        },
      ],
    }).compile();

    repository = module.get<ShipmentRepository>(ShipmentRepository);
    ormRepository = module.get(getRepositoryToken(ShipmentOrmEntity));
  });

  describe('create', () => {
    it('should persist a draft shipment with an ol_shipment_* identifier', async () => {
      ormRepository.save.mockImplementation((entity) =>
        Promise.resolve(entity as ShipmentOrmEntity),
      );

      const result = await repository.create({
        orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        connectionId: '00000000-0000-0000-0000-000000000001',
        shippingMethod: 'paczkomat',
        paczkomatId: 'POZ08A',
      });

      expect(result.id).toMatch(/^ol_shipment_[a-f0-9]{32}$/);
      expect(result.status).toBe('draft');
      expect(result.shippingMethod).toBe('paczkomat');
      expect(result.paczkomatId).toBe('POZ08A');
      expect(result.providerShipmentId).toBeNull();
      expect(result.trackingNumber).toBeNull();
      expect(result.labelPdfRef).toBeNull();
      expect(result.dispatchedAt).toBeNull();
      expect(result.deliveredAt).toBeNull();
      expect(result.cancelledAt).toBeNull();
      expect(result.failedAt).toBeNull();
      expect(result.errorMessage).toBeNull();
      expect(ormRepository.save).toHaveBeenCalledTimes(1);
    });

    it('should default paczkomatId to null for a kurier shipment', async () => {
      ormRepository.save.mockImplementation((entity) =>
        Promise.resolve(entity as ShipmentOrmEntity),
      );

      const result = await repository.create({
        orderId: 'ol_order_x',
        connectionId: '00000000-0000-0000-0000-000000000001',
        shippingMethod: 'kurier',
      });

      expect(result.shippingMethod).toBe('kurier');
      expect(result.paczkomatId).toBeNull();
    });

    it('should support the branch-1 atomic-terminal mode (#834) — initialStatus + terminal timestamps + trackingNumber at create time', async () => {
      ormRepository.save.mockImplementation((entity) =>
        Promise.resolve(entity as ShipmentOrmEntity),
      );
      const deliveredAt = new Date('2026-05-28T12:00:00.000Z');

      const result = await repository.create({
        orderId: 'ol_order_b1',
        connectionId: '00000000-0000-0000-0000-000000000001',
        shippingMethod: 'omp',
        initialStatus: 'delivered',
        trackingNumber: 'PS-TRK-9',
        deliveredAt,
      });

      expect(result.status).toBe('delivered');
      expect(result.providerShipmentId).toBeNull();
      expect(result.trackingNumber).toBe('PS-TRK-9');
      expect(result.deliveredAt).toEqual(deliveredAt);
      expect(result.dispatchedAt).toBeNull();
      expect(result.cancelledAt).toBeNull();
    });
  });

  describe('findById', () => {
    it('should return the domain entity when the row exists', async () => {
      ormRepository.findOne.mockResolvedValue(buildOrm());

      const result = await repository.findById('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');

      expect(result).not.toBeNull();
      expect(result?.id).toBe('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      expect(ormRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
      });
    });

    it('should return null when the row does not exist', async () => {
      ormRepository.findOne.mockResolvedValue(null);

      const result = await repository.findById('ol_shipment_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz');

      expect(result).toBeNull();
    });
  });

  describe('findByFulfillmentWorkIds', () => {
    it('should short-circuit an empty ask without issuing a query', async () => {
      // `IN ()` is a Postgres syntax error rather than an empty set, so the
      // absence of the round trip is the assertion, not a nicety.
      const result = await repository.findByFulfillmentWorkIds([], 'outbound');

      expect(result).toEqual([]);
      expect(ormRepository.find).not.toHaveBeenCalled();
    });

    it('should filter by the requested direction as well as the work ids', async () => {
      // Since #2373 a return label shares this table and may name the same
      // work; an unscoped read would let it answer "this parcel shipped".
      ormRepository.find.mockResolvedValue([]);

      await repository.findByFulfillmentWorkIds(['w1', 'w2'], 'outbound');

      expect(ormRepository.find).toHaveBeenCalledWith({
        where: { fulfillmentWorkId: In(['w1', 'w2']), direction: 'outbound' },
        order: { createdAt: 'ASC' },
      });
    });

    it('should map every matching row to a domain shipment', async () => {
      ormRepository.find.mockResolvedValue([
        buildOrm({ id: 'ol_shipment_1', fulfillmentWorkId: 'w1' }),
        buildOrm({ id: 'ol_shipment_2', fulfillmentWorkId: 'w2' }),
      ]);

      const result = await repository.findByFulfillmentWorkIds(['w1', 'w2'], 'outbound');

      expect(result.map((shipment) => shipment.fulfillmentWorkId)).toEqual(['w1', 'w2']);
    });
  });

  describe('findByOrderId', () => {
    it('should return an empty array when the order has no shipments', async () => {
      ormRepository.find.mockResolvedValue([]);

      const result = await repository.findByOrderId('ol_order_none', 'outbound');

      expect(result).toEqual([]);
    });

    it('should return a single shipment when there is only one', async () => {
      ormRepository.find.mockResolvedValue([buildOrm()]);

      const result = await repository.findByOrderId('ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'outbound');

      expect(result).toHaveLength(1);
      expect(ormRepository.find).toHaveBeenCalledWith({
        where: { orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', direction: 'outbound' },
        order: { createdAt: 'ASC' },
      });
    });

    it('should return multiple shipments preserving the cancel + re-issue ordering (ASC by createdAt)', async () => {
      const earlier = new Date('2026-05-19T09:00:00Z');
      const later = new Date('2026-05-19T11:00:00Z');
      const cancelled = buildOrm({
        id: 'ol_shipment_11111111111111111111111111111111',
        status: 'cancelled',
        cancelledAt: earlier,
        createdAt: earlier,
        updatedAt: earlier,
      });
      const reissued = buildOrm({
        id: 'ol_shipment_22222222222222222222222222222222',
        status: 'draft',
        paczkomatId: 'POZ12B',
        createdAt: later,
        updatedAt: later,
      });
      ormRepository.find.mockResolvedValue([cancelled, reissued]);

      const result = await repository.findByOrderId('ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'outbound');

      expect(result).toHaveLength(2);
      expect(result[0]?.status).toBe('cancelled');
      expect(result[0]?.paczkomatId).toBe('POZ08A');
      expect(result[1]?.status).toBe('draft');
      expect(result[1]?.paczkomatId).toBe('POZ12B');
    });
  });

  describe('direction (#2373)', () => {
    it('should default an unstated direction to outbound on create', async () => {
      ormRepository.save.mockImplementation((e) => Promise.resolve(e as ShipmentOrmEntity));

      const result = await repository.create({
        orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        connectionId: '00000000-0000-0000-0000-000000000001',
        shippingMethod: 'kurier',
      });

      // The ONE application-side default — the DB column carries none, so this
      // is what keeps every pre-#2373 caller byte-for-byte unchanged.
      expect(result.direction).toBe('outbound');
    });

    it('should persist an explicitly requested return direction', async () => {
      ormRepository.save.mockImplementation((e) => Promise.resolve(e as ShipmentOrmEntity));

      const result = await repository.create({
        orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        connectionId: '00000000-0000-0000-0000-000000000001',
        direction: 'return',
        shippingMethod: 'kurier',
      });

      expect(result.direction).toBe('return');
    });

    it('should apply the direction filter on findMany, and omit it when unset', async () => {
      ormRepository.findAndCount.mockResolvedValue([[buildOrm()], 1]);

      await repository.findMany({ direction: 'return' }, { limit: 10, offset: 0 });
      expect(ormRepository.findAndCount.mock.calls[0][0]?.where).toMatchObject({
        direction: 'return',
      });

      await repository.findMany({}, { limit: 10, offset: 0 });
      // Deliberately absent rather than defaulted: the operator-facing
      // `/shipments` list must show both cohorts unless asked otherwise.
      expect(ormRepository.findAndCount.mock.calls[1][0]?.where).not.toHaveProperty('direction');
    });
  });

  describe('findActiveByOrderId', () => {
    it('should query with the terminal-status and superseded filters and most-recent ordering, then return the row', async () => {
      ormRepository.find.mockResolvedValue([buildOrm({ status: 'generated' })]);

      const result = await repository.findActiveByOrderId(
        'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        'outbound',
      );

      expect(result?.status).toBe('generated');
      // Pin the full query shape — both the WHERE clause (orderId + status
      // filter that excludes every terminal value + no superseded label) and
      // the ordering. A regression that drops a filter would change the WHERE
      // shape and fail this assertion.
      expect(ormRepository.find).toHaveBeenCalledWith({
        where: {
          orderId: 'ol_order_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          direction: 'outbound',
          status: Not(In([...TerminalShipmentStatusValues])),
          supersededAt: IsNull(),
        },
        order: { createdAt: 'DESC' },
      });
    });

    it('should prefer the label the channel knows over a newer second parcel (#4467)', async () => {
      ormRepository.find.mockResolvedValue([
        buildOrm({ id: 'ol_shipment_second', labelReason: 'second-parcel' }),
        buildOrm({ id: 'ol_shipment_first' }),
      ]);

      const result = await repository.findActiveByOrderId('ol_order_1', 'outbound');

      expect(result?.id).toBe('ol_shipment_first');
    });

    it('should fall back to a second parcel when it is the only live label (#4467)', async () => {
      ormRepository.find.mockResolvedValue([
        buildOrm({ id: 'ol_shipment_second', labelReason: 'second-parcel' }),
      ]);

      const result = await repository.findActiveByOrderId('ol_order_1', 'outbound');

      expect(result?.id).toBe('ol_shipment_second');
    });

    it('should return null when the query returns no rows (no shipments, or every shipment terminal)', async () => {
      ormRepository.find.mockResolvedValue([]);

      const result = await repository.findActiveByOrderId('ol_order_none', 'outbound');

      expect(result).toBeNull();
    });
  });

  describe('findByProviderShipmentId', () => {
    it('should return the domain entity when found', async () => {
      ormRepository.findOne.mockResolvedValue(buildOrm({ providerShipmentId: 'INPOST-123' }));

      const result = await repository.findByProviderShipmentId('INPOST-123');

      expect(result?.providerShipmentId).toBe('INPOST-123');
    });

    it('should return null when not found', async () => {
      ormRepository.findOne.mockResolvedValue(null);

      const result = await repository.findByProviderShipmentId('UNKNOWN');

      expect(result).toBeNull();
    });
  });

  describe('findBranchOneByOrderAndConnection (#834)', () => {
    it('should match the partial-unique-index predicate', async () => {
      ormRepository.findOne.mockResolvedValue(
        buildOrm({ providerShipmentId: null, shippingMethod: 'omp', status: 'dispatched' }),
      );

      const result = await repository.findBranchOneByOrderAndConnection(
        'ol_order_b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1',
        '00000000-0000-0000-0000-000000000001',
        'outbound',
      );

      expect(result?.providerShipmentId).toBeNull();
      const args = ormRepository.findOne.mock.calls[0][0];
      expect(args.where).toMatchObject({
        orderId: 'ol_order_b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1',
        connectionId: '00000000-0000-0000-0000-000000000001',
        // #2373: `direction` is part of the widened partial-unique index KEY,
        // so the lookup must carry it or it would match a sibling row the
        // index deliberately permits.
        direction: 'outbound',
      });
      // providerShipmentId is filtered via TypeORM's IsNull() — verify the
      // type-of marker rather than asserting the raw shape.
      const where = args.where as { providerShipmentId: unknown };
      expect(where.providerShipmentId).toBeDefined();
    });

    it('should return null when no branch-1 row exists', async () => {
      ormRepository.findOne.mockResolvedValue(null);

      const result = await repository.findBranchOneByOrderAndConnection(
        'ol_order_none',
        '00000000-0000-0000-0000-000000000001',
        'outbound',
      );

      expect(result).toBeNull();
    });
  });

  describe('update', () => {
    it('should apply a partial patch and return the refreshed entity', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));
      const generatedAt = new Date('2026-05-19T10:30:00Z');
      ormRepository.findOne.mockResolvedValue(
        buildOrm({
          status: 'generated',
          providerShipmentId: 'INPOST-123',
          trackingNumber: 'TRK456',
          labelPdfRef: 'https://example/label.pdf',
          updatedAt: generatedAt,
        }),
      );

      const result = await repository.update('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
        status: 'generated',
        providerShipmentId: 'INPOST-123',
        trackingNumber: 'TRK456',
        labelPdfRef: 'https://example/label.pdf',
      });

      expect(result.status).toBe('generated');
      expect(result.providerShipmentId).toBe('INPOST-123');
      expect(result.trackingNumber).toBe('TRK456');
      expect(result.labelPdfRef).toBe('https://example/label.pdf');
      // Unspecified fields untouched.
      expect(result.dispatchedAt).toBeNull();
      expect(result.deliveredAt).toBeNull();
      // Only the patched fields hit the ORM update call.
      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        {
          status: 'generated',
          providerShipmentId: 'INPOST-123',
          trackingNumber: 'TRK456',
          labelPdfRef: 'https://example/label.pdf',
        },
      );
    });

    it('should write the carrier service and the COD columns, and read the COD back as a decimal string (#4337)', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));
      ormRepository.findOne.mockResolvedValue(
        buildOrm({ serviceCode: 'inpost_locker_standard', codAmount: '39.99', codCurrency: 'PLN' }),
      );

      const result = await repository.update('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
        serviceCode: 'inpost_locker_standard',
        cod: { amount: '39.99', currency: 'PLN' },
      });

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        { serviceCode: 'inpost_locker_standard', codAmount: '39.99', codCurrency: 'PLN' },
      );
      expect(result.serviceCode).toBe('inpost_locker_standard');
      expect(result.cod).toEqual({ amount: '39.99', currency: 'PLN' });
    });

    it('should clear the COD columns on an explicit null and read a row without them as no COD', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));
      ormRepository.findOne.mockResolvedValue(buildOrm({}));

      const result = await repository.update('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
        cod: null,
      });

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        { codAmount: null, codCurrency: null },
      );
      expect(result.cod).toBeNull();
      expect(result.serviceCode).toBeNull();
    });

    it('should write the carrier field errors and read them back (#4462)', async () => {
      const fieldErrors = { 'custom_attributes.target_point': ['does_not_exist'] };
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));
      ormRepository.findOne.mockResolvedValue(
        buildOrm({ status: 'failed', providerFieldErrors: fieldErrors }),
      );

      const result = await repository.update('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
        status: 'failed',
        providerFieldErrors: fieldErrors,
      });

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        { status: 'failed', providerFieldErrors: fieldErrors },
      );
      expect(result.providerFieldErrors).toEqual(fieldErrors);
    });

    it('should allow clearing errorMessage via explicit null', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));
      ormRepository.findOne.mockResolvedValue(buildOrm({ errorMessage: null }));

      await repository.update('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
        errorMessage: null,
      });

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        { errorMessage: null },
      );
    });

    it('should throw ShipmentNotFoundException when no row matches', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(0));

      await expect(
        repository.update('ol_shipment_missing', { status: 'failed' }),
      ).rejects.toBeInstanceOf(ShipmentNotFoundException);
    });

    it('should throw ShipmentNotFoundException when the row was deleted between update and read', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));
      ormRepository.findOne.mockResolvedValue(null);

      await expect(
        repository.update('ol_shipment_raced', { status: 'failed' }),
      ).rejects.toBeInstanceOf(ShipmentNotFoundException);
    });
  });

  describe('reservation-consume claim (#2347)', () => {
    const ID = 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const at = new Date('2026-08-26T10:00:00Z');

    it('should claim conditionally on the marker still being NULL', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));

      const won = await repository.claimReservationConsume(ID, at);

      expect(won).toBe(true);
      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: ID, reservationConsumedAt: IsNull() },
        { reservationConsumedAt: at },
      );
    });

    it('should report the claim lost when another caller already holds it', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(0));

      await expect(repository.claimReservationConsume(ID, at)).resolves.toBe(false);
    });

    it('should report the claim lost when affected is undefined', async () => {
      // node-postgres returns `[rows, affectedCount]`, and an `undefined`
      // affected count coercing to a truthy claim is the silent double-consume
      // shape. `?? 0` is what keeps that from happening.
      ormRepository.update.mockResolvedValue({
        raw: [],
        generatedMaps: [],
      } as unknown as UpdateResult);

      await expect(repository.claimReservationConsume(ID, at)).resolves.toBe(false);
    });

    it('should read candidates by the shipped statuses and a NULL marker, oldest first', async () => {
      // Frontier-as-query: no offset, because a consumed shipment leaves the
      // set. `createdAt ASC` so the longest-outstanding row is examined first
      // and a failing tail cannot starve it.
      ormRepository.find.mockResolvedValue([buildOrm({ status: 'dispatched' })]);

      const result = await repository.listDispatchedAwaitingReservationConsume(50);

      expect(result).toHaveLength(1);
      expect(ormRepository.find).toHaveBeenCalledWith({
        where: {
          direction: 'outbound',
          status: In(['dispatched', 'in-transit', 'delivered']),
          reservationConsumedAt: IsNull(),
        },
        order: { createdAt: 'ASC' },
        take: 50,
      });
    });

    it('should never offer an inbound return label as a consume candidate', async () => {
      // #2347 was written when every row here was a seller-to-buyer dispatch.
      // #2373 put return labels in the same table and they reach the very
      // statuses this predicate selects on, so without the direction arm an
      // arriving return would close the order's holds — "the goods left the
      // building", concluded from a parcel coming back. Asserted separately
      // from the shape test above so the reason survives a future edit to it.
      ormRepository.find.mockResolvedValue([]);

      await repository.listDispatchedAwaitingReservationConsume(50);

      expect(ormRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ direction: 'outbound' }),
        }),
      );
    });
  });

  describe('waybill-relay claim (#1947)', () => {
    const ID = 'ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const at = new Date('2026-05-19T11:00:00Z');

    it('should claim conditionally on the marker still being NULL', async () => {
      // The `IsNull()` predicate in the WHERE is what makes this atomic under two
      // concurrent triggers (status-sync poll + carrier webhook): exactly one
      // UPDATE can affect the row.
      ormRepository.update.mockResolvedValue(buildUpdateResult(1));

      const won = await repository.claimWaybillRelay(ID, at);

      expect(won).toBe(true);
      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: ID, waybillRelayedAt: IsNull() },
        { waybillRelayedAt: at },
      );
    });

    it('should report the claim lost when another caller already holds it', async () => {
      ormRepository.update.mockResolvedValue(buildUpdateResult(0));

      await expect(repository.claimWaybillRelay(ID, at)).resolves.toBe(false);
    });

    it('should release the claim and record the failure in ONE statement', async () => {
      // #2073. The point of the assertion is the *conjunction*: the release and
      // the count must not be separable, or a future edit could drop one and
      // leave a permanently-failing relay invisible again.
      ormRepository.query.mockResolvedValue([]);
      const failedAt = new Date('2026-05-19T11:00:00Z');

      await repository.releaseWaybillRelay(ID, {
        reason: 'rejected',
        connectionId: '00000000-0000-0000-0000-0000000000aa',
        failedAt,
      });

      expect(ormRepository.query).toHaveBeenCalledTimes(1);
      const [sql, params] = ormRepository.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('"waybillRelayedAt" = NULL');
      expect(sql).toContain('"waybillRelayFailureCount" = "waybillRelayFailureCount" + 1');
      // COALESCE, not assignment: `firstFailedAt` marks the start of the run.
      expect(sql).toContain('COALESCE("waybillRelayFirstFailedAt", $2)');
      expect(params).toEqual([ID, failedAt, 'rejected', '00000000-0000-0000-0000-0000000000aa']);
    });

    it('should count the failure but keep the claim when the relay is given up on (#3506)', async () => {
      ormRepository.query.mockResolvedValue([]);
      const failedAt = new Date('2026-10-05T11:00:00Z');

      await repository.giveUpWaybillRelay(ID, {
        reason: 'rejected',
        connectionId: '00000000-0000-0000-0000-0000000000aa',
        failedAt,
      });

      const [sql, params] = ormRepository.query.mock.calls[0] as [string, unknown[]];
      // The whole point: the claim stays taken, so no later tick re-drives it.
      expect(sql).not.toContain('"waybillRelayedAt"');
      expect(sql).toContain('"waybillRelayFailureCount" = "waybillRelayFailureCount" + 1');
      expect(params).toEqual([ID, failedAt, 'rejected', '00000000-0000-0000-0000-0000000000aa']);
    });

    it('should reopen only a claim whose failure count reached the give-up bound (#4464)', async () => {
      ormRepository.query.mockResolvedValue([[], 1]);

      await expect(repository.reopenGivenUpWaybillRelay(ID)).resolves.toBe(true);

      const [sql, params] = ormRepository.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('SET "waybillRelayedAt" = NULL');
      expect(sql).toContain('"waybillRelayedAt" IS NOT NULL');
      expect(sql).toContain('"waybillRelayFailureCount" >= $2');
      expect(params).toEqual([ID, WAYBILL_RELAY_MAX_FAILURES]);
    });

    it('should not reopen a claim taken after its last failure (#4464)', async () => {
      // An operator retry IN FLIGHT holds a claim at the bound (the reopen does
      // not reset the count). Only a give-up stamps a failure after its own
      // claim, so the predicate tells the finished claim from the live one.
      ormRepository.query.mockResolvedValue([[], 0]);

      await expect(repository.reopenGivenUpWaybillRelay(ID)).resolves.toBe(false);

      const [sql] = ormRepository.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('"waybillRelayLastFailedAt" >= "waybillRelayedAt"');
    });

    it('should clear the failure history only when a run is in progress', async () => {
      // Guarded on `> 0`, so a relay that has never failed writes nothing.
      ormRepository.update.mockResolvedValue(buildUpdateResult(0));

      await repository.clearWaybillRelayFailures(ID);

      expect(ormRepository.update).toHaveBeenCalledWith(
        { id: ID, waybillRelayFailureCount: MoreThan(0) },
        {
          waybillRelayFailureCount: 0,
          waybillRelayFirstFailedAt: null,
          waybillRelayLastFailedAt: null,
          waybillRelayLastFailureReason: null,
          waybillRelayLastFailureConnectionId: null,
        },
      );
    });
  });

  describe('mapper round-trip', () => {
    it('should preserve every field including nullables', async () => {
      const fullyPopulated = buildOrm({
        providerShipmentId: 'INPOST-999',
        trackingNumber: 'TRK-X',
        carrier: 'inpost',
        labelPdfRef: 'https://example/label.pdf',
        sourceDeliveryMethodId: 'allegro-courier',
        dispatchedAt: new Date('2026-05-20T08:00:00Z'),
        deliveredAt: new Date('2026-05-21T15:00:00Z'),
        cancelledAt: null,
        failedAt: null,
        errorMessage: null,
        providerCode: 'preflight.missing-parcel-template',
        // Non-null so the round-trip proves the marker is actually carried,
        // rather than passing on a `null === null` coincidence (#2347).
        reservationConsumedAt: new Date('2026-05-21T16:00:00Z'),
        fulfillmentWorkId: 'ol_fulfillmentwork_aaaaaaaaaaaaaaaaaaaaaaaa',
        // Non-null for the same reason as `reservationConsumedAt` above: a
        // `null === null` round trip would pass against a mapper that dropped
        // the projection entirely (#2073).
        waybillRelayFailureCount: 4,
        waybillRelayFirstFailedAt: new Date('2026-05-21T10:00:00Z'),
        waybillRelayLastFailedAt: new Date('2026-05-21T15:00:00Z'),
        waybillRelayLastFailureReason: 'adapter-unresolved',
        waybillRelayLastFailureConnectionId: '00000000-0000-0000-0000-0000000000aa',
        // Non-null for the same reason again: the delivered-relay state (#3506)
        // is three columns that must all reach the value object.
        deliveredRelayedAt: new Date('2026-05-21T17:00:00Z'),
        deliveredRelayFailureCount: 2,
        deliveredRelayLastFailureAt: new Date('2026-05-21T16:30:00Z'),
        status: 'delivered',
      });
      ormRepository.findOne.mockResolvedValue(fullyPopulated);

      const domain = await repository.findById('ol_shipment_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');

      expect(domain).toEqual({
        id: fullyPopulated.id,
        orderId: fullyPopulated.orderId,
        connectionId: fullyPopulated.connectionId,
        shippingMethod: fullyPopulated.shippingMethod,
        deliveryIntent: fullyPopulated.deliveryIntent,
        status: fullyPopulated.status,
        providerShipmentId: fullyPopulated.providerShipmentId,
        paczkomatId: fullyPopulated.paczkomatId,
        sourceDeliveryMethodId: fullyPopulated.sourceDeliveryMethodId,
        trackingNumber: fullyPopulated.trackingNumber,
        carrier: fullyPopulated.carrier,
        labelPdfRef: fullyPopulated.labelPdfRef,
        dispatchedAt: fullyPopulated.dispatchedAt,
        deliveredAt: fullyPopulated.deliveredAt,
        cancelledAt: fullyPopulated.cancelledAt,
        failedAt: fullyPopulated.failedAt,
        errorMessage: fullyPopulated.errorMessage,
        providerCode: fullyPopulated.providerCode,
        providerFieldErrors: null,
        waybillRelayedAt: fullyPopulated.waybillRelayedAt,
        direction: fullyPopulated.direction,
        reservationConsumedAt: fullyPopulated.reservationConsumedAt,
        fulfillmentWorkId: fullyPopulated.fulfillmentWorkId,
        // Nothing recorded for these on a plain row: all four read as absent.
        voidInDoubtAt: null,
        parcel: null,
        serviceCode: null,
        cod: null,
        labelReason: null,
        replacesShipmentId: null,
        supersededAt: null,
        // The five columns collapse into ONE value object; `null` is the single
        // representation of healthy, so a caller tests one thing.
        waybillRelayFailure: {
          count: 4,
          firstFailedAt: fullyPopulated.waybillRelayFirstFailedAt,
          lastFailedAt: fullyPopulated.waybillRelayLastFailedAt,
          reason: 'adapter-unresolved',
          connectionId: '00000000-0000-0000-0000-0000000000aa',
        },
        deliveredRelay: {
          relayedAt: fullyPopulated.deliveredRelayedAt,
          failureCount: 2,
          lastFailureAt: fullyPopulated.deliveredRelayLastFailureAt,
        },
        createdAt: fullyPopulated.createdAt,
        updatedAt: fullyPopulated.updatedAt,
      });
    });
  });
});

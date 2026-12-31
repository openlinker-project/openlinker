/**
 * Shipment Repository
 *
 * TypeORM implementation of `ShipmentRepositoryPort`. Handles all ORM ↔
 * domain mapping privately; callers receive domain `Shipment` entities
 * only. Generates the `ol_shipment_*` internal id via `formatInternalId`
 * at create-time (no `IdentifierMappingService` call — `Shipment` is not
 * cross-platform-mapped).
 *
 * Throws `ShipmentNotFoundException` from `update()` when no row matches.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/repositories
 * @implements {ShipmentRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  type FindOptionsWhere,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThan,
  MoreThanOrEqual,
  Not,
  Raw,
  Repository,
} from 'typeorm';

import { formatInternalId } from '@openlinker/core/identifier-mapping';
import { displayStatusParams, shipmentDisplayKindSql } from '@openlinker/core/orders';

import { WAYBILL_RELAY_MAX_FAILURES } from '../../../domain/types/waybill-relay-failure.types';
import { Shipment } from '../../../domain/entities/shipment.entity';
import {
  toShipmentParcelRecord,
  type ShipmentParcelRecord,
} from '../../../domain/types/shipment-parcel-record.types';
import type { ShipmentCod } from '../../../domain/types/shipment-cod.types';
import type { ShipmentParcel } from '../../../domain/types/shipment-parcel.types';
import { ShipmentNotFoundException } from '../../../domain/exceptions/shipment-not-found.exception';
import type { ShipmentRepositoryPort } from '../../../domain/ports/shipment-repository.port';
import {
  ReservationConsumeCandidateStatusValues,
  SHIPMENT_STATUS,
  TerminalShipmentStatusValues,
} from '../../../domain/types/shipment-status.types';
import {
  ShipmentViewValues,
  type PaginatedShipments,
  type ShipmentFilters,
  type ShipmentPagination,
  type ShipmentView,
} from '../../../domain/types/shipment-query.types';
import type { ShipmentDirection } from '../../../domain/types/shipment-direction.types';
import { isShipmentLabelReason } from '../../../domain/types/shipment-label-reason.types';
import type {
  DeliveredRelayState,
  FindDeliveredRelayPendingOptions,
} from '../../../domain/types/delivered-relay.types';
import {
  readWaybillRelayFailureReason,
  type RecordWaybillRelayFailureInput,
  type WaybillRelayFailure,
} from '../../../domain/types/waybill-relay-failure.types';
import type {
  CreateShipmentInput,
  UpdateShipmentInput,
} from '../../../domain/types/shipment.types';
import { ShipmentOrmEntity } from '../entities/shipment.orm-entity';

/** {@link ShipmentView} of a row, from the same status its badge shows. */
const shipmentViewSql = (row: string): string => `(CASE ${shipmentDisplayKindSql(row)}
  WHEN 'hold' THEN 'held' WHEN 'bad' THEN 'failed' WHEN 'done' THEN 'delivered' WHEN 'off' THEN 'cancelled'
  ELSE ${row}."status" END)`;

@Injectable()
export class ShipmentRepository implements ShipmentRepositoryPort {
  constructor(
    @InjectRepository(ShipmentOrmEntity)
    private readonly repository: Repository<ShipmentOrmEntity>,
  ) {}

  async create(input: CreateShipmentInput): Promise<Shipment> {
    const entity = this.buildOrmEntity(input);
    const saved = await this.repository.save(entity);
    return this.toDomain(saved);
  }

  async findMany(
    filters: ShipmentFilters,
    pagination: ShipmentPagination,
  ): Promise<PaginatedShipments> {
    const where = this.buildWhere(filters);
    const [entities, total] = await this.repository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: pagination.offset,
      take: pagination.limit,
    });
    return { items: entities.map((entity) => this.toDomain(entity)), total };
  }

  async count(filters: ShipmentFilters): Promise<number> {
    return this.repository.count({ where: this.buildWhere(filters) });
  }

  async countByView(filters: ShipmentFilters): Promise<Record<ShipmentView, number>> {
    const rows = await this.repository
      .createQueryBuilder('shipment')
      .select(shipmentViewSql('"shipment"'), 'view')
      .addSelect('COUNT(*)', 'count')
      .where(this.buildWhere(filters))
      .groupBy('1')
      .setParameters(displayStatusParams(new Date()))
      .getRawMany<{ view: ShipmentView; count: string }>();
    const counts = Object.fromEntries(ShipmentViewValues.map((view) => [view, 0]));
    for (const row of rows) counts[row.view] = Number(row.count);
    return counts as Record<ShipmentView, number>;
  }

  async listConnectionIds(): Promise<string[]> {
    const rows = await this.repository
      .createQueryBuilder('shipment')
      .select('DISTINCT shipment.connectionId', 'connectionId')
      .getRawMany<{ connectionId: string }>();
    return rows.map((row) => row.connectionId);
  }

  async findById(id: string): Promise<Shipment | null> {
    const entity = await this.repository.findOne({ where: { id } });
    return entity ? this.toDomain(entity) : null;
  }

  async findByIds(ids: readonly string[]): Promise<Shipment[]> {
    if (ids.length === 0) return [];
    const entities = await this.repository.find({ where: { id: In([...ids]) } });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findByOrderId(
    orderId: string,
    direction: ShipmentDirection,
  ): Promise<readonly Shipment[]> {
    const entities = await this.repository.find({
      where: { orderId, direction },
      order: { createdAt: 'ASC' },
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findActiveByOrderId(
    orderId: string,
    direction: ShipmentDirection,
  ): Promise<Shipment | null> {
    // #4467: a superseded label no longer counts for the order, and a second
    // parcel is never the order's label while a label the channel knows is live.
    // An order has a handful of rows, so the preference is applied here.
    const entities = await this.repository.find({
      where: {
        orderId,
        direction,
        status: Not(In([...TerminalShipmentStatusValues])),
        supersededAt: IsNull(),
      },
      order: { createdAt: 'DESC' },
    });
    const entity = entities.find((e) => e.labelReason !== 'second-parcel') ?? entities[0];
    return entity ? this.toDomain(entity) : null;
  }

  async findByFulfillmentWorkIds(
    workIds: readonly string[],
    direction: ShipmentDirection,
  ): Promise<readonly Shipment[]> {
    // `IN ()` is a Postgres syntax error, not an empty set — and an empty ask
    // has an answer that needs no round trip.
    if (workIds.length === 0) return [];

    const entities = await this.repository.find({
      where: { fulfillmentWorkId: In([...workIds]), direction },
      order: { createdAt: 'ASC' },
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findByOrderIds(
    orderIds: readonly string[],
    direction: ShipmentDirection,
  ): Promise<readonly Shipment[]> {
    if (orderIds.length === 0) return [];
    const entities = await this.repository.find({
      where: { orderId: In([...orderIds]), direction },
      order: { createdAt: 'ASC' },
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findByProviderShipmentId(providerShipmentId: string): Promise<Shipment | null> {
    const entity = await this.repository.findOne({ where: { providerShipmentId } });
    return entity ? this.toDomain(entity) : null;
  }

  async findBranchOneByOrderAndConnection(
    orderId: string,
    connectionId: string,
    direction: ShipmentDirection,
  ): Promise<Shipment | null> {
    // Matches the partial-unique index `UQ_shipments_branch_one_per_order_conn`
    // key-for-key — including `direction`, which #2373 added to its KEY columns
    // — so the lookup hits exactly the row the index protects against: at most
    // one row by construction. Dropping `direction` here would match a sibling
    // row the index deliberately permits.
    const entity = await this.repository.findOne({
      where: {
        orderId,
        connectionId,
        direction,
        providerShipmentId: IsNull(),
      },
    });
    return entity ? this.toDomain(entity) : null;
  }

  async update(id: string, patch: UpdateShipmentInput): Promise<Shipment> {
    const result = await this.repository.update({ id }, this.buildUpdatePayload(patch));
    if (result.affected === 0) {
      throw new ShipmentNotFoundException(id);
    }
    const refreshed = await this.repository.findOne({ where: { id } });
    if (!refreshed) {
      // Defensive — the row was deleted between the update and the read.
      // Treat as not-found so callers see one consistent failure mode.
      throw new ShipmentNotFoundException(id);
    }
    return this.toDomain(refreshed);
  }

  async claimWaybillRelay(id: string, at: Date): Promise<boolean> {
    // Conditional write — `IsNull()` in the WHERE is what makes this atomic
    // under two concurrent triggers (poll + carrier webhook). Exactly one
    // UPDATE can affect a row.
    const result = await this.repository.update(
      { id, waybillRelayedAt: IsNull() },
      { waybillRelayedAt: at },
    );
    return (result.affected ?? 0) > 0;
  }

  async claimFulfillmentWorkLink(id: string, fulfillmentWorkId: string): Promise<boolean> {
    // Conditional write — `IsNull()` in the WHERE is what makes this atomic
    // under two concurrent observers (a dispatch and the branch-1 status poll).
    // Exactly one UPDATE can affect a row; an application-side null check would
    // enforce nothing at READ COMMITTED.
    const result = await this.repository.update(
      { id, fulfillmentWorkId: IsNull() },
      { fulfillmentWorkId },
    );
    return (result.affected ?? 0) > 0;
  }

  async listDispatchedAwaitingReservationConsume(limit: number): Promise<readonly Shipment[]> {
    // Frontier-as-query: the predicate IS the cursor (see the port docblock).
    // `createdAt ASC` so the longest-outstanding shipment is examined first.
    const entities = await this.repository.find({
      where: {
        // Outbound only. #2347 was written when every row in this table was a
        // seller-to-buyer dispatch; #2373 put return labels in the same table,
        // and they reach the very statuses this predicate selects on. An
        // inbound parcel arriving would otherwise become a consume candidate
        // and close the order's holds — concluding "the goods left the
        // building" from one coming back.
        direction: 'outbound',
        status: In([...ReservationConsumeCandidateStatusValues]),
        reservationConsumedAt: IsNull(),
      },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  async claimReservationConsume(id: string, at: Date): Promise<boolean> {
    // Conditional write — `IsNull()` in the WHERE is what makes this atomic:
    // exactly one UPDATE can affect the row. `?? 0` matters, not style: an
    // `undefined` affected count coercing to a truthy claim is the silent
    // double-consume shape.
    const result = await this.repository.update(
      { id, reservationConsumedAt: IsNull() },
      { reservationConsumedAt: at },
    );
    return (result.affected ?? 0) > 0;
  }

  async releaseWaybillRelay(
    id: string,
    failure: RecordWaybillRelayFailureInput,
  ): Promise<void> {
    // Unconditional: only the claim holder calls this, and re-releasing an
    // already-NULL row is harmless.
    //
    // The release and the failure record are ONE statement (#2073), so a
    // release that does not count is not expressible.
    //
    // Raw parameterized SQL rather than the object form of `update()`, because
    // the increment and the COALESCE are expressions that form cannot carry —
    // the same shape, and for the same reason, as the `webhook_auth_rejections`
    // rolling counter (#1814). Values are bound, never interpolated.
    //
    // `firstFailedAt` is COALESCE'd so it marks the start of the CURRENT run
    // rather than being overwritten on every attempt, which is what lets an
    // operator see how long a relay has been stuck. `updatedAt` is bumped
    // explicitly: a raw statement does not fire `@UpdateDateColumn`, and the
    // `repository.update()` call this replaces did bump it.
    await this.repository.query(
      `UPDATE "shipments"
          SET "waybillRelayedAt" = NULL,
              "waybillRelayFailureCount" = "waybillRelayFailureCount" + 1,
              "waybillRelayFirstFailedAt" = COALESCE("waybillRelayFirstFailedAt", $2),
              "waybillRelayLastFailedAt" = $2,
              "waybillRelayLastFailureReason" = $3,
              "waybillRelayLastFailureConnectionId" = $4,
              "updatedAt" = now()
        WHERE "id" = $1`,
      [id, failure.failedAt, failure.reason, failure.connectionId],
    );
  }

  async giveUpWaybillRelay(id: string, failure: RecordWaybillRelayFailureInput): Promise<void> {
    // `releaseWaybillRelay`'s statement without the release: the claim stays
    // taken, so no later tick re-drives the relay.
    await this.repository.query(
      `UPDATE "shipments"
          SET "waybillRelayFailureCount" = "waybillRelayFailureCount" + 1,
              "waybillRelayFirstFailedAt" = COALESCE("waybillRelayFirstFailedAt", $2),
              "waybillRelayLastFailedAt" = $2,
              "waybillRelayLastFailureReason" = $3,
              "waybillRelayLastFailureConnectionId" = $4,
              "updatedAt" = now()
        WHERE "id" = $1`,
      [id, failure.failedAt, failure.reason, failure.connectionId],
    );
  }

  async reopenGivenUpWaybillRelay(id: string): Promise<boolean> {
    // The give-up bound, not `> 0`: the claim does not reset the count, so a
    // relay IN FLIGHT after earlier failures, or a success whose best-effort
    // reset did not land, is also "claimed with failures". Reopening either
    // would release the claim and send the number twice (#1947).
    // The bound alone is not enough either: the reopen leaves the count at the
    // bound, so an operator retry still IN FLIGHT also reads "claimed, count at
    // the bound". Only a give-up stamps a failure after its own claim; a live
    // relay or a success holds a claim newer than its last failure.
    const result = (await this.repository.query(
      `UPDATE "shipments"
          SET "waybillRelayedAt" = NULL,
              "updatedAt" = now()
        WHERE "id" = $1
          AND "waybillRelayedAt" IS NOT NULL
          AND "waybillRelayFailureCount" >= $2
          AND "waybillRelayLastFailedAt" >= "waybillRelayedAt"`,
      [id, WAYBILL_RELAY_MAX_FAILURES],
    )) as [unknown, number];
    return result[1] > 0;
  }

  async clearWaybillRelayFailures(id: string): Promise<void> {
    // Guarded on `> 0` so the healthy case - every relay that has never failed
    // - matches zero rows and writes nothing. Idempotent either way.
    await this.repository.update(
      { id, waybillRelayFailureCount: MoreThan(0) },
      {
        waybillRelayFailureCount: 0,
        waybillRelayFirstFailedAt: null,
        waybillRelayLastFailedAt: null,
        waybillRelayLastFailureReason: null,
        waybillRelayLastFailureConnectionId: null,
      },
    );
  }

  async findDeliveredRelayPending(
    connectionId: string,
    options: FindDeliveredRelayPendingOptions,
  ): Promise<readonly Shipment[]> {
    // Query builder rather than `find`: the age bound is a COALESCE and the
    // back-off is an OR, neither of which the object form can carry. The OR is
    // bracketed on purpose — `AND` binds tighter than `OR`. Values are bound.
    const entities = await this.repository
      .createQueryBuilder('shipment')
      .where('shipment.connectionId = :connectionId', { connectionId })
      // Outbound only: a return label is not a delivery to the buyer (#2373).
      .andWhere('shipment.direction = :direction', { direction: 'outbound' })
      .andWhere('shipment.status = :status', { status: 'delivered' })
      // Provider-backed rows only, exactly the set the status scan polls:
      // branch-1 projection rows (no provider id) belong to
      // `FulfillmentStatusSyncService`, which owns their relays.
      .andWhere('shipment.providerShipmentId IS NOT NULL')
      .andWhere('shipment.deliveredRelayedAt IS NULL')
      .andWhere('shipment.deliveredRelayFailureCount < :maxFailures', {
        maxFailures: options.maxFailures,
      })
      .andWhere('COALESCE(shipment.deliveredAt, shipment.createdAt) >= :deliveredSince', {
        deliveredSince: options.deliveredSince,
      })
      .andWhere(
        '(shipment.deliveredRelayLastFailureAt IS NULL OR shipment.deliveredRelayLastFailureAt < :lastFailureBefore)',
        { lastFailureBefore: options.lastFailureBefore },
      )
      .orderBy('shipment.createdAt', 'ASC')
      .take(options.limit)
      .getMany();
    return entities.map((entity) => this.toDomain(entity));
  }

  async markDeliveredRelayed(id: string, at: Date): Promise<boolean> {
    const result = await this.repository.update(
      { id, deliveredRelayedAt: IsNull() },
      { deliveredRelayedAt: at },
    );
    return (result.affected ?? 0) > 0;
  }

  async recordDeliveredRelayFailure(id: string, at: Date): Promise<number> {
    // The increment is an expression, so the query builder rather than the
    // object form of `update()`; `RETURNING` hands back the post-increment count
    // so the caller can tell the attempt that exhausted the bound.
    const result = await this.repository
      .createQueryBuilder()
      .update(ShipmentOrmEntity)
      .set({
        deliveredRelayFailureCount: () => '"deliveredRelayFailureCount" + 1',
        deliveredRelayLastFailureAt: at,
      })
      .where('id = :id', { id })
      .andWhere('"deliveredRelayedAt" IS NULL')
      .returning(['deliveredRelayFailureCount'])
      .execute();
    const rows = result.raw as ReadonlyArray<{ deliveredRelayFailureCount?: unknown }>;
    const count = rows[0]?.deliveredRelayFailureCount;
    return typeof count === 'number' && Number.isFinite(count) ? count : 0;
  }

  private buildOrmEntity(input: CreateShipmentInput): ShipmentOrmEntity {
    const entity = new ShipmentOrmEntity();
    entity.id = formatInternalId('Shipment');
    entity.orderId = input.orderId;
    entity.connectionId = input.connectionId;
    // The ONE application-side default for `direction` (#2373). The DB column
    // carries none, so an insert that bypasses this builder fails loudly
    // rather than silently acquiring a cohort.
    entity.direction = input.direction ?? 'outbound';
    entity.shippingMethod = input.shippingMethod;
    entity.deliveryIntent = input.deliveryIntent ?? null;
    // Atomic-terminal mode (#834): when `initialStatus` is supplied (the
    // branch-1 projection path), the row is born at its correct status +
    // terminal timestamps + tracking number. Default `'draft'` preserves
    // the dispatch path's two-step `create(draft) → update(generated)` flow.
    entity.status = input.initialStatus ?? 'draft';
    entity.providerShipmentId = null;
    entity.paczkomatId = input.paczkomatId ?? null;
    entity.sourceDeliveryMethodId = input.sourceDeliveryMethodId ?? null;
    Object.assign(entity, this.parcelColumns(input.parcel));
    entity.serviceCode = null;
    Object.assign(entity, this.codColumns(input.cod));
    entity.trackingNumber = input.trackingNumber ?? null;
    entity.labelPdfRef = null;
    entity.dispatchedAt = input.dispatchedAt ?? null;
    entity.deliveredAt = input.deliveredAt ?? null;
    entity.cancelledAt = input.cancelledAt ?? null;
    entity.failedAt = null;
    entity.errorMessage = null;
    entity.carrier = null;
    entity.providerCode = null;
    entity.providerFieldErrors = null;
    // Unclaimed at birth (#1947) — even on the atomic-terminal branch-1 path,
    // which is born with a `trackingNumber` but has told no source yet.
    entity.waybillRelayedAt = null;
    // Unclaimed at birth (#2347) — even a branch-1 row born terminal has not had
    // its order's reservations consumed yet; the sweep is what does that.
    entity.reservationConsumedAt = null;
    // Work linkage (#2402). Written HERE and only here: `create` persists a
    // fully-populated entity, so omitting this line would not fail to compile —
    // `save` would simply write NULL on every row, silently. That is why the
    // spec asserts the PERSISTED value rather than the call argument.
    entity.fulfillmentWorkId = input.fulfillmentWorkId ?? null;
    // #4467: assigned explicitly for the same reason as `fulfillmentWorkId` -
    // a fully-populated `save` would otherwise write NULL with no complaint.
    entity.labelReason = input.labelReason ?? null;
    entity.replacesShipmentId = input.replacesShipmentId ?? null;
    entity.supersededAt = null;
    // No relay failures at birth (#2073). The count is assigned EXPLICITLY
    // rather than left to the column default: `save` on a fully-populated
    // entity would otherwise emit `DEFAULT` for it, making the insert depend on
    // a default that a `synchronize`-built schema takes from the decorator and
    // a migration-built one from the DDL (`docs/lessons.md`, out-of-band-UPDATE
    // entry, trap 2). Assigning here means the insert depends on neither.
    entity.waybillRelayFailureCount = 0;
    entity.waybillRelayFirstFailedAt = null;
    entity.waybillRelayLastFailedAt = null;
    entity.waybillRelayLastFailureReason = null;
    entity.waybillRelayLastFailureConnectionId = null;
    // Nothing relayed at birth (#3506). A branch-1 row born `delivered` keeps
    // NULL too: it carries no provider id, and the re-drive pass — like the
    // scan it follows — only ever reads provider-backed rows (branch-1 is
    // `FulfillmentStatusSyncService`'s, disjoint by branch). The count is
    // explicit for the same reason as the waybill count above.
    entity.deliveredRelayedAt = null;
    entity.deliveredRelayFailureCount = 0;
    entity.deliveredRelayLastFailureAt = null;
    return entity;
  }

  private buildWhere(filters: ShipmentFilters): FindOptionsWhere<ShipmentOrmEntity> {
    const where: FindOptionsWhere<ShipmentOrmEntity> = {};
    /** Predicates over the whole row, given its alias. */
    const onRow: ((row: string) => string)[] = [];
    if (filters.orderId !== undefined) where.orderId = filters.orderId;
    if (filters.direction !== undefined) where.direction = filters.direction;
    // `statuses` (multi-status IN) takes precedence over `status` when both
    // are set (#838 — see ShipmentFilters jsdoc).
    if (filters.statuses !== undefined && filters.statuses.length > 0) {
      where.status = In([...filters.statuses]);
    } else if (filters.status !== undefined) {
      where.status = filters.status;
    }
    if (filters.connectionId !== undefined) where.connectionId = filters.connectionId;
    if (filters.shippingMethod !== undefined) where.shippingMethod = filters.shippingMethod;
    if (filters.hasTracking !== undefined) {
      where.trackingNumber = filters.hasTracking ? Not(IsNull()) : IsNull();
    }
    // #3528 — exact match, unlike `hasTracking`'s presence test. A tracking
    // number is an opaque carrier-issued code; nobody types a partial one and
    // gets a useful answer, so this is `=`, never `LIKE`.
    if (filters.trackingNumber !== undefined) {
      where.trackingNumber = filters.trackingNumber;
    }
    if (filters.hasProviderShipmentId !== undefined) {
      where.providerShipmentId = filters.hasProviderShipmentId ? Not(IsNull()) : IsNull();
    }
    // #2073. A numeric floor, never a "stuck" boolean — the repository is not
    // where the policy of which number means stuck belongs.
    if (filters.waybillRelayFailureCountAtLeast !== undefined) {
      where.waybillRelayFailureCount = MoreThanOrEqual(filters.waybillRelayFailureCountAtLeast);
    }
    if (filters.awaitingHandover === true) {
      // Narrows the caller's own status and direction filters, never replaces them:
      // `status=delivered&awaitingHandover=true` is empty, not the waiting parcels.
      const waiting = [SHIPMENT_STATUS.Generated, SHIPMENT_STATUS.Dispatched];
      const asked: readonly string[] | null =
        filters.statuses !== undefined && filters.statuses.length > 0
          ? filters.statuses
          : filters.status !== undefined
            ? [filters.status]
            : null;
      const outboundAsked = filters.direction === undefined || filters.direction === 'outbound';
      where.direction = 'outbound';
      where.status = In(outboundAsked ? waiting.filter((s) => asked === null || asked.includes(s)) : []);
      where.providerShipmentId = Not(IsNull());
      where.supersededAt = IsNull();
      onRow.push(
        (row) =>
          `NOT EXISTS (SELECT 1 FROM "courier_handover_shipments" h WHERE h."shipmentId" = ${row}."id")`,
        // A label its order stops must not go out (#4664); `handOver` refuses it too.
        (row) => `(${row}."status" = 'dispatched' OR ${shipmentDisplayKindSql(row)} = 'todo')`,
      );
    }
    if (filters.views !== undefined) {
      const { length } = filters.views;
      onRow.push((row) => (length > 0 ? `${shipmentViewSql(row)} IN (:...shipmentViews)` : 'FALSE'));
    }
    if (onRow.length > 0) {
      where.id = Raw(
        (id) => {
          // TypeORM passes `Alias.id`, unquoted; quoted, the alias keeps its capitals.
          const row = `"${id.slice(0, id.lastIndexOf('.')).replaceAll('"', '')}"`;
          return onRow.map((predicate) => `(${predicate(row)})`).join(' AND ');
        },
        { ...displayStatusParams(new Date()), shipmentViews: [...(filters.views ?? [])] },
      );
    }
    const { createdFrom, createdTo } = filters;
    if (createdFrom !== undefined && createdTo !== undefined) {
      where.createdAt = Between(createdFrom, createdTo);
    } else if (createdFrom !== undefined) {
      where.createdAt = MoreThanOrEqual(createdFrom);
    } else if (createdTo !== undefined) {
      where.createdAt = LessThanOrEqual(createdTo);
    }
    return where;
  }

  private buildUpdatePayload(patch: UpdateShipmentInput): Partial<ShipmentOrmEntity> {
    const payload: Partial<ShipmentOrmEntity> = {};
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.shippingMethod !== undefined) payload.shippingMethod = patch.shippingMethod;
    if (patch.deliveryIntent !== undefined) payload.deliveryIntent = patch.deliveryIntent;
    if (patch.paczkomatId !== undefined) payload.paczkomatId = patch.paczkomatId;
    if (patch.sourceDeliveryMethodId !== undefined) {
      payload.sourceDeliveryMethodId = patch.sourceDeliveryMethodId;
    }
    if (patch.providerShipmentId !== undefined) {
      payload.providerShipmentId = patch.providerShipmentId;
    }
    if (patch.trackingNumber !== undefined) payload.trackingNumber = patch.trackingNumber;
    if (patch.labelPdfRef !== undefined) payload.labelPdfRef = patch.labelPdfRef;
    if (patch.dispatchedAt !== undefined) payload.dispatchedAt = patch.dispatchedAt;
    if (patch.deliveredAt !== undefined) payload.deliveredAt = patch.deliveredAt;
    if (patch.cancelledAt !== undefined) payload.cancelledAt = patch.cancelledAt;
    if (patch.failedAt !== undefined) payload.failedAt = patch.failedAt;
    if (patch.parcel !== undefined) Object.assign(payload, this.parcelColumns(patch.parcel));
    if (patch.serviceCode !== undefined) payload.serviceCode = patch.serviceCode;
    if (patch.cod !== undefined) Object.assign(payload, this.codColumns(patch.cod));
    if (patch.voidInDoubtAt !== undefined) payload.voidInDoubtAt = patch.voidInDoubtAt;
    if (patch.errorMessage !== undefined) payload.errorMessage = patch.errorMessage;
    if (patch.carrier !== undefined) payload.carrier = patch.carrier;
    if (patch.providerCode !== undefined) payload.providerCode = patch.providerCode;
    if (patch.labelReason !== undefined) payload.labelReason = patch.labelReason;
    if (patch.replacesShipmentId !== undefined) {
      payload.replacesShipmentId = patch.replacesShipmentId;
    }
    if (patch.supersededAt !== undefined) payload.supersededAt = patch.supersededAt;
    if (patch.providerFieldErrors !== undefined) {
      payload.providerFieldErrors = patch.providerFieldErrors;
    }
    return payload;
  }

  private toDomain(entity: ShipmentOrmEntity): Shipment {
    return new Shipment(
      entity.id,
      entity.orderId,
      entity.connectionId,
      entity.shippingMethod,
      entity.status,
      entity.providerShipmentId,
      entity.paczkomatId,
      entity.trackingNumber,
      entity.labelPdfRef,
      entity.dispatchedAt,
      entity.deliveredAt,
      entity.cancelledAt,
      entity.failedAt,
      entity.errorMessage,
      entity.createdAt,
      entity.updatedAt,
      entity.sourceDeliveryMethodId,
      entity.carrier,
      entity.deliveryIntent,
      entity.providerCode,
      entity.waybillRelayedAt,
      entity.direction,
      entity.reservationConsumedAt,
      entity.fulfillmentWorkId,
      this.toWaybillRelayFailure(entity),
      this.toDeliveredRelayState(entity),
      entity.voidInDoubtAt,
      this.toParcelRecord(entity),
      entity.serviceCode ?? null,
      this.toCod(entity),
      isShipmentLabelReason(entity.labelReason) ? entity.labelReason : null,
      entity.replacesShipmentId ?? null,
      entity.supersededAt ?? null,
      entity.providerFieldErrors ?? null,
    );
  }

  private codColumns(
    cod: ShipmentCod | null | undefined,
  ): Pick<ShipmentOrmEntity, 'codAmount' | 'codCurrency'> {
    return { codAmount: cod?.amount ?? null, codCurrency: cod?.currency ?? null };
  }

  private toCod(entity: ShipmentOrmEntity): ShipmentCod | null {
    // A numeric column reads back as a string with its scale ("39.00"): the
    // command's own decimal string, never a float.
    if (entity.codAmount === null || entity.codAmount === undefined) return null;
    if (entity.codCurrency === null || entity.codCurrency === undefined) return null;
    return { amount: entity.codAmount, currency: entity.codCurrency.trim() };
  }

  private parcelColumns(
    parcel: ShipmentParcel | null | undefined,
  ): Pick<
    ShipmentOrmEntity,
    'parcelTemplate' | 'parcelLengthMm' | 'parcelWidthMm' | 'parcelHeightMm' | 'parcelWeightGrams'
  > {
    const record = toShipmentParcelRecord(parcel);
    return {
      parcelTemplate: record?.template ?? null,
      parcelLengthMm: record?.lengthMm ?? null,
      parcelWidthMm: record?.widthMm ?? null,
      parcelHeightMm: record?.heightMm ?? null,
      parcelWeightGrams: record?.weightGrams ?? null,
    };
  }

  private toParcelRecord(entity: ShipmentOrmEntity): ShipmentParcelRecord | null {
    const record: ShipmentParcelRecord = {
      template: entity.parcelTemplate ?? null,
      lengthMm: entity.parcelLengthMm ?? null,
      widthMm: entity.parcelWidthMm ?? null,
      heightMm: entity.parcelHeightMm ?? null,
      weightGrams: entity.parcelWeightGrams ?? null,
    };
    return Object.values(record).every((value) => value === null) ? null : record;
  }

  private toDeliveredRelayState(entity: ShipmentOrmEntity): DeliveredRelayState {
    return {
      relayedAt: entity.deliveredRelayedAt,
      failureCount: entity.deliveredRelayFailureCount,
      lastFailureAt: entity.deliveredRelayLastFailureAt,
    };
  }

  /**
   * Project the five failure columns into one value object, or `null` (#2073).
   *
   * `null` is the single representation of healthy, so the gate is the COUNT
   * rather than the presence of a timestamp. The two timestamps are asserted
   * non-null before the object is built: a positive count without them would be
   * a row no writer here can produce, and fabricating an instant to satisfy the
   * type would put a false fact on an operator's screen — so such a row reads
   * as no failure history rather than as an invented one.
   */
  private toWaybillRelayFailure(entity: ShipmentOrmEntity): WaybillRelayFailure | null {
    if (
      entity.waybillRelayFailureCount <= 0 ||
      entity.waybillRelayFirstFailedAt === null ||
      entity.waybillRelayLastFailedAt === null
    ) {
      return null;
    }
    return {
      count: entity.waybillRelayFailureCount,
      firstFailedAt: entity.waybillRelayFirstFailedAt,
      lastFailedAt: entity.waybillRelayLastFailedAt,
      // Coerced, so a value this build does not recognise reads as absent
      // rather than being asserted onward to a frontend that cannot render it.
      reason: readWaybillRelayFailureReason(entity.waybillRelayLastFailureReason),
      connectionId: entity.waybillRelayLastFailureConnectionId,
    };
  }
}

/**
 * Shipment ORM Entity
 *
 * TypeORM entity for the `shipments` table. The application generates the
 * `ol_shipment_*` primary-key via `formatInternalId('Shipment')` at
 * create-time, mirroring how Order / Product ids are produced — so `id`
 * is declared `@PrimaryColumn`, NOT `@PrimaryGeneratedColumn`.
 *
 * Multiple shipments per order are allowed by design (append-only AC-7
 * cancel + re-issue + future multi-package shipments) — the `orderId`
 * index is intentionally non-unique. `providerShipmentId` carries a
 * partial-unique index so the same provider id can't be assigned twice.
 *
 * No foreign-key constraints emitted — matches the recent
 * `bulk_offer_creation_batches` convention.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/entities
 */
import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Check,
} from 'typeorm';

import { ShipmentDirection } from '../../../domain/types/shipment-direction.types';
import { ShipmentStatus } from '../../../domain/types/shipment-status.types';
import { ShippingMethod } from '../../../domain/types/shipping-method.types';
import type { DeliveryIntent } from '../../../domain/types/delivery-intent.types';

@Entity('shipments')
@Index('IDX_shipments_orderId', ['orderId'])
@Index('IDX_shipments_connectionId', ['connectionId'])
@Index('IDX_shipments_status', ['status'])
@Index('IDX_shipments_carrier', ['carrier'])
@Index('UQ_shipments_providerShipmentId', ['providerShipmentId'], {
  unique: true,
  where: '"providerShipmentId" IS NOT NULL',
})
// Branch-1 (#834) dedup guard. At most one branch-1 Shipment per
// `(orderId, connectionId, direction)` — `providerShipmentId IS NULL` selects
// the branch-1 set; branches 2/3 carry a non-null provider id and are
// disambiguated by the sibling `UQ_shipments_providerShipmentId` above.
// The `FulfillmentStatusSyncService` find-then-create gate is not
// atomic; this index is the DB-side backstop against concurrent ticks
// racing on the same order.
//
// `direction` is a KEY column, deliberately not an arm of the WHERE clause
// (#2373, ADR-060). Written as `direction = 'outbound'` in the predicate, the
// index would keep guarding outbound rows and stop guarding return rows
// entirely — any number of branch-1 return rows per `(order, connection)`. As
// a key column it admits exactly the one pair ADR-060 needs (an outbound and a
// return label for the same order) while still refusing a second row in either
// direction. Neither too narrow nor too wide; do not move it into the WHERE.
@Index('UQ_shipments_branch_one_per_order_conn', ['orderId', 'connectionId', 'direction'], {
  unique: true,
  where: '"providerShipmentId" IS NULL',
})
// Reservation-consume sweep candidate predicate (#2347). Partial, because the
// unclaimed set shrinks to ~nothing in steady state — every shipment leaves it
// permanently once marked, so a full index would be almost entirely dead rows.
// Status is deliberately NOT in the predicate: it changes over a shipment's
// life (`dispatched → in-transit → delivered`), and a partial index whose
// predicate references a mutable column makes rows enter and leave the index on
// ordinary updates. The marker alone is monotone (NULL → set, never back).
@Index('IDX_shipments_reservation_consume_pending', ['createdAt'], {
  where: '"reservationConsumedAt" IS NULL',
})
// Work-linkage lookup (#2402). Deliberately a FULL index, unlike the partial
// one directly above, and the difference is the direction the populated set
// moves. The reservation-consume set SHRINKS to ~nothing in steady state
// (every shipment leaves it permanently), so a full index there would be
// almost entirely dead rows. This set GROWS as OMS routing is adopted and is
// expected to become the majority, at which point a partial index saves
// nothing and has to be rebuilt as a full one — while permanently refusing to
// serve the `IS NULL` scan that finding-the-unlinked-rows needs.
@Index('IDX_shipments_fulfillmentWorkId', ['fulfillmentWorkId'])
// Waybill-relay failure lookup (#2073). PARTIAL, and this is the one place on
// this entity where the mutable-predicate warning on
// `IDX_shipments_reservation_consume_pending` above has to be answered rather
// than inherited: `waybillRelayFailureCount` genuinely does move, so rows DO
// enter and leave this index. Two things make that acceptable where the same
// shape over `status` would not be. It moves only on a relay OUTCOME - a
// failure or the success that clears it - which is rare, rather than on every
// ordinary lifecycle write; and every row is born outside the index (the column
// defaults to 0), so the index is near-empty in steady state and SHRINKS as
// relays succeed. A full index would instead be almost entirely dead rows.
// `lastFailedAt` is the indexed column so the operator-facing read can order
// the stuck set by recency without a sort.
@Index('IDX_shipments_waybill_relay_failing', ['waybillRelayLastFailedAt'], {
  where: '"waybillRelayFailureCount" > 0',
})
// Declared HERE as well as in the migration, under the identical name, because
// the integration harness builds schema by `synchronize`: a constraint present
// only in the migration holds in production and silently not in tests, and an
// anonymous `@Check` carries a hash name there rather than this one.
@Check('CHK_shipments_waybill_relay_failure_count', '"waybillRelayFailureCount" >= 0')
// Owed-delivered-relay lookup (#3506, G02-7). Partial over a predicate that
// references `status`, which the reservation-consume index above warns
// against — answered here rather than inherited: `delivered` is TERMINAL, so a
// row enters this index exactly once (delivered while the relay is still owed)
// and leaves it exactly once (stamped), never on an ordinary lifecycle write.
// The relay that discovers the transition stamps before the status write
// lands, so a first-time success never enters it at all. Declared here as well
// as in the migration, under the same name, for the `synchronize`-built harness.
@Index('IDX_shipments_delivered_relay_pending', ['connectionId', 'createdAt'], {
  where: `"status" = 'delivered' AND "deliveredRelayedAt" IS NULL`,
})
@Check('CHK_shipments_delivered_relay_failure_count', '"deliveredRelayFailureCount" >= 0')
export class ShipmentOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text' })
  orderId!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  // Which way the goods travel (#2373). NO column default, deliberately: the
  // migration adds one only to backfill history and drops it in the same
  // statement, so an insert that fails to state its direction fails loudly
  // rather than silently acquiring `'outbound'`. `synchronize` mirrors this
  // declaration, so the two schema sources agree.
  @Column({ type: 'text' })
  direction!: ShipmentDirection;

  @Column({ type: 'text' })
  shippingMethod!: ShippingMethod;

  // Carrier-neutral delivery intent the dispatch was requested with (#979,
  // ADR-020). Nullable: branch-1/omp projection rows carry no intent. The
  // `shippingMethod` above is resolved from this at the dispatch seam.
  @Column({ type: 'text', nullable: true })
  deliveryIntent!: DeliveryIntent | null;

  @Column({ type: 'text' })
  status!: ShipmentStatus;

  @Column({ type: 'text', nullable: true })
  providerShipmentId!: string | null;

  @Column({ type: 'text', nullable: true })
  paczkomatId!: string | null;

  @Column({ type: 'text', nullable: true })
  sourceDeliveryMethodId!: string | null;

  /**
   * Backed by a partial index (#3528) — `WHERE "trackingNumber" IS NOT NULL`,
   * since the overwhelming majority of rows carry no tracking number yet and a
   * full index over them would index nothing useful. Serves the `/orders`
   * search bar's exact-match "find by waybill number" path
   * (`ShipmentFilters.trackingNumber`).
   */
  @Column({ type: 'text', nullable: true })
  @Index('IDX_shipments_trackingNumber', { where: '"trackingNumber" IS NOT NULL' })
  trackingNumber!: string | null;

  // Actual carrier-of-record (#769) — distinct from the dispatcher
  // (connectionId.platformType). Indexed for the future /shipments
  // filter-by-carrier query (#839 AC-7 work, blocked on #834).
  @Column({ type: 'text', nullable: true })
  carrier!: string | null;

  @Column({ type: 'text', nullable: true })
  labelPdfRef!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  dispatchedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  failedAt!: Date | null;

  // The parcel the label was bought with (#4336) - see the domain entity.
  @Column({ type: 'varchar', length: 32, nullable: true })
  parcelTemplate!: string | null;

  @Column({ type: 'int', nullable: true })
  parcelLengthMm!: number | null;

  @Column({ type: 'int', nullable: true })
  parcelWidthMm!: number | null;

  @Column({ type: 'int', nullable: true })
  parcelHeightMm!: number | null;

  @Column({ type: 'int', nullable: true })
  parcelWeightGrams!: number | null;

  // What the label was bought as (#4337) - see the domain entity.
  @Column({ type: 'varchar', length: 64, nullable: true })
  serviceCode!: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, nullable: true })
  codAmount!: string | null;

  @Column({ type: 'char', length: 3, nullable: true })
  codCurrency!: string | null;

  // A void the carrier did not confirm (#4334) - see the domain entity.
  @Column({ type: 'timestamptz', nullable: true })
  voidInDoubtAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  errorMessage!: string | null;

  // Structured rejection-code discriminator (#1918) — see the domain entity
  // for the full rationale.
  @Column({ type: 'text', nullable: true })
  providerCode!: string | null;

  // The carrier's per-field rejection reasons (#4462) - see the domain entity.
  @Column({ type: 'jsonb', nullable: true })
  providerFieldErrors!: Record<string, string[]> | null;

  // Source-relay claim marker for the waybill (#1947) — see the domain entity
  // for why this is a dedicated column and not inferred from `trackingNumber`.
  // Claimed conditionally (`WHERE waybill_relayed_at IS NULL`), so it is the
  // serialization point between the status-sync poll and the carrier webhook.
  @Column({ type: 'timestamptz', nullable: true })
  waybillRelayedAt!: Date | null;

  // Reservation-consume claim marker (#2347) — see the domain entity for why
  // this is a dedicated column and why the sweep consumes before claiming it.
  // Claimed conditionally (`WHERE reservation_consumed_at IS NULL`); the
  // partial index above serves the sweep's candidate predicate.
  @Column({ type: 'timestamptz', nullable: true })
  reservationConsumedAt!: Date | null;

  // The `FulfillmentWork` this shipment satisfies (#2402), or `null` — see the
  // domain entity for why there is no FK and why this is assigned AT MOST ONCE
  // (fill-in-when-NULL, not write-once-at-creation). Nullable
  // is the ORDINARY state (pre-OMS and unrouted orders), so no default and no
  // backfill.
  @Column({ type: 'text', nullable: true })
  fulfillmentWorkId!: string | null;

  // Consecutive failed waybill-relay attempts (#2073). Incremented by
  // `releaseWaybillRelay` in the SAME statement that releases the claim - so a
  // release without a count is not expressible - and reset by
  // `clearWaybillRelayFailures` on a successful relay.
  //
  // The `default` is declared on the DECORATOR as well as in the migration, and
  // that is load-bearing rather than belt-and-braces: a `synchronize`-built
  // schema (the integration harness) takes its default from here, never from
  // the migration (`docs/lessons.md`, out-of-band-UPDATE entry, trap 2). The
  // insert path additionally assigns 0 explicitly in `buildOrmEntity`, so it
  // does not depend on either default being present.
  //
  // No counterpart exists on `UpdateShipmentInput`, so the ordinary patch path
  // structurally cannot stomp these five columns - `update()` writes only the
  // fields that patch carries.
  @Column({ type: 'int', default: 0 })
  waybillRelayFailureCount!: number;

  // When the current run of failures began, and the most recent one. Plain
  // `timestamp` - NOT `timestamptz` - matching every other timestamp on this
  // table including both claim markers above. The repo is mixed on this, so the
  // rule is table consistency, and the migration must agree column for column.
  @Column({ type: 'timestamptz', nullable: true })
  waybillRelayFirstFailedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  waybillRelayLastFailedAt!: Date | null;

  // A `WaybillRelayFailureReason` code, coerced on read. Deliberately a closed
  // code and NEVER the adapter's free-text detail: that detail can carry a
  // host, a port or a credential fragment, it is already logged, and this
  // column reaches a browser - a wider audience than a server log.
  @Column({ type: 'text', nullable: true })
  waybillRelayLastFailureReason!: string | null;

  // The first participant in the failing set, for DISPLAY only. No gate reads
  // it (#2100), and it stays `null` for a `'threw'` failure, which happens
  // before any participant is known. Per-target retry state is #861.
  @Column({ type: 'uuid', nullable: true })
  waybillRelayLastFailureConnectionId!: string | null;

  // Delivered-relay bookkeeping (#3506, G02-7) — see `DeliveredRelayState`.
  // Written only by `markDeliveredRelayed` / `recordDeliveredRelayFailure`; no
  // counterpart on `UpdateShipmentInput`, so the ordinary patch path cannot
  // stomp these. `timestamptz`, like every timestamp on this table (#4630).
  // The count's `default` is on the decorator as well as the migration
  // for the `synchronize`-built harness, and the insert path assigns 0 anyway.
  @Column({ type: 'timestamptz', nullable: true })
  deliveredRelayedAt!: Date | null;

  @Column({ type: 'int', default: 0 })
  deliveredRelayFailureCount!: number;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredRelayLastFailureAt!: Date | null;

  // Why this label was added after the order's first one (#4467); NULL for an
  // ordinary label. Plain varchar, not a PG enum: the harness builds schema by
  // `synchronize`, and `toDomain` narrows an unknown value to NULL.
  @Column({ type: 'varchar', length: 32, nullable: true })
  labelReason!: string | null;

  // The shipment a replacement took over from (#4467). By value, no FK.
  @Column({ type: 'text', nullable: true })
  replacesShipmentId!: string | null;

  // When a replacement took over from this label while the carrier refused to
  // cancel it (#4467). `timestamptz`, like every timestamp on this table.
  @Column({ type: 'timestamptz', nullable: true })
  supersededAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

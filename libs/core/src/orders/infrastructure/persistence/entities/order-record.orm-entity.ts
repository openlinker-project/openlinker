/**
 * Order Record ORM Entity
 *
 * TypeORM entity representing the order_records table in PostgreSQL.
 * Stores minimal order data (OrderRecord + SyncState) for retry/debug support
 * without re-polling source systems. Order snapshot is JSONB and PII-aware.
 *
 * @module libs/core/src/orders/infrastructure/persistence/entities
 */
import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import type { OrderSyncStatusFilter } from '../../../domain/types/order-record.types';
import type { OrderAmendmentChange } from '../../../domain/order-amendment-diff';
import type { AuthorityAttentionEntry } from '@openlinker/core/fulfillment-authority';

/**
 * Sync status JSONB structure
 */
export interface OrderSyncStatusJson {
  destinationConnectionId: string;
  status: OrderSyncStatusFilter;
  syncedAt?: string;
  externalOrderId?: string;
  externalOrderNumber?: string;
  error?: string;
  deliveryFingerprint?: string;
  deliveryUpdate?: {
    outcome: string;
    reason?: string;
    detail?: string;
    at: string;
  };
}

/**
 * Sync attempt JSONB structure (append-only history per destination).
 * `attemptedAt` is ISO 8601; the domain entity exposes it as a `Date`.
 */
export interface SyncAttemptJson {
  destinationConnectionId: string;
  status: OrderSyncStatusFilter;
  attemptedAt: string;
  error?: string;
  externalOrderId?: string;
  externalOrderNumber?: string;
}

@Entity('order_records')
@Index(['customerId'])
@Index(['sourceConnectionId'])
@Index(['createdAt'])
// Reporting-currency analytics shape (#2124): filter by connection, group by
// reporting currency. PARTIAL, and composite rather than a standalone index on
// `reportingCurrency` — that column carries 1-3 distinct values, so a
// single-column btree is not selective enough for the planner to prefer over a
// sequential scan, and `@Index(['sourceConnectionId'])` above already covers
// the filter half. The predicate keeps every unstamped row out of the index.
@Index('IDX_order_records_reporting', ['sourceConnectionId', 'reportingCurrency'], {
  where: '"reportingCurrency" IS NOT NULL',
})
// Destination-routing block (#2703 / #2704). PARTIAL on `IS NOT NULL` rather
// than over a hardcoded reason list: the list form is exactly what silently went
// stale on `IDX_order_records_salesDocumentBlockReason` when #2248 widened that
// union without touching the index, whereas a NULL predicate cannot go stale
// when the vocabulary widens. Just as small either way — it matches only
// routing-narrowed orders, i.e. no rows at all on every install today. Declared
// HERE as well as in the migration because the integration harness builds schema
// by `synchronize`, so a migration-only index does not exist in tests.
@Index('IDX_order_records_destinationRoutingBlockReason', ['destinationRoutingBlockReason'], {
  where: '"destinationRoutingBlockReason" IS NOT NULL',
})
// #3608: the unread-buyer-messages filter and summary count; partial, so tiny.
@Index('IDX_order_records_unreadBuyerMessages', ['internalOrderId'], {
  where: '"unreadBuyerMessages" > 0',
})
// #3558: `listOrderIdsHeldForVariant` runs on every stock-change propagation,
// so its held-order predicate needs an index. Partial on `IS NOT NULL` for the
// same reason as the index above: it cannot go stale as the reason union grows,
// and it is tiny, since held orders are rare. Declared here AND in the
// migration, because the integration harness builds schema by `synchronize`.
@Index('IDX_order_records_fulfillmentBlockReason', ['fulfillmentBlockReason'], {
  where: '"fulfillmentBlockReason" IS NOT NULL',
})
@Index('IDX_order_records_paymentWritebackProblem', ['paymentWritebackProblem'], {
  where: '"paymentWritebackProblem" = true',
})
// #4025: the orders list's "newest first" sort is `placedAt DESC NULLS LAST`.
// The plain `placedAt` index above is ASC NULLS LAST, whose backward scan yields
// DESC NULLS FIRST - the wrong null position, so the planner cannot use it for a
// LIMIT and sorts the whole scope instead. The migration builds this index as
// `("placedAt" DESC NULLS LAST)`. TypeORM's `@Index` cannot express a sort order
// and does not compare one, so the declaration here carries only the name and
// column: it keeps a future `migration:generate` from dropping the index, and
// gives the `synchronize`-built test schema an index of the same name. That
// schema's index is therefore ASCENDING under this name: a migration-parity spec
// on `order_records` must compare this index by name, not by definition.
@Index('IDX_order_records_placedAt_desc', ['placedAt'])
// #4667: orders of today and the last order of each connection. The second one is
// for sources that report no placement time.
@Index('IDX_order_records_connection_placedAt', ['sourceConnectionId', 'placedAt'])
@Index('IDX_order_records_connection_createdAt_unplaced', ['sourceConnectionId', 'createdAt'], {
  where: '"placedAt" IS NULL',
})
// Batch issuing queue (#3583): the orders waiting for one connection's next
// batch run, keyset-paged by order id. Partial on the one reason that means
// "queued", so it holds only queued orders. Declared here AND in the migration
// for the `synchronize`-built integration schema.
@Index(
  'IDX_order_records_sales_document_batch_queue',
  ['salesDocumentBlockConnectionId', 'internalOrderId'],
  { where: `"salesDocumentBlockReason" = 'trigger-model-batched'` }
)
// Payment-state filter (#4440): an EXPRESSION index the migration creates over
// the snapshot `paymentStatus` with cash on delivery folded in. TypeORM cannot
// declare an expression, so this is `synchronize: false`: it only stops
// `migration:generate` from dropping the real index, and the `synchronize`-built
// test schema does not get one (slower there, never wrong).
@Index('IDX_order_records_payment_state', { synchronize: false })
export class OrderRecordOrmEntity {
  @PrimaryColumn({ type: 'text' })
  internalOrderId!: string;

  @Column({ type: 'text', nullable: true })
  customerId!: string | null;

  @Column({ type: 'uuid' })
  sourceConnectionId!: string;

  @Column({ type: 'varchar', nullable: true })
  sourceEventId!: string | null;

  /**
   * Order snapshot (JSONB, PII-aware)
   * Contains full order data, but PII fields may be nulled/hashed based on OL_STORE_PII
   */
  @Column({ type: 'jsonb' })
  orderSnapshot!: Record<string, unknown>;

  /**
   * Sync status per destination (JSONB array)
   * Tracks sync state for each destination connection.
   *
   * The `default` is load-bearing, not cosmetic - do not delete it as a
   * tidy-up. Since #2140 the upsert omits this column from its write set, so
   * every insert relies on the column's own default; and a schema built by
   * TypeORM `synchronize` rather than by migrations gets that default from
   * here and nowhere else (`libs/shared/src/database/database.module.ts`
   * enables synchronize for every `NODE_ENV !== 'production'`, which is what
   * the integration harness runs on). Without it the first `persistOrder`
   * against such a schema violates the NOT NULL constraint.
   *
   * It mirrors the `NOT NULL DEFAULT '[]'` on the migration-built schema,
   * asserted by `1833000000005-set-order-records-sync-status-default.ts`
   * because the creating migration applies it only conditionally.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  syncStatus!: OrderSyncStatusJson[];

  /**
   * Append-only attempt log per destination (JSONB array, capped per
   * destination by the repository UPDATE statement). Enables the activity
   * timeline to render `failed → retried → synced` history.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  syncAttempts!: SyncAttemptJson[];

  @Column({ type: 'varchar', default: 'ready' })
  @Index()
  recordStatus!: string;

  /**
   * Operator-facing reason item resolution failed at ingestion (#1689) —
   * `recordStatus = 'awaiting_mapping' | 'source_deleted'`. `null` for a
   * `'ready'` record or a historical row predating the column.
   */
  @Column({ type: 'text', nullable: true })
  mappingFailureReason!: string | null;

  /**
   * Instant the source reported this order cancelled (#1984). `null` = never
   * cancelled (or a historical row the backfill migration could not derive a
   * proxy timestamp for). Independent of `recordStatus`. Indexed for the
   * exclusion predicate `WHERE "cancelledAt" IS NULL`, which
   * `OrderSyncService.syncOrder` applies before destination provisioning
   * (#2284) — no longer future. #2069 closed the remaining gap: a
   * cancellation that arrives before the order is ever ingested has no row
   * here yet to write against, so it is recorded as a durable signal keyed
   * on `(sourceConnectionId, externalOrderId)` instead
   * (`OrderCancellationSignalRepositoryPort`), consumed by
   * `OrderRecordService.persistIncomingSnapshot` the moment this row is
   * first created — so a not-yet-ingested order's later create still sees
   * this column set before `OrderSyncService` ever reads it.
   */
  @Column({ type: 'timestamptz', nullable: true })
  @Index()
  cancelledAt!: Date | null;

  /**
   * Derived marketplace dispatch (ship-by) deadline (#927) — the `.to` of the
   * source dispatch window, denormalized from the snapshot so the orders list
   * can sort/filter on the SLA via an index without parsing JSONB. `null` when
   * the source exposes no dispatch SLA (non-marketplace orders, older records).
   */
  @Column({ type: 'timestamptz', nullable: true })
  @Index()
  dispatchByAt!: Date | null;

  /**
   * When the buyer's personal data was removed from this order because its
   * source's retention period passed (#4178, `buyerDataRetentionDays` on the
   * adapter manifest). `NULL` = not removed. Sole writer
   * `OrderRecordRepository.redactBuyerData`; never part of the ingestion upsert,
   * which reads it to keep a re-imported order redacted.
   */
  @Column({ type: 'timestamptz', nullable: true })
  buyerDataRedactedAt!: Date | null;

  /**
   * This order is a present (#4368): the bench shows a gift chip and prints a
   * packing slip without prices. Named `isGiftOrder` so it cannot be confused
   * with the free-item "gift" line. Sole writer `setGiftOrder`; never part of
   * the ingestion upsert, so re-ingestion cannot clear an operator's choice.
   */
  @Column({ type: 'boolean', default: false })
  isGiftOrder!: boolean;

  /**
   * Per-order fulfillment rollup (#1108) — denormalized projection of the
   * order's shipment lifecycle (`not-shipped | dispatched | delivered |
   * failed`), pushed from the shipping context. Indexed so the orders list can
   * filter/sort on it. NULL ≡ `not-shipped` (column ships nullable; no
   * backfill — orders converge on the next shipment mutation / reconcile poll).
   */
  @Column({ type: 'varchar', nullable: true })
  @Index()
  fulfillmentState!: string | null;

  /**
   * Instant the `order.shipped` trigger fired for this order (#3554). `null` =
   * not yet. The at-most-once claim for that trigger, written ONLY by
   * `OrderRecordRepository.claimShippedNotification` and never by the ingestion
   * upsert. It is a column rather than the `fulfillmentState` transition
   * because the trigger may wait for the carrier's tracking number after the
   * order has already turned shipped (InPost mints it minutes later, #1947), so
   * "entered shipped" and "announced shipped" are two different moments.
   */
  @Column({ type: 'timestamptz', nullable: true })
  shippedNotifiedAt!: Date | null;

  /**
   * Neutral `SalesDocumentGateBlockReason` naming why no fiscal document was
   * issued (#2100, ADR-041 decision 11). `null` = nothing blocking. Indexed
   * because it IS a filter axis (the orders list ships an "Invoicing blocked"
   * chip and a `salesDocumentBlocked` count) — unlike `mappingFailureReason`,
   * which is free text and never filtered on.
   *
   * Plain `varchar` with no check constraint, matching `recordStatus`: the union
   * is enforced in TypeScript, and a future ADR-041 value must not need DDL.
   */
  @Column({ type: 'varchar', nullable: true })
  @Index()
  salesDocumentBlockReason!: string | null;

  /**
   * The `SalesDocumentUnresolvedReason` paired with a `'unresolved-routing'`
   * block (ADR-041 §107); `null` for every other reason. Not indexed — the
   * filter axis is "is this order blocked at all", which the column above
   * answers; this one only refines the copy.
   */
  @Column({ type: 'varchar', nullable: true })
  salesDocumentUnresolvedReason!: string | null;

  /**
   * PII-free elaboration of the reason above (ids and counts only). Free text,
   * rendered verbatim to the operator, never filtered on — so no index, same
   * call as `mappingFailureReason`.
   */
  @Column({ type: 'text', nullable: true })
  salesDocumentBlockDetail!: string | null;

  /**
   * The values behind `salesDocumentBlockDetail` (#3866), for the frontend to
   * phrase in the operator's language. Same PII rule and single writer as the
   * detail; coerced on read.
   */
  @Column({ type: 'jsonb', nullable: true })
  salesDocumentBlockParams!: Record<string, unknown> | null;

  /**
   * The connection and document kind the block above is ABOUT (#3583), when
   * routing named one. Set today only for `trigger-model-batched`, where the
   * pair is the order's place in that connection's batch queue
   * (`IDX_order_records_sales_document_batch_queue`). Written exclusively by
   * `updateSalesDocumentBlock`, in the same statement as the reason, so the
   * queue can never name a connection the reason has already left; never by
   * the ingestion upsert (excluded from `toOrm` like its siblings).
   */
  @Column({ type: 'text', nullable: true })
  salesDocumentBlockConnectionId!: string | null;

  @Column({ type: 'text', nullable: true })
  salesDocumentBlockDocumentKind!: string | null;

  /**
   * The `sales_document_rules` row that decided this order's document kind
   * (#3186), when a rule engine match produced the route — `null` when it
   * didn't (a country default, the pre-#2170 single-primary fallback, or no
   * route at all). No FK: rules are fully editable/deletable, so this is a
   * reference by value like `order_changes.orderId` and its siblings, not a
   * relation OpenLinker enforces.
   *
   * Level-triggered and written ONLY by `updateSalesDocumentBlock`, alongside
   * the three columns above, and only when that call carries `{action: 'set'}`
   * — see that method's own doc comment.
   */
  @Column({ type: 'varchar', nullable: true })
  salesDocumentMatchedRuleId!: string | null;

  /**
   * When the CURRENT hold started (#2248 / #2245 F4).
   *
   * The reason column is level-triggered and nulled the moment it clears, so
   * without an instant there is no clock for the operator-facing age and no
   * "held since" to render. Stamped on the `none -> blocked` transition only,
   * so a change of reason inside one episode does not reset an age somebody is
   * watching, and written exclusively by `updateSalesDocumentBlock` - never by
   * the ingestion upsert.
   */
  @Column({ type: 'timestamptz', nullable: true })
  salesDocumentBlockedAt!: Date | null;

  /**
   * When the current hold ENDED. Stamped on `blocked -> none` and cleared
   * whenever a new block starts, so the pair always describes one episode.
   *
   * It is what makes the "the rate arrived, the invoice issued" timeline entry
   * possible: the reason itself is gone by then, so nothing else records that
   * the order was ever held.
   */
  @Column({ type: 'timestamptz', nullable: true })
  salesDocumentBlockReleasedAt!: Date | null;

  /**
   * Marks an order that arrived BEFORE per-line tax rates existed (#2256).
   *
   * `'pre-rollout'` on every row the enabling migration found; `null` on
   * everything ingested afterwards. It is a DATA marker for analytics, not an
   * operator-facing state - such an order issues exactly as it does today, and
   * the frontend deliberately renders nothing for it.
   *
   * Its only job is to keep a net-revenue figure honest: a pre-rollout order's
   * tax was whatever the provider defaulted to, so presenting it as a confirmed
   * rate would be a claim the data does not support. Excluded rather than
   * back-computed, because there is nothing to compute from.
   *
   * Recorded per RECORD rather than per line, deliberately. The lines live in a
   * jsonb snapshot, so a per-line marker would mean rewriting every snapshot in
   * the table for a value that is uniform across an order and that no surface
   * renders per line.
   */
  @Column({ type: 'varchar', length: 16, nullable: true })
  taxRateEra!: string | null;

  /**
   * Order analytics read-model scalars (#1985), denormalized from `orderSnapshot`
   * at `persistOrder` time — see ADR-039 for the persistence-strategy decision.
   * `placedAt`/`currency` are indexed (the two access patterns the analytics
   * aggregates need: date-range + channel filtering); `taxTreatment`/`totalAmount`
   * are not, since neither is filtered on directly today.
   */
  @Column({ type: 'timestamptz', nullable: true })
  @Index()
  placedAt!: Date | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  @Index()
  currency!: string | null;

  /** `null` = "not asserted by the source" (#1985 [G]) — never defaulted by a consumer. */
  @Column({ type: 'varchar', nullable: true })
  taxTreatment!: string | null;

  // decimal (not numeric) to match the house convention on money columns
  // (products.price, product_variants.price) — pg returns this as a string
  // at the driver level; the repository's toDomain explicitly Number()s it,
  // mirroring ProductRepository's existing price-column handling.
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  totalAmount!: number | null;

  /**
   * How `totalAmount` ALONE expresses tax, when that diverges from
   * `taxTreatment` (#2829/#2832) — see `OrderRecord.totalTaxTreatment`.
   * `null` means "same as `taxTreatment`"; never defaulted by a consumer.
   */
  @Column({ type: 'varchar', nullable: true })
  totalTaxTreatment!: string | null;

  /**
   * Buyer tax identifier as the source reported it (#2599), denormalized off
   * the snapshot's billing address so a routing or gating query never has to
   * expand JSONB - and so the value survives `OL_STORE_PII=false`, under which
   * the snapshot address is replaced by `[REDACTED]`.
   *
   * THREE states in one column, and a bare `IS NOT NULL` reads the middle one
   * wrong: `NULL` = the source asserted nothing, `''` = the source asserted the
   * buyer has none, otherwise the id. Round-trip it through
   * `encodeBuyerTaxIdColumn` / `decodeBuyerTaxIdColumn`.
   *
   * Written only on the `'ready'` path (`upsertWithLineItems`), like the four
   * analytics scalars above: the awaiting-mapping snapshot has no resolved
   * order to read a billing address off yet.
   *
   * PII-gated at persistence. For a sole trader the tax id identifies a natural
   * person, so hash-only mode stores nothing rather than keeping the one buyer
   * identifier that survived the address redaction.
   */
  @Column({ type: 'text', nullable: true })
  buyerTaxId!: string | null;

  /**
   * Stable hash of the order's shipping address (#2395), stamped at ingestion
   * from the LIVE, un-redacted address - so it survives `OL_STORE_PII=false`,
   * under which the snapshot address is replaced by `[REDACTED]` and hashing
   * it back would yield one hash per country shared by every order.
   *
   * Written only on the `'ready'` path (`upsertWithLineItems`), like the four
   * analytics scalars and `buyerTaxId` above: an `awaiting_mapping`
   * re-ingestion routed through the shared `toOrm` would NULL a hash a
   * previous ready-path write settled.
   *
   * NOT PII-gated, unlike its `buyerTaxId` neighbour: it is a one-way hash
   * carrying no recoverable address, and gating it would remove it precisely
   * on the hash-only deployments that need it.
   */
  @Column({ type: 'text', nullable: true })
  shippingAddressHash!: string | null;

  /**
   * How the buyer pays (#3294) - one of `PaymentMethodValues`, or `NULL` when
   * the source reported nothing. Existing rows are `NULL` and are not
   * back-filled (ADR-039). A plain `varchar` with no CHECK, like every other
   * vocabulary column here: the integration harness builds schema by
   * `synchronize`, which would not emit one, so a constraint present only in
   * the migration would hold in production and silently not in tests; the read
   * path coerces instead.
   *
   * Written only on the `'ready'` path (`upsertWithLineItems`), like the
   * analytics scalars and `shippingAddressHash` above, so an
   * `awaiting_mapping` re-ingestion cannot null a settled value.
   */
  @Column({ type: 'varchar', length: 32, nullable: true })
  paymentMethod!: string | null;

  /**
   * Whether the buyer asked for an invoice at checkout (#4437). `NULL` = the
   * source did not say (every row that predates the column). Written only on
   * the `'ready'` path, like `paymentMethod`.
   */
  @Column({ type: 'boolean', nullable: true })
  buyerWantsInvoice!: boolean | null;

  /**
   * The buyer's checkout note (#3538), three states in one column like
   * `buyerTaxId`: `NULL` = not asserted or not stored, `''` = asserted none,
   * otherwise the text. Round-trip through `encodeBuyerNoteColumn` /
   * `decodeBuyerNoteColumn`.
   *
   * PII-gated at persistence: free text may carry a phone number or a parcel
   * locker and bypasses the address redaction, so under `OL_STORE_PII=false` the
   * text is not stored. Written only on the `'ready'` path
   * (`upsertWithLineItems`), like `paymentMethod` above.
   */
  @Column({ type: 'text', nullable: true })
  buyerNote!: string | null;

  /**
   * Whether a non-empty buyer note was reported (#3538). Indexed for the
   * `?hasBuyerNote=` list filter. NOT PII-gated - it carries no content - so it
   * is written even when {@link buyerNote} is not stored. Ready-path only, so an `awaiting_mapping` order with a note is invisible to `?hasBuyerNote=true` until it becomes ready.
   */
  @Index('IDX_order_records_hasBuyerNote')
  @Column({ type: 'boolean', default: false })
  hasBuyerNote!: boolean;

  /**
   * When an operator first marked the buyer note read (#3538). Sole writer
   * `markBuyerNoteRead` (fill-once, guarded on `IS NULL`); excluded from the
   * upsert so a re-ingestion cannot un-read a note.
   */
  @Column({ type: 'timestamptz', nullable: true })
  buyerNoteReadAt!: Date | null;

  /** Who marked it read; moves with `buyerNoteReadAt` in one statement. */
  @Column({ type: 'varchar', nullable: true })
  buyerNoteReadByUserId!: string | null;

  /**
   * Unread buyer-message threads on this order (#3608). Denormalised; sole
   * writer `setUnreadBuyerMessages`, called by the buyer-messages service.
   * Never part of the ingestion upsert or `toOrm`.
   */
  @Column({ type: 'integer', default: 0 })
  unreadBuyerMessages!: number;

  /**
   * When a real note text replaced a different stored one (N-22). Set only by
   * the ingestion upsert's CASE clause; excluded from `toOrm`.
   */
  @Column({ type: 'timestamptz', nullable: true })
  buyerNoteChangedAt!: Date | null;

  /**
   * When the buyer data retention rule hid this order from the default lists
   * (#4289). Sole writer `hideForBuyerDataRetention`; excluded from `toOrm` and
   * from the ingestion upsert, so a re-poll can never un-hide an order.
   */
  @Column({ type: 'timestamptz', nullable: true })
  hiddenAt!: Date | null;

  /**
   * When the buyer's personal data was erased from this order (#4289). Sole
   * writer `erasePersonalDataForRetention`. Excluded from `toOrm`, and the
   * ingestion upsert reads it to keep the erased state rather than restore the
   * source's copy.
   */
  @Column({ type: 'timestamptz', nullable: true })
  personalDataErasedAt!: Date | null;

  /**
   * Shipping / billing address country (#3538, D7), ISO-3166 alpha-2, `NULL`
   * when the address is absent. Country is not PII and survives redaction.
   * Ready-path only.
   */
  @Column({ type: 'varchar', length: 2, nullable: true })
  shippingCountry!: string | null;

  @Column({ type: 'varchar', length: 2, nullable: true })
  billingCountry!: string | null;

  /**
   * Number of other earlier orders of the same resolved customer (#3538, D7),
   * computed at ingestion; `NULL` when the order has no resolved customer.
   * Ready-path only.
   */
  @Column({ type: 'integer', nullable: true })
  buyerOrderCount!: number | null;

  /**
   * What an operator changed on the order after import (#3542, D9) - see
   * `order-edits.types.ts`. `NULL` means never edited.
   *
   * Sole writer `OrderRecordRepository.applyOrderEdit`. It is named in NEITHER
   * half of the ingestion upsert (`buildFrozenAttributionUpsert`), which is the
   * whole mechanism: ingestion rewrites `orderSnapshot` wholesale on every poll
   * and webhook, and a column it never names survives that. `orderSnapshot`
   * itself therefore stays the channel original at all times.
   */
  @Column({ type: 'jsonb', nullable: true })
  orderEdits!: Record<string, unknown> | null;

  /**
   * The bundle definitions frozen onto this order at ingestion (#3607, ADR-083
   * decision 2). `NULL` = no expansion recorded (physical lines = commercial).
   *
   * Sole writer `OrderRecordRepository.freezeLineExpansion`, conditional on the
   * column still being NULL. Named in NEITHER half of the ingestion upsert, so a
   * re-poll can never replace it - which is what makes a later edit of a
   * definition leave open orders alone.
   */
  @Column({ type: 'jsonb', nullable: true })
  lineExpansion!: Record<string, unknown> | null;

  /**
   * Per-order reporting-currency snapshot (#2124, ADR-040) — six columns
   * written ONLY by the two narrow, conditional UPDATEs on the repository
   * (`claimFxIntentIfAbsent`, `stampFxIfAbsent`). The ingestion upsert
   * deliberately omits all six (see the `toOrm` comments): `upsert` is a
   * full-row `save()` and a re-ingestion would otherwise write `null` over an
   * already-reported financial figure.
   *
   * The migration guards the group with `ck_order_records_fx_group` so the
   * columns cannot drift into a meaningless combination.
   */

  /**
   * ISO-4217 currency `reportingTotalAmount` is expressed in. `NULL` is the
   * canonical "unstamped" test — NOT `exchangeRateId IS NULL`, which is
   * legitimately NULL on the same-currency path and would discard the
   * overwhelming majority of orders.
   */
  @Column({ type: 'varchar', length: 3, nullable: true })
  reportingCurrency!: string | null;

  /** The order total converted into `reportingCurrency`, rounded to 2dp. */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  reportingTotalAmount!: number | null;

  /**
   * `exchange_rates.id` the conversion used; `NULL` when the order's own
   * currency already equalled the reporting currency, so no rate was needed.
   * Deliberately carries NO foreign key and NO index: `order_records` has zero
   * FKs today, and the analytics join lands on `exchange_rates`' own PK, so an
   * index on the referencing side buys nothing for that direction.
   */
  @Column({ type: 'uuid', nullable: true })
  exchangeRateId!: string | null;

  /**
   * Which published day's rate the stamp was taken against (`FxRateRule`).
   * Kept a bare `string` on the read side so a value written by a newer
   * deployment surfaces as-is instead of being coerced or dropped. Written by
   * the intent claim as well as the stamp, which is why the group CHECK's
   * "unstamped" arm deliberately does NOT require it to be NULL.
   */
  @Column({ type: 'varchar', length: 32, nullable: true })
  fxRule!: string | null;

  /**
   * Instant the stamp attempt reached a terminal answer. NULL on a row still
   * awaiting the retry job, so `fxStampedAt IS NULL` alone does not mean
   * "unstampable" — the sweep predicate uses it together with
   * `reportingCurrency IS NULL`.
   */
  @Column({ type: 'timestamptz', nullable: true })
  fxStampedAt!: Date | null;

  /**
   * The reporting currency pinned at the FIRST stamp attempt (ADR-040
   * § Decision 5), claimed before any rate lookup. Deliberately a separate
   * column from `reportingCurrency`: the two differ in meaning (*intended* vs
   * *stamped*) and in lifecycle (an intent exists on a row that is still
   * unstamped), and collapsing them would make the stamp guard's `IsNull()`
   * predicate unusable.
   */
  @Column({ type: 'varchar', length: 3, nullable: true })
  fxIntendedCurrency!: string | null;

  /**
   * Instant an operator marked this order packed (#2287). `null` = not packed.
   * A fact, not a state — independent of `recordStatus` / `fulfillmentState` /
   * `slaState`. Indexed because "is it packed" is an operator-facing scan axis,
   * mirroring `cancelledAt`.
   *
   * **This is THE single order-level packed fact (#2072).** A person (the
   * toggle) or a WMS (`POST /orders/:id/packed`) asserts it directly. When
   * line-grain packing exists (#2080) it is DERIVED from the lines — completing
   * the last line sets it — so line data stays an optional detail ledger
   * underneath this one answer and never a rival to it. Keeping one answer is
   * what avoids an order that is "packed" and "3 of 5 packed" at once.
   *
   * **Authority precondition.** Nothing reads this to make a decision today, so
   * two writers (OpenLinker's own workbench and an external WMS) cannot corrupt
   * anything — the worst case is a stale timestamp a human can see and correct,
   * and no OL-vs-external exclusivity mechanism is built. The moment a feature
   * makes `packed` GATE something (a dispatch block, an automatic status
   * transition, an SLA calculation), authority becomes load-bearing and
   * exclusivity must be designed BEFORE that feature ships, at configuration
   * time rather than by runtime arbitration.
   */
  @Column({ type: 'timestamptz', nullable: true })
  @Index()
  packedAt!: Date | null;

  /**
   * OL user id of whoever marked this order packed (#2287). Deliberately
   * unindexed: it is display + attribution only and is never filtered on. No FK
   * to `users` — this table FKs across no context, and a dangling id from a
   * deleted user is the honest outcome for an audit fact.
   */
  @Column({ type: 'uuid', nullable: true })
  packedByUserId!: string | null;

  /**
   * Instant OpenLinker last observed the source amend this order after ingestion
   * (#2283). `null` = never observed amended. Indexed because "which orders did
   * the source change under us" is an operator-facing scan axis, and it is the
   * index that makes a follow-up list badge/filter cheap. Plain rather than
   * partial, mirroring `packedAt`: an operator filters both ways.
   */
  @Column({ type: 'timestamptz', nullable: true })
  @Index()
  lastAmendedAt!: Date | null;

  /**
   * The change list observed at `lastAmendedAt` (#2283) — most recent
   * observation only, not a history. `jsonb` because the shape is a small
   * open-ended list the FE renders; nothing queries inside it. PII-free by
   * construction (ids, SKUs, quantities and address FIELD NAMES only).
   */
  @Column({ type: 'jsonb', nullable: true })
  lastAmendmentChanges!: OrderAmendmentChange[] | null;

  /**
   * Denormalised reason of the order's currently-open hold (#2340), or `null`
   * when nothing holds it.
   *
   * **`order_holds` is the authority; this column is a CACHE.** It exists so the
   * derived-lifecycle `CASE` (#2309) and the `?phase=held` filter can answer
   * without joining `order_holds` per bucket — that `CASE` is already
   * non-sargable and `getManyAndCount()` evaluates it twice per request. On
   * drift the table wins and `orders.holds.reconcile` repairs the column; no
   * hold GATE may read it (the epic's L4 exit criterion).
   *
   * Written ONLY by `OrderHoldProjectionRepositoryPort.setActiveHoldReason`,
   * and deliberately excluded from `toOrm` + `upsert`'s column tuple — the
   * `cancelledAt` / `salesDocument*` single-writer precedent.
   *
   * Plain `text` with no check constraint, matching `salesDocumentBlockReason`:
   * the union is enforced in TypeScript, and `isHoldReason` coerces on read.
   */
  @Column({ type: 'text', nullable: true })
  @Index('IDX_order_records_active_hold', { where: '"activeHoldReason" IS NOT NULL' })
  activeHoldReason!: string | null;

  /**
   * The OMS inert states currently reported against this order (#2352,
   * Wave-2 product spec §4.2) — an array of `AuthorityAttentionEntry`, or NULL
   * when nothing is reported.
   *
   * **An ARRAY keyed by producer, not a scalar reason, and that is the whole
   * point.** #2100's single `salesDocumentBlockReason` is safe because ONE
   * authority re-decides the whole question on every order transition, so its
   * `null` is a complete statement. Here the writers are three unrelated
   * subsystems (the reservation ledger, routing, the execution handshake) and an
   * order can genuinely carry two states at once — one line unroutable, another
   * short. A level-triggered scalar would make each producer's "nothing is
   * wrong" honest about its own question and a lie about the others', so the
   * `Needs attention (N)` count would depend on which subsystem ran last.
   * `updateOmsAttention` therefore replaces or removes exactly ONE producer's
   * entry and leaves the rest alone.
   *
   * Sole writer `updateOmsAttention` — deliberately NOT round-tripped through
   * `toOrm`, for the reason the three `salesDocument*` columns are not.
   *
   * **No index, deliberately.** Nothing writes this column yet (its producers
   * are Wave-3 / the reservation-ledger and returns-custody bodies), so an index
   * added here would be permanently empty DDL sized against no real cardinality;
   * and a partial index over a hardcoded value list is exactly the shape that
   * silently went stale on `IDX_order_records_salesDocumentBlockReason` when
   * #2248 widened the union without touching the index. The producing issue adds
   * it, against its own data.
   */
  @Column({ type: 'jsonb', nullable: true })
  omsAttention!: AuthorityAttentionEntry[] | null;

  /**
   * Per-destination payment writeback record (#3963), keyed by destination
   * connection id: whether a payment that arrived after a shop got the order
   * reached that shop. It is also the at-most-once claim (a per-key
   * conditional `jsonb_set`). Sole writers `claimPaymentWriteback` /
   * `recordPaymentWriteback` / `markPaymentWritebackHandled`; deliberately NOT
   * round-tripped through `toOrm`, so a re-ingestion can never reset a claim.
   */
  @Column({ type: 'jsonb', nullable: true })
  paymentWriteback!: Record<string, unknown> | null;

  /**
   * What each connection answered to "this order shipped" (#4383), keyed by
   * connection id. Display state only. Sole writer `recordShippingNotice` (a
   * single-key `jsonb_set`); deliberately NOT round-tripped through `toOrm`, so
   * a re-ingestion can never overwrite it.
   */
  @Column({ type: 'jsonb', nullable: true })
  shippingNotice!: Record<string, unknown> | null;

  /**
   * Denormalised "a shop still shows this order unpaid and OpenLinker gave up"
   * flag (#3963), recomputed in the same statement as every write to
   * `paymentWriteback`. It exists so the orders-list filter and its count use a
   * tiny partial index instead of a jsonb scan (the #2943 pattern).
   */
  @Column({ type: 'boolean', default: false })
  paymentWritebackProblem!: boolean;

  /**
   * Why the fulfilment intercept HELD this order (#2396) — or NULL when it did
   * not, which is every install today.
   *
   * "Held" means `OrderSyncService` was never called, so the order was not
   * mirrored to any destination. Sole writer `updateFulfillmentBlock`, invoked
   * only by `OrderIngestionService` — deliberately NOT round-tripped through
   * `toOrm`, for the reason the three `salesDocument*` columns are not:
   * `persistOrder` runs BEFORE the intercept on every ingestion, so a
   * round-trip would null-then-reset the value and let a stale in-memory read
   * stomp a reason a peer transition just wrote.
   *
   * **Level-triggered, not sticky** (the #2100 discipline): the intercept
   * re-decides on every transition and the writer stores the answer INCLUDING
   * `null`, which is the only thing that clears a reason once the condition
   * resolves.
   *
   * **Covers fewer arms than #2396's text, on purpose.** The `ambiguous` arm
   * (two enabled routers on one source) writes NOTHING here, because #2352's
   * derived `'sourcing-ambiguous'` (A2-A) already surfaces at order grain with
   * `counted: true`; persisting it again would double-count
   * `Needs attention (N)`. `routed` writes nothing either — the work object is
   * the explanation, via `IFulfillmentWorkQueryService` (#2402). See
   * `fulfillment-block-reason.types.ts`.
   *
   * Plain `text` with no check constraint, matching `salesDocumentBlockReason`:
   * the union is enforced in TypeScript. Since #3485 the column is READ:
   * `OrderRecordRepository.toDomain` coerces it with `isFulfillmentBlockReason`
   * onto `OrderRecord.fulfillmentBlock`, so a value written by a newer release
   * and then rolled back reads as "nothing recognised" rather than widening the
   * union at runtime.
   *
   * **Indexed since #3558**, partial on `IS NOT NULL`
   * (`IDX_order_records_fulfillmentBlockReason`). #3485's reroute sweep could
   * live without one, keyset-paged by `internalOrderId`, but #3558 reads held
   * orders on every stock-change propagation, the hottest write path there is,
   * and a sequential scan there is the #2943 cost.
   */
  @Column({ type: 'text', nullable: true })
  fulfillmentBlockReason!: string | null;

  /**
   * When the current fulfilment hold began (#3485 review). Stamped only on
   * none -> held by `updateFulfillmentBlock`, so it survives a change of reason.
   * `null` for a row held before the column existed. Not round-tripped through
   * `toOrm` (single writer).
   */
  @Column({ type: 'timestamptz', nullable: true })
  fulfillmentBlockedAt!: Date | null;

  /**
   * PII-free elaboration of the reason above (ids and causes only). Free text,
   * rendered verbatim to the operator, never filtered on — so no index, the
   * same call as `salesDocumentBlockDetail`.
   */
  @Column({ type: 'text', nullable: true })
  fulfillmentBlockDetail!: string | null;

  /**
   * How a fulfilment routing decision narrowed this order's destination fan-out
   * (#2703 / #2704) — or NULL when it narrowed nothing, which is every order on
   * every install today, since no production caller populates
   * `OrderSyncRequest.destinationConnectionIds` yet.
   *
   * Distinct from `fulfillmentBlockReason` directly above, and the two are
   * MUTUALLY EXCLUSIVE by construction: that one records that the intercept HELD
   * the order so `OrderSyncService` was never called, this one records what
   * happened INSIDE it. `OrderIngestionService` clears this reason on the held
   * branch precisely so the pair can never both stand and describe one order two
   * ways — without that clear, a stale routing reason would sit beside a fresh
   * fulfilment block and assert "the router sent this nowhere" about an order
   * that is in fact held.
   *
   * The #2100 `salesDocument*` shape otherwise: `OrderSyncService` is the sole
   * writer, the value is level-triggered (re-decided on every run, `null`
   * clearing it), and both columns stay outside the ingestion write set so a
   * re-poll cannot reset them — `persistOrder` runs BEFORE the fan-out.
   *
   * `text` with no CHECK, matching `fulfillmentBlockReason`: the union is
   * enforced in TypeScript and coerced on read by `isDestinationRoutingBlockReason`,
   * so a value written by a newer release and rolled back reads as "nothing
   * recognised" rather than widening the union at runtime.
   *
   * **Indexed on `IS NOT NULL`, deliberately NOT over a value list.** Unlike the
   * two block columns above this one really is filtered and counted, so it earns
   * an index — but a partial index over a hardcoded reason list is exactly the
   * shape that silently went stale on `IDX_order_records_salesDocumentBlockReason`
   * when #2248 widened that union without touching the index. A NULL predicate
   * cannot go stale when the vocabulary widens, and is just as small: it matches
   * only routing-narrowed orders, i.e. no rows at all on every install today.
   */
  @Column({ type: 'text', nullable: true })
  destinationRoutingBlockReason!: string | null;

  /**
   * The account's own choice of shop decided where this order goes (ADR-093), so
   * it is never created in another one, even after the choice is cleared.
   * Written by `markSentToChosenShop` only, and omitted from `toOrm`.
   */
  @Column({ type: 'boolean', default: false })
  sentToChosenShop!: boolean;

  /**
   * PII-free elaboration of the reason above — connection ids and counts only,
   * built by `buildDestinationRoutingDetail`, which bounds it because the ids
   * come from a routing decision OpenLinker does not author and the value is
   * rendered verbatim to an operator. Free text, never filtered on, so no index
   * — the same call as `salesDocumentBlockDetail` / `fulfillmentBlockDetail`.
   */
  @Column({ type: 'text', nullable: true })
  destinationRoutingBlockDetail!: string | null;

  /**
   * Denormalized, diacritic-folded free-text search corpus (#3527) — order
   * number, buyer name, buyer email and every line SKU, space-joined; under
   * `OL_STORE_PII=false` the order number and SKUs only (#3507 G03-14).
   * Recomputed on EVERY write by `OrderRecordRepository.toOrm` (via
   * `deriveOrderSearchText`) and written by both halves of the
   * frozen-attribution upsert (#3507 G03-1), never incrementally maintained:
   * the snapshot it derives from is itself rewritten wholesale on every
   * ingestion, so a separate write path would only be a second place to
   * forget. The one out-of-band writer is `OrderSearchTextReindexService`,
   * which re-derives rows stored before the PII flag was turned off.
   *
   * `NOT NULL DEFAULT ''` rather than nullable — the `DestinationCategory.
   * searchText` precedent — so the trigram index and the `LIKE` predicate
   * never have to special-case a NULL. An order with no matchable text
   * (no order number captured, no buyer stored, no SKUs) legitimately carries
   * `''`, which no non-empty query can match.
   *
   * Backed by `IDX_order_records_searchText_trgm`, a GIN `gin_trgm_ops` index
   * (`docs/architecture-overview.md § Listings, destination taxonomy read
   * model` — the same precedent). The repository matches with `LIKE`, never
   * the `%` similarity operator, so correctness never depends on `pg_trgm`
   * being installed.
   *
   * Not domain data — deliberately absent from `OrderRecord` and from
   * `toDomain`, exactly as `DestinationCategory` drops its own `searchText`:
   * it is an index-serving derivation of fields the domain entity already
   * carries inside `orderSnapshot`.
   */
  @Column({ type: 'text', default: '' })
  searchText!: string;

  /**
   * Why OpenLinker deliberately did NOT route this order while the OMS is on
   * (#3455; also #3487 / #3488). `null` means routed, not yet decided, or the OMS
   * is off. Distinct from `fulfillmentBlockReason`: a skipped order is not held,
   * it follows today's path.
   *
   * Sole writer `updateFulfillmentRoutingSkipReason`, level-triggered by the
   * ingestion intercept and outside the ingestion write set. Plain `text` with no
   * check constraint - the union is enforced in TypeScript and coerced on read by
   * `isFulfillmentRoutingSkipReason`. No index: nothing filters on it yet.
   */
  @Column({ type: 'text', nullable: true })
  fulfillmentRoutingSkipReason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

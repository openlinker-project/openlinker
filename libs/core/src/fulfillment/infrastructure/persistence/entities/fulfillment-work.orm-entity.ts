/**
 * Fulfillment Work ORM Entity (#2392, ADR-054, DESIGN §5.2)
 *
 * The `fulfillment_works` table — an order's line-quantities grouped per
 * (location, delivery method), carrying two orthogonal state axes.
 *
 * **Every index is declared class-level with the SAME NAME the migration uses.**
 * The integration harness builds its schema by `synchronize`, not by migration,
 * so an unnamed decorator would produce a hash name there and the two schemas
 * would diverge on exactly the constraints an int-spec asserts.
 *
 * **Vocabulary columns are `varchar`, never a PG enum** — the house convention
 * (zero `CREATE TYPE … AS ENUM` in the tree): the union is enforced in
 * TypeScript, so widening it never needs an `ALTER TYPE` plus a coordinated
 * deploy. They are read back through the `is*` guards #2391 shipped.
 *
 * **`orderId` carries no foreign key.** It is a cross-aggregate reference by
 * value — the `order_changes` / `refund_records` / `returns.internalOrderId`
 * precedent — which avoids cross-table lock coupling on what is the hottest
 * write path in the wave. `assignedConnectionId` likewise: a work object must
 * outlive the connection that held it, so a deleted connection must not cascade
 * away fulfilment history.
 *
 * @module libs/core/src/fulfillment/infrastructure/persistence/entities
 */
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('fulfillment_works')
// AT-MOST-ONE packing actor (#2413, ADR-071 decision 2) — deliberately NOT the
// `CHK_fulfillment_holds_actor` XOR (`<>`, exactly one) this pair otherwise
// mirrors. A hold always has an actor; a WORK is created unpacked and spends
// most of its life that way, so both-NULL is the normal state here rather than
// an anomaly, and `<>` would refuse every INSERT the router makes. What the XOR
// buys is preserved exactly: "a 3PL packed this" and "a human packed it" can
// never be the same value. Both-NULL is admitted here because an OPEN work
// genuinely has no packer yet; what it must not survive is CLOSURE, which is
// the sibling constraint below. #2413 wrote here that no `packedAt` was added
// "because that would be a second completion instant competing with the model
// #2418 owns"; #2418 has since landed that model, and `parcelClosedAt` IS its
// instant — one completion instant on this table, not two. Declared under the
// SAME NAME as the migration, per this file's own naming discipline.
@Check(
  'CHK_fulfillment_works_packed_actor',
  'NOT ("packedByUserId" IS NOT NULL AND "packedByService" IS NOT NULL)'
)
// A CLOSED parcel must NAME someone (#2890 F1, spec § 2.7 G1). The constraint
// above admits both-NULL, which #2413 justified by saying `status` tells "not
// yet packed" apart from "packed, unattributed". #2418's `parcelClosedAt` is
// what actually answers that question, and it also made the bad state
// representable: closed, with neither actor — *packed, and we do not know by
// whom*. Together the two constraints are G1's "exactly one", scoped to
// closure, which is the only form of the XOR a table whose rows are created
// unpacked can satisfy.
//
// A SECOND named constraint rather than a widened one, departing deliberately
// from this tree's one-`@Check`-per-table habit: mutual exclusion and
// presence-on-closure quantify over different columns under different
// conditions and are fixed differently, so one predicate would report both
// faults under one name. See the migration for the full argument — and note
// the spelling is `NOT (… AND …)` only so the pair reads as one idiom.
@Check(
  'CHK_fulfillment_works_closed_parcel_actor',
  'NOT ("parcelClosedAt" IS NOT NULL AND "packedByUserId" IS NULL AND "packedByService" IS NULL)'
)
// An EXCLUSIVE assignment must name the packer it is exclusive TO (ADR-074).
// `selfServeEligible = false` on an unassigned row is a lock belonging to
// nobody — this file's repository closes that at both writers
// (`clearAssignment` resets the flag, `setSelfServeEligible(false)` is guarded
// on an assignee existing). THIRD named `@Check` on this table — see the
// sibling above for why they are separate rather than widened: this one
// quantifies over a different pair of columns, under a different condition,
// and is fixed differently.
//
// Declared under the SAME NAME as the migration, per this file's own naming
// discipline — the integration harness builds schema by `synchronize`, so an
// anonymous one would carry a hash name there and
// `fulfillment-work-migration-parity.int-spec.ts` compares CHECK definitions
// between the two schemas.
@Check(
  'CHK_fulfillment_works_exclusive_needs_packer',
  'NOT ("selfServeEligible" = false AND "assignedToUserId" IS NULL)'
)
// The grouping key. Its LEADING COLUMN serves every `WHERE "orderId" = ?`
// lookup, so there is deliberately no separate (orderId) index — the same
// argument this tree makes against a redundant index on `return_lines`.
// Non-unique on purpose: re-routing legitimately produces a second work row for
// the same (order, location, method) once the first is cancelled, and creation
// idempotency is #2395's to define rather than something to pre-empt with an
// index that is wrong in a way only discoverable months later.
@Index('IDX_fulfillment_works_grouping', ['orderId', 'locationId', 'deliveryMethod'])
// The executor worklist read. Partial: unassigned work is exactly the set this
// lookup can never match.
@Index('IDX_fulfillment_works_assigned_open', ['assignedConnectionId', 'status'], {
  where: '"assignedConnectionId" IS NOT NULL',
})
// ADR-054's timeout-as-rejection sweep scans `requestStatus = 'submitted' AND
// "updatedAt" < ?` across ALL connections. Without this it seq-scans the table
// forever — a defect that only appears under load. Created here although #2399
// owns the sweep: an index is cheap now and a second migration is not.
@Index('IDX_fulfillment_works_request_status', ['requestStatus', 'updatedAt'])
// Drives the sale-decrement reconcile sweep's lookback window + oldest-first order (#3629).
@Index('IDX_fulfillment_works_created_at', ['createdAt', 'id'])
// #2400's inbound-progress correlation read, deferred to #2399 because the
// writer owns the shape (see the `externalWorkId` column docblock for the
// per-connection-vs-intrinsic reasoning). Keyed `(assignedConnectionId,
// externalWorkId)` and NOT `externalWorkId` alone: the value is a THIRD PARTY's
// reference, so two holders may legitimately both mint `"1"`, and an unscoped
// lookup would correlate a webhook from one holder onto another's work.
// Partial: a work carrying no vendor reference is exactly the set this lookup
// can never match. Deliberately NON-unique — see the column docblock.
@Index('IDX_fulfillment_works_external_work_id', ['assignedConnectionId', 'externalWorkId'], {
  where: '"externalWorkId" IS NOT NULL',
})
export class FulfillmentWorkOrmEntity {
  /**
   * `ol_fulfillmentwork_*`, minted by the repository's own
   * `formatFulfillmentWorkId` — NOT by `formatInternalId`, which this leaf
   * cannot value-import from a sibling context. See that function for the
   * trade-off and for the spec that pins the two formats together.
   *
   * No `CoreEntityTypeValues` member and no `ENTITY_TYPE_ID_PREFIX` override are
   * added: that map is `Partial<Record<CoreEntityType, string>>`, so a prettier
   * prefix would first require widening a closed union shared by every adapter,
   * for a cosmetic gain. `returns` (`formatInternalId('Return')`) and inventory
   * locations take exactly this path.
   */
  /**
   * The PK constraint is NAMED to match the migration's `PK_fulfillment_works`.
   *
   * Without `primaryKeyConstraintName`, `synchronize` mints a hash name
   * (`PK_673ee84980642c53c5a5234501e`) while the migration uses the readable
   * one — the two schemas then differ on a constraint name, which is precisely
   * the drift `fulfillment-work-migration-parity.int-spec.ts` exists to catch,
   * and which it did catch. Same discipline as the named `@Check`/`@Index`
   * decorators on these entities.
   */
  @PrimaryColumn({ type: 'text', primaryKeyConstraintName: 'PK_fulfillment_works' })
  id!: string;

  /** By-value reference to `order_records.internalOrderId`. No FK — see the class docblock. */
  @Column({ type: 'text' })
  orderId!: string;

  /**
   * An `inventory_locations` row id. `null` means **not yet assigned**, never
   * "no location applies" — the router mints work before it has necessarily
   * resolved one, and an observation-only work object on an `omp_fulfilled`
   * topology may never acquire one.
   */
  @Column({ type: 'text', nullable: true })
  locationId!: string | null;

  /**
   * Opaque grouping key; `null` = not yet resolved. `text` rather than
   * `varchar(N)`: the value is adapter-supplied and ADR-054 keeps delivery
   * vocabulary out of this grain, so any length cap is a guess that fails at
   * insert.
   */
  @Column({ type: 'text', nullable: true })
  deliveryMethod!: string | null;

  /** The holder. `null` before assignment and again after a rejection. */
  @Column({ type: 'uuid', nullable: true })
  assignedConnectionId!: string | null;

  /**
   * A supervisor's advisory pre-assignment of this parcel to a specific
   * PACKER (ADR-074, #3336) — a distinct axis from `assignedConnectionId`
   * (ADR-054's HOLDER connection, the executor). `null` = unassigned.
   * `uuid`, matching the sibling `packedByUserId` column on this table.
   */
  @Column({ type: 'uuid', nullable: true })
  assignedToUserId!: string | null;

  /**
   * Whether a packer OTHER than `assignedToUserId` may still claim this
   * parcel. `true` (the default) is ADR-074's advisory reading — a
   * locked-to-one-packer assignment is the exception an operator opts into,
   * not the default. Enforcement of `false` lives in
   * `BenchParcelService.verifyUnit` (#3337) — a human-packer guard, not
   * `FulfillmentHandshakeService`, which negotiates with holder connections
   * (ADR-054's executor axis, #2399) and has no concept of an acting user;
   * this column only records the decision.
   *
   * **`clearAssignment` resets this to `true` in the same statement that
   * nulls `assignedToUserId`.** The flag is a decision about the packer being
   * cleared, not a standing property of the parcel — leaving it behind would
   * lock the NEXT assignee to an exclusivity nobody chose for them. See
   * `CHK_fulfillment_works_exclusive_needs_packer` above, which is the
   * DB-level backstop for the one representable-and-wrong shape this leaves:
   * an exclusive lock with nobody assigned to hold it.
   */
  @Column({ type: 'boolean', default: true })
  selfServeEligible!: boolean;

  /**
   * When this work object last BECAME unassigned (#3424, mockup-parity epic
   * #3401) — set alongside `assignedToUserId` going `null` (creation with no
   * pre-assignment counts), cleared back to `null` the moment a supervisor
   * assigns it. Feeds the Assign Packing Work board's "oldest unassigned"
   * metric (#3428), which needs a durable instant rather than a value
   * re-derived from `updatedAt` — a column this table's five writers touch
   * for unrelated reasons.
   *
   * No index: read only as part of the operator worklist projection (#3425),
   * already narrowed to unassigned rows by `assignedToUserId IS NULL` — an
   * index nothing else reads is cost on every write to this table.
   */
  @Column({ type: 'timestamptz', nullable: true })
  unassignedSince!: Date | null;

  /** `FulfillmentWorkStatus`. Narrowed on read by `isFulfillmentWorkStatus`. */
  @Column({ type: 'varchar', length: 32, default: 'open' })
  status!: string;

  /** `FulfillmentRequestStatus`. Narrowed on read by `isFulfillmentRequestStatus`. */
  @Column({ type: 'varchar', length: 32, default: 'unsubmitted' })
  requestStatus!: string;

  /**
   * Monotonic, incremented ONLY by a router-driven re-request (#2399) — never by
   * the job-runner attempt, which changes on exactly the retries the
   * idempotency key must survive.
   */
  @Column({ type: 'integer', default: 0 })
  assignmentAttempt!: number;

  /** `FulfillmentCancellationReason`. Required whenever `status` is `cancelled`. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  cancellationReason!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  /** At-most-once relay marker. Claimed by #2401; #2392 never writes it. */
  @Column({ type: 'timestamptz', nullable: true })
  dispatchRelayedAt!: Date | null;

  /**
   * When an operator pushed this work object ahead of deadline order (#2416,
   * spec D22). `null` means it is in ordinary deadline order.
   *
   * ONE column, because D22 asks for one flag and one sort key and explicitly
   * *"adds no concept to the model"*. It is both: the presence answers "is this
   * expedited", and the instant is the tiebreak between two expedited parcels —
   * first pushed, first out — which a boolean could not supply.
   *
   * **No index.** Nothing orders by this column in SQL: the bench's sort key is
   * the ORDER's `dispatchByAt`, which lives in another context, so the ordering
   * happens above the query (see `BenchWorkService`). An index nothing reads is
   * cost, and the day a SQL `ORDER BY` arrives is the day to add one.
   *
   * Reversible by construction — `release_expedite` writes `null` back — because
   * D22 is explicit that a permanent override would be a second deadline system.
   * It carries no actor column: B5 requires the expedite to be VISIBLE and
   * REVERSIBLE, not attributed, and a column nothing reads is the same cost as
   * an index nothing reads.
   */
  @Column({ type: 'timestamptz', nullable: true })
  expeditedAt!: Date | null;

  /**
   * The HOLDER's acceptance instant — and the at-most-once CLAIM column for
   * acceptance (#2399, ADR-054).
   *
   * `fulfillment-request-status.types.ts` states the contract verbatim: ADR-054
   * makes acceptance a conditional claim (`WHERE "acceptedAt" IS NULL`), so at
   * most one holder can accept. `recordAcceptance` carries that guard, and it is
   * the guard that survives a future writer moving `requestStatus` without going
   * through that method.
   *
   * Nullable because the VALUE is the holder's own instant and stays `null` when
   * the holder reports none (`FulfillmentRequestResult` property (e) — OL's
   * clock is not a witness to a third party's act). At-most-once therefore comes
   * from the conditional UPDATE, never from the column being populated.
   */
  @Column({ type: 'timestamptz', nullable: true })
  acceptedAt!: Date | null;

  /**
   * The holder's own reference for the work, `null` when it assigns none.
   *
   * Persisted here because it arrives on the `accepted` arm of
   * `FulfillmentRequestResult` and is on that arm's allowlist — #2398 states
   * that a field an adapter adds there is a field core may persist, so this one
   * is admitted deliberately rather than by spread. #2400 reads it to correlate
   * inbound progress back to a work row.
   *
   * ## Intrinsic to the ROW, not a per-connection side table (#2400 deferred
   * this shape here, because the writer knows)
   *
   * Acceptance is an at-most-once claim (`WHERE "acceptedAt" IS NULL`), so at
   * any moment exactly ONE holder has accepted a given work. The reference is
   * therefore a property of this row and needs no `(workId, connectionId)`
   * child table — which would additionally have to answer "which of these is
   * current?" on every read, a question the claim already answers.
   *
   * ## But the LOOKUP is per-connection, which is why the index is composite
   *
   * The value is minted by a third party. Two holders may legitimately both
   * call their first job `"1"`, so a lookup on `externalWorkId` alone would
   * correlate a webhook from one holder onto another holder's work — a
   * cross-tenant misattribution with no error anywhere. `#2400` must therefore
   * resolve `(assignedConnectionId, externalWorkId)`, which is what
   * `IDX_fulfillment_works_external_work_id` serves.
   *
   * ## Non-unique, deliberately
   *
   * Uniqueness is not OL's to assert on a vendor's behalf: nothing in the
   * contract stops a holder reusing a reference after a cancellation, and a
   * unique index would then REFUSE a legitimate acceptance — failing the write
   * that records a real-world commitment, which is the worse direction. The
   * partial-uniqueness-on-live-states shape does not rescue it either, since
   * OL cannot know the vendor retired the old reference. #2400 disambiguates on
   * read by preferring the live row.
   */
  @Column({ type: 'text', nullable: true })
  externalWorkId!: string | null;

  /**
   * Optimistic-concurrency token (#2406). Deliberately a plain integer column
   * and NOT TypeORM's `@VersionColumn`: that decorator only increments on a
   * full-entity `save()`, and this aggregate is written exclusively by narrow
   * conditional UPDATEs, which it would never observe. Each transition carries
   * `version = version + 1` in its own `SET`.
   *
   * `assignToPacker` / `clearAssignment` / `setSelfServeEligible` (#3336) bump
   * it too, deliberately — the row genuinely changed. The consequence is felt
   * by a packer mid-parcel: a supervisor's staffing decision on this work
   * object (a reassignment, or flipping `selfServeEligible`) invalidates the
   * token the bench is holding, so that packer's next action answers 409 via
   * `supportedActions` / `expectedVersion` and must re-fetch.
   */
  @Column({ type: 'integer', default: 0 })
  version!: number;

  /**
   * OL user id of whoever closed this work object's packing phase (#2413).
   * `null` when a service packed it, or when nothing has.
   *
   * **`uuid`, deliberately diverging from `fulfillment_holds.placedByUserId`,
   * which is `text`.** The shape and the name discipline are copied from that
   * pair; the TYPE is not, and the reason is D4: the order-grain fact is
   * DERIVED from this column, and its target `order_records.packedByUserId`
   * (#2287) is `uuid`. A `text` source can hold a value the derivation target
   * cannot store — a failure that would surface in #2418's writer, far from the
   * column that admitted it. Nothing derives from `placedByUserId`, so the
   * holds precedent is not load-bearing in the same way. `packedByService`
   * stays `text`, because a service NAME is free-form: the two columns are two
   * different kinds of value and the split types say so.
   *
   * No FK to `users`, matching both precedents: a dangling id from a deleted
   * user is the honest outcome for an audit fact, and this table carries
   * cross-aggregate references by value throughout.
   *
   * **The last verifier owns the parcel** (spec D13, a consequence of D18's
   * auto-close). Under roaming benches this can be someone who checked one item
   * of five, so a reader must NOT take this field as a complete account of who
   * handled the box — the verification ledger holds the rest.
   *
   * **Grain is per work, per phase** (spec D4). This column is the detailed
   * answer; `order_records.packedAt` / `packedByUserId` (#2287) is the order's
   * single one, and since #2890 the bench DERIVES it — closing a parcel calls
   * `IOrderRecordService.markPacked`, whose `WHERE packedAt IS NULL` guard is
   * D10's first-writer-wins. So a split order names one packer at the order
   * grain and drops the other, which is exactly why the grain here is per work
   * and why that derivation can never be reversed: the order fact is not a
   * rival to this one, and nothing recomputes this column from it.
   *
   * The join lives in `apps/api/src/bench`, not here: this context is a
   * registered zero-sibling-edge leaf and may not read `orders` (ADR-053).
   *
   * Written by #2418's `claimParcelClose`, in the same guarded UPDATE as
   * `parcelClosedAt` below — never on its own, so the pair cannot disagree, and
   * `CHK_fulfillment_works_closed_parcel_actor` refuses the row if it ever were.
   */
  @Column({ type: 'uuid', nullable: true })
  packedByUserId!: string | null;

  /**
   * Name of the service that packed this work object (#2413). `null` when a
   * human packed it, or when nothing has. Never set alongside
   * `packedByUserId` — see `CHK_fulfillment_works_packed_actor` on the class.
   *
   * Nothing writes it yet; the column exists for a non-bench packer that does
   * not exist. Whoever adds one must set it AT THE CLOSE, because
   * `CHK_fulfillment_works_closed_parcel_actor` (#2890) refuses a closed parcel
   * naming neither actor — a service close can no longer leave this null.
   */
  @Column({ type: 'text', nullable: true })
  packedByService!: string | null;

  /**
   * When the last verification shut the box at the pack bench (#2418, spec D18),
   * or `null` while it is open.
   *
   * **The parcel closes on the last verification, with no confirmation step**,
   * so this is written as a CONSEQUENCE of a verification and never by a commit
   * control — there is none anywhere on that surface. `claimParcelClose` writes
   * it under `WHERE "parcelClosedAt" IS NULL`, which is the at-most-once claim
   * that keeps `packedByUserId` unambiguous when two completing verifications
   * race; `reopenParcel` clears it under the mirror guard (E6/D19).
   *
   * **Distinct from `status = 'closed'`**, which is the executor finishing the
   * whole job. A packed parcel still has to be labelled and leave, so packing is
   * a part of that job rather than the end of it, and conflating the two would
   * make a box that cannot ship read as complete.
   *
   * No index: the one predicate that reads it is the bench's unlabelled-parcel
   * list, which is already narrowed to one executor's accepted work — an index
   * nothing else reads is cost on every write to this table.
   */
  @Column({ type: 'timestamptz', nullable: true })
  parcelClosedAt!: Date | null;

  /**
   * When this parcel's invoice was FIRST printed at the bench (pack-bench completion), or
   * `null` if never. Fill-in-when-NULL — `markInvoicePrinted` writes it
   * `WHERE "invoicePrintedAt" IS NULL`, so a reprint never moves it: the
   * question is "was it ever printed", and a later value would make a reprint
   * look like the original print.
   *
   * Deliberately does NOT bump `version`: nothing in `supportedActions` or the
   * ADR-052 authority matrix gates on it, so it is a DISPLAY-ONLY fact — the
   * `fulfilledQuantity` precedent one row up on this file's own writer table.
   *
   * No index: the one thing that reads it is the bench's own parcel
   * projection, keyed on `id` already.
   */
  @Column({ type: 'timestamptz', nullable: true })
  invoicePrintedAt!: Date | null;

  /**
   * When this parcel's shipping label was FIRST fetched for printing (pack-bench completion),
   * or `null` if never. Same fill-in-when-NULL reading and the same
   * display-only, no-version-bump treatment as `invoicePrintedAt`.
   *
   * Stamped from `GET /shipments/:id/label` — a route in a SIBLING context
   * (`shipping`), which resolves this work id off `Shipment.fulfillmentWorkId`
   * (#2402) and calls back into this aggregate's own write seam. That call
   * crosses no forbidden edge: `shipping` already depends on `fulfillment`
   * (see `docs/architecture-overview.md § Cross-context dependencies in
   * core`), and this leaf still injects nothing from `shipping` — the fact
   * arrives as an argument (a work id), exactly as ADR-053 requires.
   */
  @Column({ type: 'timestamptz', nullable: true })
  labelPrintedAt!: Date | null;

  /**
   * When the parcel's packing slip (a gift order's priceless slip) was FIRST fetched for
   * printing at the bench (#4369), or `null`. Same fill-in-when-NULL, display-only,
   * no-version-bump reading as `labelPrintedAt`. Sole writer `markSlipPrinted`.
   */
  @Column({ type: 'timestamptz', nullable: true })
  slipPrintedAt!: Date | null;

  /**
   * When this parcel's buyer note was FIRST acknowledged at the bench (#3538,
   * D12), or `null`. Fill-in-when-NULL - `acknowledgeBuyerNote` writes it
   * `WHERE "buyerNoteAcknowledgedAt" IS NULL` together with the actor - and, like
   * `invoicePrintedAt`, DOES NOT bump `version`: display-only, gates nothing.
   */
  @Column({ type: 'timestamptz', nullable: true })
  buyerNoteAcknowledgedAt!: Date | null;

  /** Who acknowledged it; no FK, like every user-id reference on this table. */
  @Column({ type: 'varchar', nullable: true })
  buyerNoteAcknowledgedByUserId!: string | null;

  /**
   * When an operator declared this parcel finished and off the bench (pack-bench completion)
   * — the explicit completion act the `W3401` completion research found missing:
   * everything after the last scan (label applied, invoice inside, box on the
   * trolley) was previously invisible. `null` until that act.
   *
   * At-most-once CLAIM column, in the `claimParcelClose` /
   * `claimDispatchRelay` family: `claimCompletion` writes it under `WHERE
   * "completedAt" IS NULL AND "parcelClosedAt" IS NOT NULL`, so a parcel
   * cannot be completed twice and cannot be completed before it is packed.
   * It DOES bump `version` — unlike the two print columns above, a completion
   * is the terminal legality-gated act on this surface and a client polling
   * the parcel must see it as a state change.
   */
  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  /**
   * Who declared the completion (pack-bench completion). `null` until `completedAt` is set,
   * and written in the SAME statement as it, so the two can never disagree.
   *
   * `uuid`, matching the sibling `packedByUserId` column on this table (users
   * are `@PrimaryGeneratedColumn('uuid')` rows). No FK — the by-value
   * reference this whole table carries throughout — and no service-actor
   * counterpart: a completion is always an operator act at a terminal in front
   * of the parcel, never something a background process performs.
   *
   * No index: nothing looks up "which parcels did this user complete",
   * matching `packedByUserId`'s own policy — an index nothing reads is cost on
   * every write to an already five-writer table (REVIEW C10).
   */
  @Column({ type: 'uuid', nullable: true })
  completedByUserId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

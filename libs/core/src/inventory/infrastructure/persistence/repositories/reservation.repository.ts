/**
 * Reservation Repository (#2343, ANALYSIS-1032 § 6I, REVIEW § 3 H9)
 *
 * The write half of OpenLinker's advisory reservation ledger. Every state
 * transition here is a **guarded conditional UPDATE** — `UPDATE … WHERE
 * <precondition> RETURNING`, with `affected > 0` as the answer — and every way
 * one can match nothing raises a **named domain error**. An unlocked
 * read-then-act is the defect shape § 6I exists to replace, and the failure mode
 * of getting it wrong is an oversell, so nothing here reads a value and then
 * decides on it in application code.
 *
 * Two structural notes:
 *
 * - **`claimHeld` owns the ledger row AND the counter, in one transaction.**
 *   Keeping `inventory_items.olReservedQuantity` consistent with the ledger is
 *   this repository's own invariant, not caller policy — so the caller supplies
 *   the DESIRED quantity and the delta is computed here. Get-or-create and
 *   delta-adjust fall out of one operation, and no caller is in a position to
 *   forget the transaction.
 * - **Raw SQL, not the query builder, for the two guarded statements.** The
 *   guards read a column against an expression over another column and a
 *   correlated sub-select, and need `GREATEST`; the builder cannot express
 *   either without a raw fragment anyway. Every value is a bound parameter —
 *   nothing is interpolated.
 * - **The admission guard's subtrahend is `atpEffect`-SCOPED, not the counter**
 *   (#2628 review). `olReservedQuantity` legitimately sums holds of both stamps,
 *   so guarding on it lets a `diagnostic` hold refuse a reservation — which is
 *   the one thing that stamp exists to promise it will never do. See
 *   `publishedReservedSum`.
 *
 * @module libs/core/src/inventory/infrastructure/persistence/repositories
 * @implements {ReservationRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager} from 'typeorm';
import { DataSource, In, LessThan, QueryFailedError, Repository } from 'typeorm';
import { ReservationOrmEntity } from '../entities/reservation.orm-entity';
import { Reservation } from '../../../domain/entities/reservation.entity';
import type { ReservationRepositoryPort } from '../../../domain/ports/reservation-repository.port';
import { InsufficientAvailabilityError } from '../../../domain/exceptions/insufficient-availability.error';
import { ReservationLedgerConstraintError } from '../../../domain/exceptions/reservation-ledger-constraint.error';
import { ReservationNotHeldError } from '../../../domain/exceptions/reservation-not-held.error';
import { ReservationPositionUnavailableError } from '../../../domain/exceptions/reservation-position-unavailable.error';
import { publishedReservedSum } from '../sql/published-reserved-sum';
import type {
  HeldReservationForVariant,
  ExtendReservationExpiryInput,
  ReleaseReservationInput,
  ReservationClaimInput,
  ReservationClaimOutcome,
  ReservationKey,
} from '../../../domain/types/reservation.types';

/** Shape of a `reservations` row as the driver returns it from raw SQL. */
interface ReservationRow {
  id: string;
  orderRecordId: string;
  orderLineId: string;
  inventoryItemId: string;
  quantity: number | string;
  status: string;
  expiresAt: Date | string;
  atpEffect: string;
  closedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

@Injectable()
export class ReservationRepository implements ReservationRepositoryPort {
  constructor(
    @InjectRepository(ReservationOrmEntity)
    private readonly repository: Repository<ReservationOrmEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async claimHeld(
    claims: readonly ReservationClaimInput[],
  ): Promise<readonly ReservationClaimOutcome[]> {
    if (claims.length === 0) {
      // No transaction for no work. A caller passing an empty set is legitimate
      // (an order whose every line resolved to nothing reservable), not an edge
      // case worth a round trip.
      return [];
    }

    for (const claim of claims) {
      if (!Number.isInteger(claim.quantity) || claim.quantity <= 0) {
        // Guarded before any statement, and before the transaction: the
        // `CHK_reservations_quantity_positive` constraint is the hard floor, but
        // a caller deserves a message naming the offending line rather than a
        // constraint name.
        throw new RangeError(
          `Reservation quantity must be a positive integer (order ${claim.orderRecordId}, ` +
            `line ${claim.orderLineId}): received ${String(claim.quantity)}`,
        );
      }
    }

    // MANDATORY, not stylistic (§ 6I): two multi-line orders touching the same
    // positions in opposite input order deadlock without a common lock order.
    // Sorted on a copy — mutating a caller's array would be a side effect on an
    // input typed `readonly`.
    const ordered = [...claims].sort((a, b) =>
      a.inventoryItemId < b.inventoryItemId ? -1 : a.inventoryItemId > b.inventoryItemId ? 1 : 0,
    );

    return this.translate(() =>
      this.dataSource.transaction(async (manager) => {
        const outcomes: ReservationClaimOutcome[] = [];
        for (const claim of ordered) {
          outcomes.push(await this.claimOne(manager, claim));
        }
        return outcomes;
      }),
    );
  }

  async releaseHeld(input: ReleaseReservationInput): Promise<Reservation> {
    return this.translate(() =>
      this.dataSource.transaction(async (manager) => {
        // The LEDGER row is the guard, not the counter. § 6I places the
        // predicate on `inventory_items ... WHERE olReservedQuantity >= $q`;
        // that is wrong once a reconciler exists, because the ledger is
        // authoritative and a corrected counter would make the counter-side
        // predicate report "not held" about a row that plainly is.
        const rows = await this.raw<ReservationRow>(
          manager,
          `UPDATE "reservations"
              SET "status" = $4, "closedAt" = now(), "updatedAt" = now()
            WHERE "orderRecordId" = $1
              AND "orderLineId" = $2
              AND "inventoryItemId" = $3
              AND "status" = 'held'
        RETURNING *`,
          [input.orderRecordId, input.orderLineId, input.inventoryItemId, input.terminalStatus],
        );

        const released = rows[0];
        if (!released) {
          // Raised rather than treated as an idempotent no-op: a double release
          // that quietly succeeded is indistinguishable from a real one, and the
          // second decrement is exactly how the counter drifts below the ledger.
          throw new ReservationNotHeldError(
            input.orderRecordId,
            input.orderLineId,
            input.inventoryItemId,
          );
        }

        const quantity = Number(released.quantity);

        // `GREATEST(0, …)` because a reconciler may already have corrected the
        // counter (§ 6I); the CHECK stays the hard floor beneath it. No guard is
        // needed on this statement — the ledger flip above already established
        // that exactly one release is happening.
        await this.raw(
          manager,
          `UPDATE "inventory_items"
              SET "olReservedQuantity" = GREATEST(0, "olReservedQuantity" - $2)
            WHERE "id" = $1`,
          [input.inventoryItemId, quantity],
        );

        return this.toDomain(released);
      }),
    );
  }

  async extendHeldExpiry(input: ExtendReservationExpiryInput): Promise<Reservation> {
    return this.translate(() =>
      this.dataSource.transaction(async (manager) => {
        // Guarded on `status = 'held'` exactly as `releaseHeld` is: a row that
        // went terminal between the sweep's page read and this write must not be
        // resurrected into a live hold.
        //
        // `atpEffect` is deliberately absent from the SET list — it is immutable
        // (ADR-061 decision 1), and rewriting it would move a published quantity
        // with no audit trail. No counter moves either: an extension changes WHEN
        // the units stop being claimed, never HOW MANY.
        const rows = await this.raw<ReservationRow>(
          manager,
          `UPDATE "reservations"
              SET "expiresAt" = $4, "updatedAt" = now()
            WHERE "orderRecordId" = $1
              AND "orderLineId" = $2
              AND "inventoryItemId" = $3
              AND "status" = 'held'
        RETURNING *`,
          [input.orderRecordId, input.orderLineId, input.inventoryItemId, input.expiresAt],
        );

        const extended = rows[0];
        if (!extended) {
          throw new ReservationNotHeldError(
            input.orderRecordId,
            input.orderLineId,
            input.inventoryItemId,
          );
        }

        return this.toDomain(extended);
      }),
    );
  }

  async listHeldExpiredBefore(before: Date, limit: number): Promise<readonly Reservation[]> {
    const entities = await this.translate(() =>
      this.repository.find({
        where: { status: 'held', expiresAt: LessThan(before) },
        // Longest-overdue first, so a persistently failing tail cannot starve
        // the holds that have been expired the longest.
        order: { expiresAt: 'ASC' },
        take: limit,
      }),
    );
    return entities.map((entity) => this.toDomainFromEntity(entity));
  }

  async findHeld(key: ReservationKey): Promise<Reservation | null> {
    const entity = await this.translate(() =>
      this.repository.findOne({
        where: {
          orderRecordId: key.orderRecordId,
          orderLineId: key.orderLineId,
          inventoryItemId: key.inventoryItemId,
          status: 'held',
        },
      }),
    );
    return entity ? this.toDomainFromEntity(entity) : null;
  }

  async listHeldByOrderRecordId(
    orderRecordId: string,
    orderLineIds?: readonly string[]
  ): Promise<readonly Reservation[]> {
    if (orderLineIds !== undefined && orderLineIds.length === 0) return [];
    const entities = await this.translate(() =>
      this.repository.find({
        where: {
          orderRecordId,
          status: 'held',
          ...(orderLineIds !== undefined ? { orderLineId: In([...orderLineIds]) } : {}),
        },
        order: { inventoryItemId: 'ASC' },
      }),
    );
    return entities.map((entity) => this.toDomainFromEntity(entity));
  }

  async listHeldByVariantIds(
    variantIds: readonly string[],
    perVariantLimit: number
  ): Promise<readonly HeldReservationForVariant[]> {
    if (variantIds.length === 0) return [];

    // A window function, because "newest N per variant" cannot be a plain
    // LIMIT. Every value is a bound parameter; table names are literals.
    const rows = await this.translate(() =>
      this.repository.query(
        `SELECT t."productVariantId", t."orderRecordId", t."quantity", t."atpEffect",
                t."expiresAt", t."createdAt"
           FROM (
             SELECT inv."productVariantId" AS "productVariantId",
                    r."orderRecordId", r."quantity", r."atpEffect", r."expiresAt", r."createdAt",
                    ROW_NUMBER() OVER (
                      PARTITION BY inv."productVariantId"
                      ORDER BY r."createdAt" DESC, r."id" ASC
                    ) AS rn
               FROM "reservations" r
               JOIN "inventory_items" inv ON inv."id" = r."inventoryItemId"
              WHERE r."status" = 'held'
                AND inv."isStale" = false
                AND inv."productVariantId" = ANY($1)
           ) t
          WHERE t.rn <= $2
          ORDER BY t."productVariantId", t."createdAt" DESC`,
        [[...variantIds], perVariantLimit]
      ) as Promise<
        {
          productVariantId: string;
          orderRecordId: string;
          quantity: number | string;
          atpEffect: HeldReservationForVariant['atpEffect'];
          expiresAt: Date | string;
          createdAt: Date | string;
        }[]
      >
    );
    return rows.map((row) => ({
      productVariantId: row.productVariantId,
      orderRecordId: row.orderRecordId,
      quantity: Number(row.quantity),
      atpEffect: row.atpEffect,
      expiresAt: new Date(row.expiresAt),
      createdAt: new Date(row.createdAt),
    }));
  }

  async promoteHeldToPublished(orderRecordId: string): Promise<number> {
    const rows = await this.translate(() =>
      this.dataSource.transaction((manager) =>
        this.raw<{ id: string }>(
          manager,
          `UPDATE "reservations"
              SET "atpEffect" = 'published', "updatedAt" = now()
            WHERE "orderRecordId" = $1
              AND "status" = 'held'
              AND "atpEffect" = 'diagnostic'
        RETURNING "id"`,
          [orderRecordId],
        ),
      ),
    );
    return rows.length;
  }

  async listByOrderRecordId(orderRecordId: string): Promise<readonly Reservation[]> {
    const entities = await this.translate(() =>
      this.repository.find({
        where: { orderRecordId },
        order: { inventoryItemId: 'ASC' },
      }),
    );
    return entities.map((entity) => this.toDomainFromEntity(entity));
  }

  /**
   * One line of a claim, inside the caller's transaction.
   *
   * Insert-then-recover (the `IdentifierMappingService` idiom): a conflict on
   * the partial unique index is a SUCCESS — an existing held row for the same
   * key is a granted reservation, which is what makes an ingestion crash after
   * `claimHeld` resumable rather than wedging the order behind a false
   * "insufficient stock" (ADR-061 amendment 2).
   */
  private async claimOne(
    manager: EntityManager,
    claim: ReservationClaimInput,
  ): Promise<ReservationClaimOutcome> {
    // The INSERT reaches the FK before the guarded add can classify anything, so
    // a position that does not exist surfaces here as a constraint violation and
    // NOT through `applyGuardedAdd`'s probe. Translated at this one site so the
    // caller still receives the named, operator-actionable
    // `ReservationPositionUnavailableError('missing')` the port documents —
    // rather than `ReservationLedgerConstraintError`, which means "a guard that
    // should have made this unreachable did not hold", i.e. a defect signal.
    const inserted = await this.insertHeld(manager, claim);

    let row = inserted[0];
    let previousQuantity = 0;

    if (!row) {
      // Conflict: recover the winner. `atpEffect` and `expiresAt` are NOT
      // rewritten — the stamp is immutable per reservation (ADR-061 decision 1),
      // and extending an expiry is #2349's state-dependent sweep, never a side
      // effect of re-reserving.
      const existing = await this.raw<ReservationRow>(
        manager,
        `SELECT * FROM "reservations"
          WHERE "orderRecordId" = $1 AND "orderLineId" = $2
            AND "inventoryItemId" = $3 AND "status" = 'held'
          FOR UPDATE`,
        [claim.orderRecordId, claim.orderLineId, claim.inventoryItemId],
      );
      const found = existing[0];
      if (!found) {
        // The conflicting row was terminalised between the INSERT and this read.
        // Reported as a constraint anomaly rather than retried in place: a retry
        // loop here would be an unbounded read-then-act, and the caller's job
        // retry re-enters the whole transaction cleanly.
        throw new ReservationLedgerConstraintError('UQ_reservations_active_line');
      }
      row = found;
      previousQuantity = Number(found.quantity);
    }

    const delta = claim.quantity - previousQuantity;

    if (delta === 0) {
      // An identical repeat touches the counter not at all. This is what makes
      // #2344's crash-resume safe: replaying a reserve cannot double-increment.
      return { reservation: this.toDomain(row), previousQuantity, deltaApplied: 0, remainingAtp: null };
    }

    if (delta > 0) {
      const remainingAtp = await this.applyGuardedAdd(manager, claim, row.id, delta);
      const updated = await this.setQuantity(manager, row.id, claim.quantity);
      return {
        reservation: this.toDomain(updated),
        previousQuantity,
        deltaApplied: delta,
        remainingAtp,
      };
    }

    // A narrowing — the source amended the line down. Released units can never
    // fail on availability, so this takes the clamped decrement, not the guard.
    await this.raw(
      manager,
      `UPDATE "inventory_items"
          SET "olReservedQuantity" = GREATEST(0, "olReservedQuantity" - $2)
        WHERE "id" = $1`,
      [claim.inventoryItemId, -delta],
    );
    const updated = await this.setQuantity(manager, row.id, claim.quantity);
    return {
      reservation: this.toDomain(updated),
      previousQuantity,
      deltaApplied: delta,
      remainingAtp: null,
    };
  }

  /**
   * The ledger INSERT, with the one constraint that is NOT a defect signal
   * translated at the point it can still name the position.
   */
  private async insertHeld(
    manager: EntityManager,
    claim: ReservationClaimInput,
  ): Promise<ReservationRow[]> {
    try {
      return await this.raw<ReservationRow>(
        manager,
        `INSERT INTO "reservations"
         ("orderRecordId", "orderLineId", "inventoryItemId", "quantity",
          "status", "expiresAt", "atpEffect")
       VALUES ($1, $2, $3, $4, 'held', $5, $6)
       ON CONFLICT DO NOTHING
    RETURNING *`,
        [
          claim.orderRecordId,
          claim.orderLineId,
          claim.inventoryItemId,
          claim.quantity,
          claim.expiresAt,
          claim.atpEffect,
        ],
      );
    } catch (error) {
      // Matched on the SQLSTATE class (`23503`, foreign_key_violation), not on
      // the constraint name: the integration harness builds its schema by
      // `synchronize`, which mints a hashed FK name, so a name match would hold
      // under the migration-built schema and silently miss under the harness —
      // i.e. exactly backwards from where a test could catch it.
      if (error instanceof QueryFailedError && this.sqlStateOf(error) === '23503') {
        throw new ReservationPositionUnavailableError(claim.inventoryItemId, 'missing');
      }
      throw error;
    }
  }

  /**
   * § 6I's guarded reserve, with its subtrahend scoped by `atpEffect`.
   *
   * § 6I wrote the predicate against the raw counter
   * (`availableQuantity - olReservedQuantity >= $q`). That is wrong once a
   * second stamp exists: `olReservedQuantity` sums `published` and `diagnostic`
   * holds alike, so on the DEFAULT `omp_fulfilled` topology — where every hold
   * is `diagnostic`, nothing OL publishes moves, and no shipped closer runs —
   * the counter climbs for the life of the install until this guard starts
   * refusing perfectly ordinary orders on stock that is plainly there. A
   * `diagnostic` hold must never refuse a reservation; the subtrahend is
   * therefore `publishedReservedSum`, not the counter.
   *
   * The counter is still what MOVES: it is the denormalised total of both
   * stamps and every stamp's units belong in it. Only the *guard* narrows.
   *
   * The claim's OWN row is excluded from the sum. `claimOne` writes the ledger
   * row before it moves the counter, so this claim's units are already inside
   * the sum by the time the guard runs — without the exclusion the guard would
   * test the claim against itself. Excluding it also makes the predicate the
   * exact `atpEffect`-scoping of the pre-existing one: the old
   * `available - counter_total >= delta` is algebraically
   * `available - others_all >= quantity`, so testing the DESIRED quantity
   * against the OTHER holds changes the scope and nothing else.
   *
   * Zero rows means the position is missing, stale, or short of units — three
   * different operator situations, discriminated by a follow-up read that runs
   * ONLY on this failure path. That read is deliberately unlocked: a race can
   * mislabel an already-failing claim, but can never turn a failure into a
   * success (the guard already decided that), and `FOR SHARE` here would put a
   * lock on the failure path of the hottest write in the system.
   */
  private async applyGuardedAdd(
    manager: EntityManager,
    claim: ReservationClaimInput,
    reservationId: string,
    delta: number,
  ): Promise<number> {
    const othersSum = publishedReservedSum({
      positionAlias: 'i',
      excludeReservationIdParam: '$2',
    });
    // What THIS claim will contribute to the published sum once it is granted —
    // zero for a `diagnostic` hold, which is the whole point of the stamp. Only
    // the REPORTED figure uses it; the guard above deliberately keeps asking for
    // headroom the size of the claim whatever its stamp, so this change narrows
    // the subtrahend and nothing else.
    const publishedClaim = claim.atpEffect === 'published' ? claim.quantity : 0;

    // Lock the position row FIRST, as its own statement. `othersSum` is a
    // correlated subquery against a DIFFERENT table (`reservations`), so
    // folding it straight into the guarded UPDATE below is not enough:
    // under READ COMMITTED, a blocked UPDATE that gets unblocked by a
    // concurrent committer only re-fetches the ROW BEING UPDATED — the
    // subquery against `reservations` still runs against the snapshot taken
    // when THIS statement began, which predates the other transaction's
    // commit ("it does not see effects of [concurrent] commands on any other
    // rows in the database" — PostgreSQL docs § Read Committed Isolation).
    // Two concurrent claims against one unit of stock could both read
    // `othersSum = 0` and both pass the guard. Acquiring the lock as its own
    // statement first means the guarded UPDATE below is a fresh statement —
    // started only once we hold the lock — so its subquery snapshot is taken
    // after any concurrent committer has already released it, and therefore
    // does see their committed reservation.
    //
    // `FOR NO KEY UPDATE`, never `FOR UPDATE` (#3245). `reservations` carries a
    // foreign key to `inventory_items`, so EVERY insert of a reservation takes a
    // `FOR KEY SHARE` lock on the position row for its FK check, held to commit.
    // `FOR KEY SHARE` is shared, so two concurrent claimers both hold it — and
    // `FOR UPDATE` is the one row-lock mode that conflicts with it, so each then
    // waits for the other's FK lock and the deadlock detector kills one. Ordering
    // the claims cannot prevent that: both transactions are already AT the same
    // row, in the same order, when they deadlock.
    //
    // `FOR NO KEY UPDATE` is exactly the strength the guarded UPDATE below takes
    // on its own (it writes no key column), so this statement introduces no
    // conflict class the transaction did not already have. It still conflicts
    // with ITSELF, which is the whole requirement — a second claimer waits here
    // and starts its guarded UPDATE only once the first has committed.
    await this.raw(manager, `SELECT 1 FROM "inventory_items" WHERE "id" = $1 FOR NO KEY UPDATE`, [
      claim.inventoryItemId,
    ]);

    const rows = await this.raw<{ remainingAtp: number | string }>(
      manager,
      `UPDATE "inventory_items" AS "i"
          SET "olReservedQuantity" = "i"."olReservedQuantity" + $3
        WHERE "i"."id" = $1
          AND "i"."isStale" = false
          AND "i"."availableQuantity" - ${othersSum} >= $4
    RETURNING "i"."availableQuantity" - ${othersSum} - $5 AS "remainingAtp"`,
      [claim.inventoryItemId, reservationId, delta, claim.quantity, publishedClaim],
    );

    const claimed = rows[0];
    if (claimed) {
      return Number(claimed.remainingAtp);
    }

    const probe = await this.raw<{ isStale: boolean; atp: number | string }>(
      manager,
      `SELECT "i"."isStale", "i"."availableQuantity" - ${othersSum} AS "atp"
         FROM "inventory_items" AS "i" WHERE "i"."id" = $1`,
      [claim.inventoryItemId, reservationId],
    );
    const position = probe[0];
    if (!position) {
      throw new ReservationPositionUnavailableError(claim.inventoryItemId, 'missing');
    }
    if (position.isStale) {
      throw new ReservationPositionUnavailableError(claim.inventoryItemId, 'stale');
    }
    throw new InsufficientAvailabilityError(
      claim.inventoryItemId,
      claim.quantity,
      Number(position.atp),
      claim.orderLineId,
    );
  }

  private async setQuantity(
    manager: EntityManager,
    reservationId: string,
    quantity: number,
  ): Promise<ReservationRow> {
    const rows = await this.raw<ReservationRow>(
      manager,
      `UPDATE "reservations" SET "quantity" = $2, "updatedAt" = now()
        WHERE "id" = $1 AND "status" = 'held'
    RETURNING *`,
      [reservationId, quantity],
    );
    const updated = rows[0];
    if (!updated) {
      // Unreachable: the row was locked `FOR UPDATE` (or freshly inserted) in
      // this same transaction. Fail loudly rather than return a stale entity.
      throw new ReservationLedgerConstraintError('reservations.quantity');
    }
    return updated;
  }

  /**
   * Raw query with the reply shape normalised.
   *
   * node-postgres surfaces a data-modifying statement with `RETURNING` as
   * `[rows, affectedCount]` through TypeORM's raw query, and a plain `SELECT` as
   * the row array directly. Normalised rather than trusted — the driver's typing
   * for a raw query is `any`, and reading the outer array AS the row list is the
   * exact mistake `markVariantsStaleExcept` documents having made.
   */
  private async raw<T>(
    manager: EntityManager,
    sql: string,
    params: readonly unknown[],
  ): Promise<T[]> {
    const reply = (await manager.query(sql, [...params])) as unknown;
    const outer = Array.isArray(reply) ? reply : [];
    return (Array.isArray(outer[0]) ? outer[0] : outer) as T[];
  }

  /**
   * The single translation boundary: no `QueryFailedError` leaves this class
   * (`docs/engineering-standards.md § Error Handling`). Already-named domain
   * errors pass through untouched.
   *
   * One class of failure is knowingly mislabelled here. A deadlock (`40P01`) or
   * a serialization failure (`40001`) arrives as a `QueryFailedError` carrying
   * no constraint name, so it lands as
   * `ReservationLedgerConstraintError('unknown')` - which `claimOne` above
   * documents as meaning "a guard that should have made this unreachable did not
   * hold", i.e. a defect signal. It is the opposite of that: contention, whose
   * correct answer is a retry. And because
   * `OrderIngestionService.reserveOrderInventory` swallows a ledger failure
   * best-effort, the visible outcome today is a paid order holding nothing while
   * the log blames the ledger.
   *
   * #3245 removed the cycle that made this common - the FK's `FOR KEY SHARE`
   * against `applyGuardedAdd`'s old `FOR UPDATE` - but it removed that cycle,
   * not the class. The known survivor is `claimHeld` against `releaseHeld`,
   * which take the same two rows in OPPOSITE order: `claimOne` reaches
   * `inventory_items` first (the FK's lock on INSERT, then the position lock)
   * and touches its `reservations` row only at `setQuantity`, while
   * `releaseHeld` locks the `reservations` row first and `inventory_items`
   * after. A claim whose next INSERT blocks on a mid-release row's index entry,
   * and a release whose counter UPDATE blocks on that claim's position lock, is
   * a real cycle - and nothing available orders it away: the `inventoryItemId`
   * sort is scoped to one `claimHeld` call, and a per-order ingestion lock
   * cannot order two DIFFERENT methods against each other.
   *
   * Splitting the SQLSTATE out into a distinct, retryable error - the
   * `InventoryCrossSourcePositionConflictError` shape (#2320) - is the right
   * fix and is deliberately not taken here: it widens what every caller of this
   * ledger must handle, which is a far larger blast radius than a lock mode, and
   * it carries no issue yet.
   */
  private async translate<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof QueryFailedError) {
        throw new ReservationLedgerConstraintError(
          this.constraintNameOf(error) ?? 'unknown',
          error,
        );
      }
      throw error;
    }
  }

  private sqlStateOf(error: QueryFailedError): string | null {
    const driver = error.driverError as { code?: unknown } | undefined;
    return typeof driver?.code === 'string' ? driver.code : null;
  }

  private constraintNameOf(error: QueryFailedError): string | null {
    const driver = error.driverError as { constraint?: unknown } | undefined;
    return typeof driver?.constraint === 'string' ? driver.constraint : null;
  }

  private toDomain(row: ReservationRow): Reservation {
    return new Reservation(
      row.id,
      row.orderRecordId,
      row.orderLineId,
      row.inventoryItemId,
      Number(row.quantity),
      row.status as Reservation['status'],
      new Date(row.expiresAt),
      row.atpEffect as Reservation['atpEffect'],
      new Date(row.createdAt),
      new Date(row.updatedAt),
      row.closedAt === null ? null : new Date(row.closedAt),
    );
  }

  private toDomainFromEntity(entity: ReservationOrmEntity): Reservation {
    return new Reservation(
      entity.id,
      entity.orderRecordId,
      entity.orderLineId,
      entity.inventoryItemId,
      Number(entity.quantity),
      entity.status,
      entity.expiresAt,
      entity.atpEffect,
      entity.createdAt,
      entity.updatedAt,
      entity.closedAt,
    );
  }
}

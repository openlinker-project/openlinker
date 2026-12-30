/**
 * Fulfillment Work Repository (#2392, ADR-054, DESIGN §5.2/§6.3)
 *
 * Persists the `FulfillmentWork` aggregate. Implements
 * {@link FulfillmentWorkRepositoryPort}.
 *
 * ## Per-column writer table — the point of this file
 *
 * REVIEW C10: `fulfillment_works` is a **five-writer table** (router, executor
 * handshake, progress ingress, operator actions, sweeps). Without per-column
 * ownership that repeats the `order_records` multi-writer problem at a hotter
 * grain. There is therefore **no `save(work)`**. Every column below names its
 * sole writer, and nothing else may write it.
 *
 * | Column | Sole writer | Note |
 * |---|---|---|
 * | `id` / `orderId` | `create` | insert-only; `text NOT NULL`, no DB default |
 * | `locationId` / `deliveryMethod` | `create` | **insert-only** — the router is the single producer. If re-routing mints a NEW row these are never updated; if it ever updates in place, a round-trip from a stale read would silently revert the re-route. Insert-only forces #2395 to choose explicitly |
 * | `assignedConnectionId` | `create`, `assignHolder`, `clearHolder` | settable at insert (ADR-054 R1 creates work ALREADY ASSIGNED, in one transaction); afterwards only the two narrow claims move it |
 * | `assignedToUserId` | `create` (always `null`), `assignToPacker`, `clearAssignment` (#3336, ADR-074), `claimAssignment` (#3340 follow-up), `releaseUnstarted` (#4667) | a distinct PERSON axis from `assignedConnectionId`'s HOLDER connection; unlike that pair, `assignToPacker` is not claim-once — a supervisor may reassign, so its guard is existence-only, not `IS NULL`. `claimAssignment` is the FOURTH named writer (the `status` / `requestStatus` convention): the exclusive unassigned -> assigned-to-me transition a packer's own self-claim needs, guarded `IS NULL`, so two concurrent claims on one unassigned parcel cannot both report success. `clearAssignment` ALSO resets `selfServeEligible` to `true`, in the same statement — see that column's row. `releaseUnstarted` is the one BULK writer: every parcel of a packer that nobody has started and that is no longer in their sales spaces, in one raw statement and with no `expectedVersion`, because no caller holds a token for a set. A packer in the middle of an action gets a version conflict on the next call, as after `clearAssignment` |
 * | `unassignedSince` | `create` (always `NOW()`), `assignToPacker`, `claimAssignment`, `clearAssignment` (#3424), `releaseUnstarted` (#4667) | never its own write. It moves in the SAME guarded statement as `assignedToUserId`, in lock-step with it: cleared when the column gains a value, re-stamped `NOW()` when it loses one. A separate UPDATE could land after a concurrent transition re-stamped it, leaving a parcel that is assigned and still counted as waiting. `NOW()` is Postgres's clock, not the worker's (the #2071 rule) - the board renders an AGE from it, so a process running ahead would render a negative one |
 * | `selfServeEligible` | `create` (always `true`), `setSelfServeEligible`, `clearAssignment` (always `true`, #3336, ADR-074), `releaseUnstarted` (always `true`, #4667) | advisory by default; enforcement of `false` lives in `BenchParcelService.verifyUnit` (#3337) — a human-packer guard, not `FulfillmentHandshakeService`, which negotiates with holder connections (ADR-054's executor axis, #2399) and has no concept of an acting user. **`clearAssignment` resets it to `true`** — review round 2 on #3360 found the alternative (leaving it untouched) left a residual: `assignToPacker(A) -> setSelfServeEligible(false) -> clearAssignment -> assignToPacker(B)` would lock B to an exclusivity decision nobody made about them. `#3337`'s guard testing `assignedToUserId !== null` before refusing only covers the parcel while it sits unassigned; it says nothing once B is assigned, which is exactly the window this reset closes |
 * | `status` | `create`, `transitionStatus`, `cancel` | |
 * | `requestStatus` | `create`, `transitionRequestStatus`, `claimDispatchAttempt`, `recordAcceptance`, `recordRejection` | the handshake (#2399) owns it; the router holds a stale copy by construction. A NAMED additional writer is this table's convention (`status` and `assignedConnectionId` each already list three); an UNNAMED one is the defect it guards against. **#2712's timeout sweep adds NO writer here** — it reaps THROUGH `recordRejection`, deliberately, so the guarded `submitted -> rejected` transition and the rejection row stay one statement pair with one owner |
 * | `assignmentAttempt` | `claimDispatchAttempt` (#2399) | monotonic; a round-trip would reset the idempotency key's stability. #2392's `incrementAssignmentAttempt` is REPLACED, not supplemented: its `WHERE` was `"id" = :id` alone, so any caller could bump the counter out from under a live `submitted` dispatch and invalidate an in-flight key |
 * | `acceptedAt` / `externalWorkId` | `recordAcceptance` (#2399) | ADR-054's at-most-once acceptance CLAIM (`WHERE "acceptedAt" IS NULL`); round-tripping a `null` would re-open the claim |
 * | `dispatchRelayedAt` | `claimDispatchRelay`, `releaseDispatchRelay` (#2401) | at-most-once marker; round-tripping a `null` re-opens the relay. The release is a NAMED second writer — this table's convention (`status` and `requestStatus` each list several); it is the unnamed writer that is the defect |
 * | `cancelledAt` / `cancellationReason` | `cancel` | the `order_records.cancelledAt` precedent |
 * | `expeditedAt` | `setExpedited` (#2416) | one writer, both directions — the instant expedites and `null` releases, guarded `IS NULL` / `IS NOT NULL` so a replay cannot re-stamp a fresh instant and silently reorder two already-expedited parcels against each other |
 * | `parcelClosedAt` / `packedByUserId` | `claimParcelClose`, `reopenParcel` (#2418) | one pair, one statement each way. The close is guarded `IS NULL` and the reopen `IS NOT NULL`, so neither can double-apply and the loser of a race never rewrites the attribution. `packedByService` is cleared by the reopen and written by neither — a bench close always has a user, and `CHK_fulfillment_works_packed_actor` makes the two mutually exclusive while `CHK_fulfillment_works_closed_parcel_actor` (#2890) refuses a close that names neither |
 * | `version` | every applied HEADER transition | computed in SQL (`version + 1`), never from a caller's read. This includes `assignToPacker` / `clearAssignment` / `setSelfServeEligible` (#3336) and the bulk `releaseUnstarted` (#4667) — a supervisor's staffing decision therefore invalidates the token of a packer mid-parcel, whose next action bounces via #2406's `expectedVersion` and must re-fetch |
 * | `fulfilledQuantity` / `cancelledQuantity` | `recordLineProgress` (#2400) | a create carries zeros and would erase real progress |
 * | `updatedAt` | every applied transition | written IMPLICITLY by TypeORM's `@UpdateDateColumn` injection, and explicitly by `recordLineProgress`. Named here because it has a real downstream consumer — `IDX_fulfillment_works_request_status` and ADR-054's timeout sweep both read it — and a column whose writer is a framework default is exactly the one a writer table must not omit |
 * | `invoicePrintedAt` | `markInvoicePrinted` (pack-bench completion) | fill-in-when-NULL, `WHERE "invoicePrintedAt" IS NULL`; DOES NOT bump `version` — a display-only fact, the `fulfilledQuantity` reading above |
 * | `buyerNoteAcknowledgedAt` / `buyerNoteAcknowledgedByUserId` | `acknowledgeBuyerNote` (pack-bench buyer-note acknowledgement, #3538) | fill-in-when-NULL on `buyerNoteAcknowledgedAt`, both columns in ONE statement; DOES NOT bump `version` - display-only like `invoicePrintedAt` |
 * | `labelPrintedAt` | `markLabelPrinted` (pack-bench completion) | same shape as `invoicePrintedAt`, called from a SIBLING context (`shipping`, off `Shipment.fulfillmentWorkId`) rather than from this one |
 * | `slipPrintedAt` | `markSlipPrinted` (#4369) | same shape as `invoicePrintedAt`: fill-in-when-NULL, display-only, no version bump |
 * | `completedAt` / `completedByUserId` | `claimCompletion` (pack-bench completion), `undoCompletion` (#3340 follow-up), `reopenParcel` (#3340 follow-up) | `claimCompletion` is one pair, one statement, at-most-once — guarded `"completedAt" IS NULL AND "parcelClosedAt" IS NOT NULL` (the `claimParcelClose` idiom). `undoCompletion` is its mirror, guarded `"completedAt" IS NOT NULL` — the undo an operator's mis-tap needs without `reopenParcel`'s destructive re-verification. `reopenParcel` is a THIRD, NAMED writer: reopening the box always clears a stale completion in the SAME statement, because a parcel cannot be both reopened and completed and a second write here is exactly the crash window that stranded a completed-then-reopened parcel in no list at all. All three bump `version`: the terminal legality-gated act on this surface |
 *
 * **`recordLineProgress` deliberately does NOT bump the header's `version`.**
 * It writes `fulfillment_work_lines`, a different row, and the token guards
 * header transitions — bumping it from a line write would make every progress
 * event invalidate an operator's in-flight action token for a field that action
 * never read. The cost is stated rather than hidden: a client holding a version
 * cannot detect that counters moved underneath it, so #2406 must not use
 * `version` alone to decide that a work object is unchanged.
 *
 * **There is no `toOrm` and no raw-SQL upsert here**, and that is deliberate:
 * the write set is spelled per statement, so the exclusion discipline cannot be
 * half-applied. If a raw-SQL upsert is ever added, the same table must be
 * applied to its column tuple as well as to any mapper — `#2101` excluded a
 * column from `toOrm` and left the identical defect in the raw path three lines
 * away, which `#2140` then had to fix.
 *
 * ## Why a conditional UPDATE answers `boolean`
 *
 * `true` = applied. `false` = the precondition no longer held and **nothing was
 * written**. Losing a race is an ordinary outcome, not an error. The `?? 0` on
 * `result.affected` is load-bearing rather than stylistic: an `undefined`
 * affected count coercing to a truthy claim is the silent double-apply shape.
 *
 * @module libs/core/src/fulfillment/infrastructure/persistence/repositories
 * @see docs/architecture/adrs/054-fulfillment-work-unit-of-assignment.md
 */
import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, LessThan, QueryFailedError, Repository } from 'typeorm';
import type { EntityManager, UpdateQueryBuilder } from 'typeorm';

import type { HoldReason } from '@openlinker/core/order-lifecycle';
import { Logger } from '@openlinker/shared/logging';

import { DuplicateFulfillmentWorkLineError } from '../../../domain/exceptions/duplicate-fulfillment-work-line.error';
import { FulfillmentHoldAlreadyReleasedError } from '../../../domain/exceptions/fulfillment-hold-already-released.error';
import { FulfillmentHoldLimitExceededError } from '../../../domain/exceptions/fulfillment-hold-limit-exceeded.error';
import { FulfillmentHoldNotFoundError } from '../../../domain/exceptions/fulfillment-hold-not-found.error';
import { FulfillmentPersistenceError } from '../../../domain/exceptions/fulfillment-persistence.error';
import { FulfillmentWorkVersionMismatchError } from '../../../domain/exceptions/fulfillment-work-version-mismatch.error';
import { FulfillmentWorkNotFoundError } from '../../../domain/exceptions/fulfillment-work-not-found.error';
import type {
  CancelFulfillmentWorkInput,
  ClaimFulfillmentDispatchInput,
  ClaimFulfillmentCompletionInput,
  UndoFulfillmentCompletionInput,
  ClaimParcelCloseInput,
  CreateFulfillmentWorkInput,
  CreateFulfillmentWorkLineInput,
  FulfillmentWorkRepositoryPort,
  FulfillmentWorkTransaction,
  LatestActiveParcelVerification,
  ListUnrelayedShippedDispatchesInput,
  ListWorksMissingSaleDecrementJobRepoInput,
  UnrelayedShippedDispatch,
  ListStalledUnsubmittedWorksInput,
  WorkMissingSaleDecrementJob,
  ListTimedOutDispatchesInput,
  ParcelVerifiedCount,
  PlaceFulfillmentHoldInput,
  RecordFulfillmentAcceptanceInput,
  RecordFulfillmentLineProgressInput,
  RecordFulfillmentRejectionInput,
  RecordParcelVerificationInput,
  ReleaseFulfillmentHoldInput,
  ReopenParcelWriteInput,
  SetFulfillmentWorkExpeditedInput,
  StalledUnsubmittedFulfillmentWork,
  TimedOutFulfillmentDispatch,
  TransitionFulfillmentRequestStatusInput,
  TransitionFulfillmentWorkStatusInput,
  VoidLastVerificationWriteInput,
} from '../../../domain/ports/fulfillment-work-repository.port';
import {
  FULFILLMENT_HOLD_ACTIVE_LIMIT,
  type FulfillmentHold,
} from '../../../domain/types/fulfillment-hold.types';
import {
  isFulfillmentRequestStatus,
  type FulfillmentRequestStatus,
} from '../../../domain/types/fulfillment-request-status.types';
import { SALE_DECREMENT_JOB_DEDUPE_PREFIX } from '../../../domain/types/fulfillment-sale-decrement-enqueue.types';
import { TERMINAL_FULFILLMENT_WORK_STATUSES } from '../../../domain/types/fulfillment-supported-actions.types';
import {
  isFulfillmentWorkStatus,
  type FulfillmentWorkStatus,
} from '../../../domain/types/fulfillment-work-status.types';
import type { FulfillmentWorkRejection } from '../../../domain/types/fulfillment-work-rejection.types';
import type { FulfillmentWorkProgress } from '../../../domain/types/order-work-summary.types';
import type { ParcelVerificationEvent } from '../../../domain/types/fulfillment-verification.types';
import {
  clampWorklistLimit,
  clampWorklistOffset,
  type FulfillmentWorkListFilter,
  type FulfillmentWorkPage,
} from '../../../domain/types/fulfillment-worklist-page.types';
import type {
  FulfillmentWork,
  FulfillmentWorkLine,
} from '../../../domain/types/fulfillment-work.types';
import { FulfillmentProgressClaimOrmEntity } from '../entities/fulfillment-progress-claim.orm-entity';
import { FulfillmentWorkVerificationOrmEntity } from '../entities/fulfillment-work-verification.orm-entity';
import { FulfillmentHoldOrmEntity } from '../entities/fulfillment-hold.orm-entity';
import { FulfillmentWorkLineOrmEntity } from '../entities/fulfillment-work-line.orm-entity';
import { FulfillmentWorkRejectionOrmEntity } from '../entities/fulfillment-work-rejection.orm-entity';
import { FulfillmentWorkOrmEntity } from '../entities/fulfillment-work.orm-entity';

/**
 * Mints this aggregate's `ol_fulfillmentwork_*` primary key.
 *
 * ## Why this is not `formatInternalId('FulfillmentWork')`
 *
 * It would be, in any other context. `formatInternalId` lives in
 * `@openlinker/core/identifier-mapping` and is a pure formatter, but importing
 * it here is a **VALUE** import of a sibling core context, which
 * `barrel-purity.spec.ts` forbids from a registered zero-sibling-edge leaf
 * unconditionally — and unlike the `HoldReason` type borrow there is no
 * type-only escape, because a formatter is needed at runtime. Every other
 * caller (`returns`, `inventory` locations, `shipping`) sits in a context that
 * is not a leaf and can simply import it.
 *
 * So the FORMAT is reproduced here, deliberately and narrowly. That is a
 * duplication, and it is the smaller of the two available harms: the
 * alternatives were to surrender the leaf property that ADR-053 exists to
 * protect, or to give the aggregate a bare uuid and lose the readable prefix
 * that ends up embedded in `FulfillmentRequest.idempotencyKey`
 * (`work:{workId}:{assignmentAttempt}`) and in every operator-facing log line.
 *
 * **Drift is caught by a test, not by hope**: the spec beside this file imports
 * the real `formatInternalId` — spec files are excluded from the leaf walker —
 * and asserts the two produce the identical shape. If `formatInternalId`
 * changes, that spec fails here.
 */
const formatFulfillmentWorkId = (): string =>
  `ol_fulfillmentwork_${randomUUID().replace(/-/g, '')}`;

/** PostgreSQL `unique_violation`. Matched by code, never by message. */
const PG_UNIQUE_VIOLATION = '23505';

/**
 * The first `orderLineId` that appears more than once in a create payload.
 *
 * Returns `''` only when the input genuinely holds no duplicate — which, given
 * the caller reached a `23505` on the line-uniqueness constraint, should be
 * unreachable; it is preferred to a confident wrong id.
 */
const findDuplicateOrderLineId = (lines: readonly { readonly orderLineId: string }[]): string =>
  lines.find((line, index) => lines.findIndex((l) => l.orderLineId === line.orderLineId) !== index)
    ?.orderLineId ?? '';

/**
 * Refuses a counter delta the database would either misparse or accept wrongly.
 *
 * See `recordLineProgress` for the three inputs this exists for. Raised as a
 * plain `RangeError` rather than a domain error because it reports a CALLER
 * DEFECT — a malformed argument — not a domain outcome a caller could handle.
 */
const assertCounterDelta = (field: string, value: number): void => {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(
      `Fulfillment line progress ${field} must be a non-negative integer, received ${String(value)}`
    );
  }
};

@Injectable()
export class FulfillmentWorkRepository implements FulfillmentWorkRepositoryPort {
  private readonly logger = new Logger(FulfillmentWorkRepository.name);

  constructor(
    @InjectRepository(FulfillmentWorkOrmEntity)
    private readonly works: Repository<FulfillmentWorkOrmEntity>,
    @InjectRepository(FulfillmentWorkLineOrmEntity)
    private readonly lines: Repository<FulfillmentWorkLineOrmEntity>,
    @InjectRepository(FulfillmentHoldOrmEntity)
    private readonly holds: Repository<FulfillmentHoldOrmEntity>,
    @InjectRepository(FulfillmentWorkRejectionOrmEntity)
    private readonly rejections: Repository<FulfillmentWorkRejectionOrmEntity>,
    @InjectRepository(FulfillmentWorkVerificationOrmEntity)
    private readonly verifications: Repository<FulfillmentWorkVerificationOrmEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource
  ) {}

  /**
   * ADR-054 R1's unit of work. `dataSource.transaction` gives us the
   * `EntityManager` that `FulfillmentWorkTransaction` structurally describes, so
   * the port stays framework-free while the caller gets real atomicity.
   */
  async runInTransaction<T>(
    fn: (transaction: FulfillmentWorkTransaction) => Promise<T>
  ): Promise<T> {
    return await this.dataSource.transaction(async (manager) => fn(manager));
  }

  async create(
    input: CreateFulfillmentWorkInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<FulfillmentWork> {
    // Narrowed here rather than in the port: the port must not name TypeORM
    // (`engineering-standards.md § Domain Layer Independence`), and this is the
    // one place that knows the handle is really an `EntityManager`.
    const manager = transaction as EntityManager | undefined;
    const header = new FulfillmentWorkOrmEntity();
    header.id = formatFulfillmentWorkId();
    header.orderId = input.orderId;
    header.locationId = input.locationId;
    header.deliveryMethod = input.deliveryMethod;
    header.assignedConnectionId = input.assignedConnectionId;
    // Never pre-assigned to a packer at creation: the router mints work, a
    // supervisor decides who packs it. Explicit rather than left unset, so
    // correctness never depends on TypeORM's undefined-skips-to-DB-default
    // behaviour (#3336, ADR-074).
    header.assignedToUserId = null;
    // The clock on "how long has this sat unassigned" starts at creation, not
    // at the first time somebody un-assigns it (#3424). A work object is born
    // unassigned, so a `null` here would make every never-assigned parcel -
    // which is the whole board on a fresh install - read as having waited no
    // time at all, and the board's "oldest unassigned" metric would report
    // the one parcel a supervisor happened to hand back.
    header.unassignedSince = new Date();
    header.selfServeEligible = true;
    header.status = input.status ?? 'open';
    header.requestStatus = input.requestStatus ?? 'unsubmitted';
    header.assignmentAttempt = 0;
    header.cancellationReason = null;
    header.cancelledAt = null;
    header.dispatchRelayedAt = null;
    // Never expedited at creation: an expedite is an operator act, and the
    // router that creates work has no opinion about it.
    header.expeditedAt = null;
    header.acceptedAt = null;
    header.externalWorkId = null;
    header.version = 0;
    // Never printed or completed at creation: both are acts that happen
    // strictly after the work exists, and a create carrying anything but
    // `null` here would fabricate history for a parcel nobody has touched yet.
    header.invoicePrintedAt = null;
    header.labelPrintedAt = null;
    header.slipPrintedAt = null;
    header.buyerNoteAcknowledgedAt = null;
    header.buyerNoteAcknowledgedByUserId = null;
    header.completedAt = null;
    header.completedByUserId = null;

    const lineEntities = input.lines.map((line) => {
      const entity = new FulfillmentWorkLineOrmEntity();
      entity.fulfillmentWorkId = header.id;
      entity.orderLineId = line.orderLineId;
      entity.productVariantId = line.productVariantId;
      entity.totalQuantity = line.totalQuantity;
      entity.fulfilledQuantity = 0;
      entity.cancelledQuantity = 0;
      return entity;
    });

    // Header and lines commit together — a work without its lines is not a
    // work, so a partial write must never be observable. An externally-supplied
    // `manager` is what lets ADR-054 R1 hold: the router creates N work rows AND
    // terminalises the order in ONE transaction, which it could not do if this
    // method always opened its own.
    const run = async (
      em: EntityManager
    ): Promise<{
      savedHeader: FulfillmentWorkOrmEntity;
      savedLines: FulfillmentWorkLineOrmEntity[];
    }> => {
      const savedHeader = await em.save(FulfillmentWorkOrmEntity, header);
      const savedLines =
        lineEntities.length === 0 ? [] : await em.save(FulfillmentWorkLineOrmEntity, lineEntities);
      return { savedHeader, savedLines };
    };

    let saved: {
      savedHeader: FulfillmentWorkOrmEntity;
      savedLines: FulfillmentWorkLineOrmEntity[];
    };
    try {
      const persisted = manager ? await run(manager) : await this.dataSource.transaction(run);
      // Mapped OUTSIDE the try: a bug in `toDomain` is not a persistence
      // failure, and reporting it as one would make
      // `FulfillmentPersistenceError('create', …)` mean two different things.
      saved = persisted;
    } catch (error) {
      // Narrowed to the LINE uniqueness constraint by name. Catching every
      // `23505` here would report a header-table collision as a duplicate line
      // — an error naming a row that is fine, about a table that did not fail.
      if (this.isUniqueViolationOn(error, 'UQ_fulfillment_work_lines_work_order_line')) {
        // The header id is freshly minted, so a collision on this constraint can
        // only mean the CALLER passed the same `orderLineId` twice. Naming the
        // offending one is the whole value of the error, so it is derived rather
        // than defaulted to `lines[0]`.
        throw new DuplicateFulfillmentWorkLineError(
          header.id,
          findDuplicateOrderLineId(input.lines)
        );
      }
      throw new FulfillmentPersistenceError('create', error);
    }

    return this.toDomain(saved.savedHeader, saved.savedLines);
  }

  async findById(workId: string): Promise<FulfillmentWork | null> {
    try {
      const header = await this.works.findOne({ where: { id: workId } });
      if (header === null) return null;
      const lines = await this.lines.find({
        where: { fulfillmentWorkId: workId },
        order: { createdAt: 'ASC' },
      });
      return this.toDomain(header, lines);
    } catch (error) {
      throw new FulfillmentPersistenceError('findById', error);
    }
  }

  async findProgressByOrderIds(
    orderIds: readonly string[]
  ): Promise<ReadonlyArray<FulfillmentWorkProgress & { readonly orderId: string }>> {
    if (orderIds.length === 0) return [];
    try {
      // `orderId` leads `IDX_fulfillment_works_grouping`, which serves this
      // `IN (...)`. Header columns only - no lines are hydrated, which is the point of a list-page read - plus one
      // EXISTS per work on the verification ledger (a same-context entity, so it
      // is joined through its ORM entity rather than a raw table name).
      const liveScan = this.verifications
        .createQueryBuilder('v')
        .select('1')
        .where('v.fulfillmentWorkId = fw.id')
        .andWhere('v.voidedAt IS NULL')
        .getQuery();
      const rows = await this.works
        .createQueryBuilder('fw')
        .select('fw.orderId', 'orderId')
        .addSelect('fw.status', 'status')
        .addSelect('fw.parcelClosedAt', 'parcelClosedAt')
        .addSelect('fw.assignedToUserId', 'assignedToUserId')
        .addSelect(`EXISTS (${liveScan})`, 'hasVerification')
        .where('fw.orderId IN (:...orderIds)', { orderIds: [...orderIds] })
        .getRawMany<{
          orderId: string;
          status: string;
          parcelClosedAt: Date | string | null;
          assignedToUserId: string | null;
          hasVerification: boolean;
        }>();
      return rows.map((row) => ({
        orderId: row.orderId,
        // Cast at the boundary, like every other status read in this file: the
        // column is plain `text` and the union is enforced in TypeScript.
        status: row.status as FulfillmentWorkStatus,
        parcelClosedAt: row.parcelClosedAt === null ? null : new Date(row.parcelClosedAt),
        assignedToUserId: row.assignedToUserId,
        hasVerification: row.hasVerification === true,
      }));
    } catch (error) {
      throw new FulfillmentPersistenceError('findProgressByOrderIds', error);
    }
  }

  async findByOrderId(orderId: string): Promise<FulfillmentWork[]> {
    try {
      const headers = await this.works.find({
        where: { orderId },
        order: { createdAt: 'ASC' },
      });
      if (headers.length === 0) return [];
      const lines = await this.lines.find({
        where: { fulfillmentWorkId: In(headers.map((h) => h.id)) },
        order: { createdAt: 'ASC' },
      });
      return headers.map((header) =>
        this.toDomain(
          header,
          lines.filter((line) => line.fulfillmentWorkId === header.id)
        )
      );
    } catch (error) {
      throw new FulfillmentPersistenceError('findByOrderId', error);
    }
  }

  async transitionStatus(input: TransitionFulfillmentWorkStatusInput): Promise<boolean> {
    // `IN ()` is a syntax error, not an empty set. A transition FROM nothing can
    // never apply, so the honest answer is "not applied" rather than a
    // FulfillmentPersistenceError wrapping a malformed statement.
    if (input.from.length === 0) return false;
    return this.applyGuardedUpdate('transitionStatus', (qb) =>
      this.withVersionGuard(
        qb
          .set({ status: input.to, version: () => '"version" + 1' })
          .where('"id" = :id', { id: input.workId })
          .andWhere('"status" IN (:...from)', { from: [...input.from] }),
        input.expectedVersion
      )
    );
  }

  async transitionRequestStatus(input: TransitionFulfillmentRequestStatusInput): Promise<boolean> {
    // See `transitionStatus` — an empty `from` cannot match, and `IN ()` throws.
    if (input.from.length === 0) return false;
    return this.applyGuardedUpdate('transitionRequestStatus', (qb) =>
      qb
        .set({ requestStatus: input.to, version: () => '"version" + 1' })
        .where('"id" = :id', { id: input.workId })
        .andWhere('"requestStatus" IN (:...from)', { from: [...input.from] })
    );
  }

  async assignHolder(workId: string, connectionId: string): Promise<boolean> {
    // Conditional write — `IS NULL` in the WHERE is what makes this atomic:
    // exactly one router run can claim unassigned work.
    return this.applyGuardedUpdate('assignHolder', (qb) =>
      qb
        .set({ assignedConnectionId: connectionId, version: () => '"version" + 1' })
        .where('"id" = :id', { id: workId })
        .andWhere('"assignedConnectionId" IS NULL')
    );
  }

  async clearHolder(workId: string): Promise<boolean> {
    return this.applyGuardedUpdate('clearHolder', (qb) =>
      qb
        .set({ assignedConnectionId: null, version: () => '"version" + 1' })
        .where('"id" = :id', { id: workId })
        .andWhere('"assignedConnectionId" IS NOT NULL')
    );
  }

  async assignToPacker(
    workId: string,
    userId: string,
    expectedVersion?: number
  ): Promise<boolean> {
    // Unlike `assignHolder`, deliberately NOT guarded `IS NULL` — ADR-074
    // requires a supervisor to be able to reassign an idle parcel, so the
    // only STATE precondition is that the work object still exists.
    //
    // `expectedVersion` (#3340 second follow-up) is an orthogonal, OPTIONAL
    // lost-update guard, never an exclusivity one: two supervisors dragging
    // the same task to two different packers both got a 200 before this,
    // because "no state precondition" was read as "no precondition at all".
    // A caller that supplies the token it read is protected from overwriting
    // a peer's write it never saw; a caller that omits it (or any caller
    // predating this change) keeps the exact unconditional write above.
    return this.applyGuardedUpdate('assignToPacker', (qb) =>
      this.withVersionGuard(
        qb
          // `unassignedSince` is cleared in the SAME guarded statement, never
          // as a second write (#3424): a separate UPDATE could land after a
          // concurrent `clearAssignment` re-stamped it, leaving a parcel that
          // is assigned and still counted as waiting.
          .set({
            assignedToUserId: userId,
            unassignedSince: null,
            version: () => '"version" + 1',
          })
          .where('"id" = :id', { id: workId }),
        expectedVersion
      )
    );
  }

  async claimAssignment(workId: string, userId: string): Promise<boolean> {
    // A THIRD, NAMED writer of `assignedToUserId` (the table's own
    // convention: `status` and `requestStatus` each already carry several).
    // Deliberately NOT the same write as `assignToPacker` — that one is the
    // supervisor's unconditional reassignment and must stay unconditional, or
    // ADR-074's advisory model (self-serve reassignment, reclaiming your own
    // parcel) would start refusing writes it must always allow.
    //
    // This one is the EXCLUSIVE unassigned -> assigned-to-me transition a
    // packer's own self-claim needs: guarded `"assignedToUserId" IS NULL`, so
    // of two concurrent claims on one unassigned parcel, only the first to
    // reach Postgres wins — the loser's write affects zero rows and must be
    // told the truth rather than a false `claimed`. The caller decides WHEN
    // to use this write versus `assignToPacker` (only when the parcel read as
    // unassigned; an already-assigned-and-claimable parcel keeps using the
    // unconditional write, since re-asserting an advisory hold is not a race
    // that needs exclusivity).
    //
    // This guard closes the unassigned -> mine transition ONLY, and that is
    // deliberate rather than a gap: a supervisor's `assignToPacker` PATCH
    // stays unconditional, so a supervisor reassigning an already-assigned
    // parcel can still race the packer who currently holds it, and both may
    // hear "claimed" (or "assigned") back. That is ADR-074's advisory model
    // working exactly as specified — assignment is a staffing hint, not an
    // exclusive lock, once a parcel is already assigned to someone — not a
    // second bug to close here. Do not widen this guard to cover that path;
    // doing so would make self-serve reassignment start refusing writes it
    // must always allow.
    return this.applyGuardedUpdate('claimAssignment', (qb) =>
      qb
        .set({
          assignedToUserId: userId,
          unassignedSince: null,
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: workId })
        .andWhere('"assignedToUserId" IS NULL')
    );
  }

  async clearAssignment(workId: string, expectedVersion?: number): Promise<boolean> {
    // Resets `selfServeEligible` back to `true` in the SAME statement —
    // review round 2 on #3360. `selfServeEligible` is a decision ABOUT the
    // cleared packer, not a standing property of the parcel: without the
    // reset, `assignToPacker(A) -> setSelfServeEligible(false) ->
    // clearAssignment -> assignToPacker(B)` left B exclusively locked by a
    // choice nobody made about them. `#3337`'s guard testing
    // `assignedToUserId !== null` first only closes the window while the
    // parcel sits unassigned; it says nothing once B is assigned, which is
    // exactly the case this reset covers.
    //
    // `expectedVersion` (#3340 second follow-up), optional, additive — see
    // `assignToPacker`'s note. Composed with the existing `IS NOT NULL`
    // guard: a stale token on an already-unassigned row still reports
    // `false` for the ordinary reason (nothing to clear), never a spurious
    // conflict, because both predicates must hold for `true`.
    return this.applyGuardedUpdate('clearAssignment', (qb) =>
      this.withVersionGuard(
        qb
          // `NOW()` is Postgres's clock, not the worker's (#3424) - the same
          // rule `inventory_items.updatedAt` follows since #2071, and for the
          // same reason: the board compares this stamp against `now()` when
          // it renders "sat unassigned 52m", so a value stamped by a process
          // running a few seconds ahead would render a negative age.
          .set({
            assignedToUserId: null,
            unassignedSince: () => 'NOW()',
            selfServeEligible: true,
            version: () => '"version" + 1',
          })
          .where('"id" = :id', { id: workId })
          .andWhere('"assignedToUserId" IS NOT NULL'),
        expectedVersion
      )
    );
  }

  async releaseUnstarted(userId: string, keepSources: readonly string[]): Promise<number> {
    try {
      const [, released] = (await this.works.query(
        `UPDATE "fulfillment_works" w
            SET "assignedToUserId" = NULL,
                "unassignedSince" = NOW(),
                "selfServeEligible" = true,
                "version" = w."version" + 1,
                "updatedAt" = NOW()
          WHERE w."assignedToUserId" = $1
            AND w."parcelClosedAt" IS NULL
            AND w."status" <> ALL($3)
            AND NOT EXISTS (
              SELECT 1 FROM "fulfillment_work_verifications" v
               WHERE v."fulfillmentWorkId" = w."id" AND v."voidedAt" IS NULL
            )
            AND NOT EXISTS (
              SELECT 1 FROM "order_records" o
               WHERE o."internalOrderId" = w."orderId" AND o."sourceConnectionId" = ANY($2)
            )`,
        [userId, [...keepSources], [...TERMINAL_FULFILLMENT_WORK_STATUSES]]
      )) as [unknown[], number];
      return released;
    } catch (error) {
      throw new FulfillmentPersistenceError('releaseUnstarted', error);
    }
  }

  async setSelfServeEligible(
    workId: string,
    selfServeEligible: boolean,
    expectedVersion?: number
  ): Promise<boolean> {
    // Locking a parcel (`false`) is a decision ABOUT an assigned packer, so it
    // is refused on an unassigned row rather than left to mint the "exclusive
    // to nobody" state the CHECK constraint above and `clearAssignment`'s
    // reset both exist to close. The `true` direction is deliberately
    // unguarded beyond existence: it is the column default and the state
    // `clearAssignment` restores, so refusing it would refuse a no-op.
    //
    // `expectedVersion` (#3340 second follow-up), optional, additive — see
    // `assignToPacker`'s note; composed with the guard above rather than
    // replacing it, so a version conflict and an unassigned-lock refusal
    // remain distinguishable causes for the SAME `false`.
    return this.applyGuardedUpdate('setSelfServeEligible', (qb) => {
      const query = qb
        .set({ selfServeEligible, version: () => '"version" + 1' })
        .where('"id" = :id', { id: workId });
      const guarded = selfServeEligible ? query : query.andWhere('"assignedToUserId" IS NOT NULL');
      return this.withVersionGuard(guarded, expectedVersion);
    });
  }

  async claimDispatchAttempt(input: ClaimFulfillmentDispatchInput): Promise<number | null> {
    // See `transitionStatus` — an empty `from` cannot match, and `IN ()` is a
    // syntax error rather than an empty set.
    if (input.from.length === 0) return null;

    // ONE statement moves the status and mints the attempt, and the attempt
    // reaches the caller only through this statement's `RETURNING`. Minting an
    // idempotency key without the row already holding that value is therefore
    // not expressible — stronger than asserting call order in a spec.
    //
    // `x = x + 1` in a single UPDATE is atomic at row level, so two concurrent
    // claimants yield 1 and 2, never both 1. No unique index is involved and
    // none would help: an attempt is a COLUMN, not an inserted row. The
    // live-state uniqueness that matters here is the `requestStatus` guard, and
    // at READ COMMITTED the loser blocks on the row lock, re-evaluates the
    // WHERE against the committed row, and matches zero.
    const rows = await this.applyGuardedUpdateReturning('claimDispatchAttempt', (qb) =>
      qb
        .set({
          requestStatus: 'submitted' satisfies FulfillmentRequestStatus,
          assignmentAttempt: () => '"assignmentAttempt" + 1',
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        .andWhere('"requestStatus" IN (:...from)', { from: [...input.from] })
        .returning(['assignmentAttempt'])
    );

    const claimed = rows[0]?.assignmentAttempt;
    return claimed === undefined ? null : Number(claimed);
  }

  async recordAcceptance(input: RecordFulfillmentAcceptanceInput): Promise<boolean> {
    // `acceptedAt IS NULL` is ADR-054's at-most-once acceptance claim, and it is
    // not decoration beside the status guard: it is the conjunct that still
    // holds if a future writer moves `requestStatus` without coming through
    // here. All three columns move in one statement, so an accepted row can
    // never lack the holder's reference.
    return this.applyGuardedUpdate('recordAcceptance', (qb) =>
      qb
        .set({
          requestStatus: 'accepted' satisfies FulfillmentRequestStatus,
          acceptedAt: input.acceptedAt,
          externalWorkId: input.externalWorkId,
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        .andWhere('"requestStatus" = :from', { from: 'submitted' })
        .andWhere('"acceptedAt" IS NULL')
    );
  }

  async recordRejection(input: RecordFulfillmentRejectionInput): Promise<boolean> {
    // TWO writes, ONE transaction. If the guard does not apply, nothing is
    // inserted — otherwise a lost race would leave a rejection row describing a
    // transition that never happened, and the exclusion read would exclude a
    // holder on the strength of an answer another writer had already superseded.
    try {
      return await this.dataSource.transaction(async (em) => {
        const update = em
          .createQueryBuilder()
          .update(FulfillmentWorkOrmEntity)
          .set({
            requestStatus: 'rejected' satisfies FulfillmentRequestStatus,
            version: () => '"version" + 1',
          })
          .where('"id" = :id', { id: input.workId })
          .andWhere('"requestStatus" = :from', { from: 'submitted' });

        // #2712: a DELAYED actor (the timeout sweep) additionally pins the
        // attempt it read, so a row that left and re-entered `submitted` in the
        // window is not rejected under an attempt that is no longer live. Absent
        // for the handshake, whose claim IS the attempt.
        if (input.expectedAssignmentAttempt !== undefined) {
          update.andWhere('"assignmentAttempt" = :expectedAssignmentAttempt', {
            expectedAssignmentAttempt: input.expectedAssignmentAttempt,
          });
        }

        const result = await update.execute();

        if ((result.affected ?? 0) === 0) return false;

        const rejection = new FulfillmentWorkRejectionOrmEntity();
        rejection.fulfillmentWorkId = input.workId;
        rejection.orderId = input.orderId;
        rejection.connectionId = input.connectionId;
        rejection.assignmentAttempt = input.assignmentAttempt;
        rejection.reason = input.reason;
        rejection.blocking = input.blocking;
        rejection.detail = input.detail;
        rejection.rejectedAt = input.rejectedAt;
        await em.save(FulfillmentWorkRejectionOrmEntity, rejection);

        return true;
      });
    } catch (error) {
      throw new FulfillmentPersistenceError('recordRejection', error);
    }
  }

  async listTimedOutDispatches(
    input: ListTimedOutDispatchesInput
  ): Promise<TimedOutFulfillmentDispatch[]> {
    try {
      // Header columns only — no line join. The sweep reaps through
      // `recordRejection`, which needs four scalars; see the port's
      // `TimedOutFulfillmentDispatch` for why `listWorks` is not extended.
      const rows = await this.works.find({
        select: ['id', 'orderId', 'assignedConnectionId', 'assignmentAttempt', 'updatedAt'],
        where: {
          requestStatus: 'submitted' satisfies FulfillmentRequestStatus,
          updatedAt: LessThan(input.idleBefore),
        },
        // Oldest-idle first, matching `IDX_fulfillment_works_request_status`.
        order: { updatedAt: 'ASC' },
        take: input.limit,
      });

      return rows.map((row) => ({
        workId: row.id,
        orderId: row.orderId,
        assignedConnectionId: row.assignedConnectionId,
        assignmentAttempt: row.assignmentAttempt,
        idleSince: row.updatedAt,
      }));
    } catch (error) {
      throw new FulfillmentPersistenceError('listTimedOutDispatches', error);
    }
  }

  async listStalledUnsubmittedWorks(
    input: ListStalledUnsubmittedWorksInput
  ): Promise<StalledUnsubmittedFulfillmentWork[]> {
    try {
      const qb = this.works
        .createQueryBuilder('work')
        .select(['work.id', 'work.orderId', 'work.assignedConnectionId', 'work.updatedAt'])
        .where('work.requestStatus = :unsubmitted', {
          unsubmitted: 'unsubmitted' satisfies FulfillmentRequestStatus,
        })
        .andWhere('work.status NOT IN (:...terminal)', {
          terminal: [...TERMINAL_FULFILLMENT_WORK_STATUSES],
        })
        .andWhere('work.assignedConnectionId IS NOT NULL')
        .andWhere('work.updatedAt < :idleBefore', { idleBefore: input.idleBefore });

      if (input.afterWorkId !== null) {
        qb.andWhere('work.id > :afterWorkId', { afterWorkId: input.afterWorkId });
      }

      const rows = await qb.orderBy('work.id', 'ASC').take(input.limit).getMany();

      // The predicate already excludes NULL; the narrowing is for the type.
      return rows.flatMap((row) =>
        row.assignedConnectionId === null
          ? []
          : [
              {
                workId: row.id,
                orderId: row.orderId,
                assignedConnectionId: row.assignedConnectionId,
                idleSince: row.updatedAt,
              },
            ]
      );
    } catch (error) {
      throw new FulfillmentPersistenceError('listStalledUnsubmittedWorks', error);
    }
  }

  async listUnrelayedShippedDispatches(
    input: ListUnrelayedShippedDispatchesInput
  ): Promise<UnrelayedShippedDispatch[]> {
    try {
      // Driven from the CLAIMS side deliberately. `dispatchRelayedAt IS NULL` is
      // true of nearly every row on `fulfillment_works` (a work only acquires the
      // stamp once it has shipped AND relayed), so it is not the selective
      // predicate; `("claimedAt") WHERE "eventKind" = 'shipped'` is, and it is
      // indexed for exactly this scan and its ordering.
      //
      // `getRawMany`, never `getMany`: the latter materialises entities and
      // silently DROPS a raw `addSelect`, which would leave `shippedAt` undefined
      // on every row (docs/lessons.md).
      const query = this.works
        .createQueryBuilder('work')
        .innerJoin(
          FulfillmentProgressClaimOrmEntity,
          'claim',
          'claim.workId = work.id AND claim.eventKind = :shippedKind'
        )
        // `alias.property` throughout, never raw-quoted SQL — the form the rest
        // of this file uses (`countParcelVerifications`, `listWorks`), and the
        // one TypeORM resolves through entity metadata rather than passing
        // through verbatim.
        .select('work.id', 'workId')
        .addSelect('work.orderId', 'orderId')
        .addSelect('claim.claimedAt', 'shippedAt')
        .where('work.dispatchRelayedAt IS NULL')
        .andWhere('claim.claimedAt < :shippedBefore')
        .setParameters({
          // A LITERAL, matched against a column deliberately left unconstrained
          // `text`. An adapter that spells its kind differently therefore simply
          // does not match — the fail-closed direction, since the cost is a relay
          // this pass does not re-drive rather than a relay it wrongly re-drives.
          shippedKind: 'shipped',
          shippedBefore: input.shippedBefore,
        })
        .orderBy('claim.claimedAt', 'ASC')
        // `limit`, not `take`: `take` plus a join makes TypeORM resolve every
        // ORDER BY term back to column metadata through a distinct-id subquery
        // (docs/lessons.md), which is neither needed nor wanted for a raw read.
        .limit(input.limit);
      if (input.excludeWorkIds !== undefined && input.excludeWorkIds.length > 0) {
        query.andWhere('work.id NOT IN (:...excludeWorkIds)', {
          excludeWorkIds: [...input.excludeWorkIds],
        });
      }
      const rows = await query.getRawMany<{ workId: string; orderId: string; shippedAt: Date }>();

      // Dedupe keeping the FIRST occurrence, which the ASC ordering makes the
      // oldest `shipped` claim — see the port for why the limit is applied to
      // claim rows rather than to an aggregate.
      const byWorkId = new Map<string, UnrelayedShippedDispatch>();
      for (const row of rows) {
        if (!byWorkId.has(row.workId)) {
          byWorkId.set(row.workId, {
            workId: row.workId,
            orderId: row.orderId,
            shippedAt: row.shippedAt,
          });
        }
      }
      return [...byWorkId.values()];
    } catch (error) {
      throw new FulfillmentPersistenceError('listUnrelayedShippedDispatches', error);
    }
  }

  async listWorksMissingSaleDecrementJob(
    input: ListWorksMissingSaleDecrementJobRepoInput
  ): Promise<WorkMissingSaleDecrementJob[]> {
    try {
      // Read-model reporting join (ADR-036): `order_records` and `sync_jobs` are
      // other contexts' tables, joined by name, read-only, every value bound. It
      // depends on `sync_jobs."idempotencyKey"` being globally unique and on the
      // producers' key prefix, taken from `SALE_DECREMENT_JOB_DEDUPE_PREFIX` so the
      // two cannot drift. It is a PREDICATE
      // (a frontier), not display enrichment, which is what ADR-036 admits.
      const rows = (await this.works.query(
        `SELECT w."id" AS "workId", w."orderId" AS "orderId", o."sourceConnectionId" AS "sourceConnectionId"
           FROM "fulfillment_works" w
           JOIN "order_records" o
             ON o."internalOrderId" = w."orderId"
            AND o."cancelledAt" IS NULL
          WHERE w."createdAt" < $1
            AND w."createdAt" >= $4
            AND w."status" <> 'cancelled'
            AND NOT EXISTS (
              SELECT 1 FROM "sync_jobs" j
               WHERE j."idempotencyKey" = $2 || w."id"
            )
          ORDER BY w."createdAt" ASC, w."id" ASC
          LIMIT $3`,
        [input.createdBefore, SALE_DECREMENT_JOB_DEDUPE_PREFIX, input.limit, input.createdAfter]
      )) as { workId: string; orderId: string; sourceConnectionId: string }[];
      return rows.map((row) => ({
        workId: row.workId,
        orderId: row.orderId,
        orderSourceConnectionId: row.sourceConnectionId,
      }));
    } catch (error) {
      throw new FulfillmentPersistenceError('listWorksMissingSaleDecrementJob', error);
    }
  }

  async listBlockingRejections(workId: string): Promise<FulfillmentWorkRejection[]> {
    try {
      const rows = await this.rejections.find({
        where: { fulfillmentWorkId: workId, blocking: true },
        order: { rejectedAt: 'DESC' },
      });
      return rows.map((row) => this.toRejectionDomain(row));
    } catch (error) {
      throw new FulfillmentPersistenceError('listBlockingRejections', error);
    }
  }

  async claimDispatchRelay(workId: string, at: Date): Promise<boolean> {
    // The `ShipmentRepository.claimWaybillRelay` shape: `IS NULL` in the WHERE
    // is what makes this atomic under two concurrent triggers. Exactly one
    // UPDATE can affect a row.
    //
    // Routed through `applyGuardedUpdate` rather than `repository.update` so it
    // bumps `version` like every other header transition. It is one: an
    // observer seeing the relay claimed at an UNCHANGED version is the
    // false-negative direction for optimistic concurrency — a stale client's
    // write would be accepted.
    return this.applyGuardedUpdate('claimDispatchRelay', (qb) =>
      qb
        .set({ dispatchRelayedAt: at, version: () => '"version" + 1' })
        .where('"id" = :id', { id: workId })
        .andWhere('"dispatchRelayedAt" IS NULL')
    );
  }

  async releaseDispatchRelay(workId: string): Promise<void> {
    // Conditional on `IS NOT NULL` — see the port's docblock. An unconditional
    // release would bump `version` on a row it did not change; `version` counts
    // state changes, not writes.
    const released = await this.applyGuardedUpdate('releaseDispatchRelay', (qb) =>
      qb
        .set({ dispatchRelayedAt: null, version: () => '"version" + 1' })
        .where('"id" = :id', { id: workId })
        .andWhere('"dispatchRelayedAt" IS NOT NULL')
    );
    if (!released) {
      // Not an error: re-releasing is harmless and the caller may not branch on
      // it. But a claim HOLDER releasing nothing means the row moved underneath
      // it, which is worth seeing.
      this.logger.debug(
        `releaseDispatchRelay: work ${workId} had no relay claim to release (already released or absent)`
      );
    }
  }

  async markInvoicePrinted(workId: string, at: Date): Promise<boolean> {
    // Fill-in-when-NULL, and deliberately no `version` bump — see the ORM
    // column's own docblock. A reprint is a no-op (`false`), never an error:
    // the caller (a document download) must not surface this as a failure.
    return this.applyGuardedUpdate('markInvoicePrinted', (qb) =>
      qb
        .set({ invoicePrintedAt: at })
        .where('"id" = :id', { id: workId })
        .andWhere('"invoicePrintedAt" IS NULL')
    );
  }

  async acknowledgeBuyerNote(workId: string, at: Date, byUserId: string): Promise<boolean> {
    // Fill-in-when-NULL, both columns in one statement so the instant and the
    // actor are one fact (a second packer never overwrites the first). No
    // `version` bump - see the ORM column's own docblock.
    return this.applyGuardedUpdate('acknowledgeBuyerNote', (qb) =>
      qb
        .set({ buyerNoteAcknowledgedAt: at, buyerNoteAcknowledgedByUserId: byUserId })
        .where('"id" = :id', { id: workId })
        .andWhere('"buyerNoteAcknowledgedAt" IS NULL')
    );
  }

  async markSlipPrinted(workId: string, at: Date): Promise<boolean> {
    // Same shape as `markInvoicePrinted`: fill-in-when-NULL, no version bump.
    return this.applyGuardedUpdate('markSlipPrinted', (qb) =>
      qb
        .set({ slipPrintedAt: at })
        .where('"id" = :id', { id: workId })
        .andWhere('"slipPrintedAt" IS NULL')
    );
  }

  async markLabelPrinted(workId: string, at: Date): Promise<boolean> {
    // Same shape as `markInvoicePrinted`. The caller lives in a SIBLING
    // context (`shipping`, off `Shipment.fulfillmentWorkId`) — this method
    // itself is unaware of that and takes only the work id it is handed.
    return this.applyGuardedUpdate('markLabelPrinted', (qb) =>
      qb
        .set({ labelPrintedAt: at })
        .where('"id" = :id', { id: workId })
        .andWhere('"labelPrintedAt" IS NULL')
    );
  }

  async claimCompletion(input: ClaimFulfillmentCompletionInput): Promise<boolean> {
    // At-most-once claim, guarded on BOTH the negative precondition
    // (`"completedAt" IS NULL`) and the positive one that must already hold
    // (`"parcelClosedAt" IS NOT NULL`) — a parcel cannot be completed before
    // it is packed. Bumps `version`, unlike the two print marks above: this is
    // the terminal legality-gated act on this surface, so a client polling the
    // parcel must see it as a state change.
    return this.applyGuardedUpdate('claimCompletion', (qb) => {
      const guarded = qb
        .set({
          completedAt: input.completedAt,
          completedByUserId: input.completedByUserId,
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        .andWhere('"completedAt" IS NULL')
        .andWhere('"parcelClosedAt" IS NOT NULL');
      return this.withVersionGuard(guarded, input.expectedVersion);
    });
  }

  async undoCompletion(input: UndoFulfillmentCompletionInput): Promise<boolean> {
    // The undo `claimCompletion` needed: an operator who tapped "done" by
    // mistake must be able to take it back WITHOUT the destructive
    // `reopenParcel` ceremony, which voids every scan on the parcel.
    // Undoing touches only the two columns `claimCompletion` wrote —
    // `parcelClosedAt` and every verification stay untouched — so a mis-tap
    // costs nothing but re-declaring the box done.
    //
    // Guarded `"completedAt" IS NOT NULL`, the mirror of `claimCompletion`'s
    // own guard: at-most-once in the other direction, so a repeat undo
    // (or a race with a concurrent one) reports `false` rather than clearing
    // an already-clear pair. Bumps `version` — the same legality-gated-act
    // reasoning `claimCompletion` states for itself.
    return this.applyGuardedUpdate('undoCompletion', (qb) => {
      const guarded = qb
        .set({
          completedAt: null,
          completedByUserId: null,
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        .andWhere('"completedAt" IS NOT NULL');
      return this.withVersionGuard(guarded, input.expectedVersion);
    });
  }

  async cancel(input: CancelFulfillmentWorkInput): Promise<boolean> {
    // ADR-054 requires a force-close to land on `cancelled` with a reason,
    // "never `closed`-as-completed" — so the reason is written in the same
    // statement as the status, and a cancelled row can never lack one.
    // Terminal states are excluded from `from`: re-cancelling reports
    // not-applied rather than moving `cancelledAt`.
    //
    // The set is `TERMINAL_FULFILLMENT_WORK_STATUSES`, not a literal (#2675
    // review). It used to be `['cancelled', 'closed']`, which omitted
    // `incomplete` — a status the domain declares terminal ("come to rest and
    // cannot move again") and for which `deriveSupportedActions` therefore
    // withholds `force_cancel`. So the write guard was strictly weaker than the
    // rule it exists to enforce, and nothing could go red on the disagreement:
    // an `incomplete` work reached through a caller that does not re-derive, or
    // through the ordinary race where a work becomes `incomplete` between the
    // derivation and this write, was stamped `cancelled` with a reason and a
    // `cancelledAt`, overwriting the partial-fulfilment disposition it had come
    // to rest in. Reading the exported vocabulary makes a fourth terminal status
    // enrol itself here instead of silently staying cancellable.
    return this.applyGuardedUpdate('cancel', (qb) => {
      const guarded = qb
        .set({
          status: 'cancelled',
          cancellationReason: input.reason,
          cancelledAt: input.cancelledAt,
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        .andWhere('"status" NOT IN (:...terminal)', {
          terminal: [...TERMINAL_FULFILLMENT_WORK_STATUSES],
        });
      return this.withVersionGuard(guarded, input.expectedVersion);
    });
  }

  async setExpedited(input: SetFulfillmentWorkExpeditedInput): Promise<boolean> {
    // The state guard is the OPPOSITE of what is being written, so the two
    // directions are one statement with one predicate shape. Expediting an
    // already-expedited work reports not-applied rather than re-stamping: the
    // instant is the tiebreak between two expedited parcels, and re-stamping it
    // would move this one behind every parcel pushed since — silently, under a
    // packer, which is exactly what D22 says a list must never do.
    //
    // Terminal statuses are excluded for the same reason `deriveSupportedActions`
    // withholds both verbs there: reordering work that will never be packed is
    // noise on a row whose only honest state is "do not pack this". Reading the
    // exported vocabulary rather than a literal makes a fourth terminal status
    // enrol itself here (the `cancel` precedent above).
    const expediting = input.expeditedAt !== null;
    return this.applyGuardedUpdate('setExpedited', (qb) => {
      const guarded = qb
        .set({ expeditedAt: input.expeditedAt, version: () => '"version" + 1' })
        .where('"id" = :id', { id: input.workId })
        .andWhere(expediting ? '"expeditedAt" IS NULL' : '"expeditedAt" IS NOT NULL')
        .andWhere('"status" NOT IN (:...terminal)', {
          terminal: [...TERMINAL_FULFILLMENT_WORK_STATUSES],
        });
      return this.withVersionGuard(guarded, input.expectedVersion);
    });
  }

  async listWorkIdsByOrderIds(orderIds: readonly string[]): Promise<Map<string, string[]>> {
    const byOrder = new Map<string, string[]>();
    // `IN ()` is a syntax error, not an empty set — and an empty ask has an
    // empty answer, so it never reaches the database.
    if (orderIds.length === 0) return byOrder;

    try {
      // Ids and the order id ONLY: this answers "how many parcels does this
      // order have, and which one is this" and nothing else, so hydrating the
      // aggregates would be a second worklist read for a number.
      const rows = await this.works
        .createQueryBuilder('work')
        .select(['work.id', 'work.orderId'])
        .where('work.orderId IN (:...orderIds)', { orderIds: [...orderIds] })
        // The same `createdAt, id` pair `listWorks` uses, and for the same
        // reason: `createdAt` alone is not unique, so without the tiebreak two
        // parcels created in the same millisecond could swap places between two
        // reads and a packer would see "parcel 1 of 2" become "parcel 2 of 2"
        // for the box in their hands.
        .orderBy('work.createdAt', 'ASC')
        .addOrderBy('work.id', 'ASC')
        .getMany();

      for (const row of rows) {
        const bucket = byOrder.get(row.orderId);
        if (bucket === undefined) byOrder.set(row.orderId, [row.id]);
        else bucket.push(row.id);
      }
      return byOrder;
    } catch (error) {
      throw new FulfillmentPersistenceError('listWorkIdsByOrderIds', error);
    }
  }

  async addLine(workId: string, line: CreateFulfillmentWorkLineInput): Promise<boolean> {
    if (!Number.isInteger(line.totalQuantity) || line.totalQuantity < 1) {
      throw new RangeError(`totalQuantity must be a positive integer, got ${String(line.totalQuantity)}`);
    }
    const terminal = [...TERMINAL_FULFILLMENT_WORK_STATUSES];
    try {
      // One statement, and the parent row is LOCKED (FOR SHARE): a plain
      // INSERT ... SELECT reads its snapshot at statement start and takes no row
      // lock, so a claimParcelClose that commits while this runs would not be
      // seen and the line would land on a closed parcel. With the lock the
      // statement waits for an in-flight close and re-checks parcelClosedAt
      // against the committed row; a close that starts later waits for this
      // insert. SHARE (not UPDATE) so two lines added at once do not serialise.
      // ON CONFLICT on the line identity makes a retry a no-op.
      const rows: unknown = await this.lines.query(
        `INSERT INTO "fulfillment_work_lines"
           ("fulfillmentWorkId", "orderLineId", "productVariantId", "totalQuantity")
         SELECT w."id", $2, $3, $4
           FROM "fulfillment_works" w
          WHERE w."id" = $1
            AND w."parcelClosedAt" IS NULL
            AND w."status" NOT IN (${terminal.map((_, i) => `$${i + 5}`).join(', ')})
            FOR SHARE OF w
         ON CONFLICT ("fulfillmentWorkId", "orderLineId") DO NOTHING
         RETURNING "id"`,
        [workId, line.orderLineId, line.productVariantId, line.totalQuantity, ...terminal]
      );
      return Array.isArray(rows) && rows.length > 0;
    } catch (error) {
      throw new FulfillmentPersistenceError('addLine', error);
    }
  }

  async recordLineProgress(input: RecordFulfillmentLineProgressInput): Promise<boolean> {
    // ## Deltas are validated here, then PARAMETERISED — not interpolated.
    //
    // `Number()` would be safe against injection (no number's decimal form
    // contains a quote or an identifier character), but it is not validation,
    // and interpolation fails in the wrong direction for three real inputs that
    // the compile-time `number` type does not stop at an untyped boundary:
    // `NaN` renders as the bare word `NaN`, which Postgres parses as a COLUMN
    // REFERENCE (`column "nan" does not exist`); a fractional delta fails as an
    // integer type error at write time rather than at the boundary; and a
    // negative delta is valid SQL that silently runs the counter BACKWARDS,
    // which the capacity CHECK cannot catch because the result stays in range.
    //
    // So the guard is explicit and the value is bound. The capacity CHECK
    // remains the backstop for over-fulfilment: a delta that would breach it
    // raises rather than silently clamping, because a progress event reporting
    // more than was asked for is a real disagreement with the holder and must
    // not be rounded away.
    assertCounterDelta('fulfilledDelta', input.fulfilledDelta);
    assertCounterDelta('cancelledDelta', input.cancelledDelta);

    try {
      const result = await this.lines
        .createQueryBuilder()
        .update(FulfillmentWorkLineOrmEntity)
        .set({
          fulfilledQuantity: () => '"fulfilledQuantity" + :fulfilledDelta',
          cancelledQuantity: () => '"cancelledQuantity" + :cancelledDelta',
          updatedAt: () => 'now()',
        })
        .setParameters({
          fulfilledDelta: input.fulfilledDelta,
          cancelledDelta: input.cancelledDelta,
        })
        .where('"fulfillmentWorkId" = :workId', { workId: input.workId })
        .andWhere('"orderLineId" = :orderLineId', { orderLineId: input.orderLineId })
        .execute();
      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new FulfillmentPersistenceError('recordLineProgress', error);
    }
  }

  async placeHold(input: PlaceFulfillmentHoldInput): Promise<FulfillmentHold> {
    try {
      return await this.dataSource.transaction(async (em) => {
        // ## Why the parent row is locked, and why counting alone is not enough
        //
        // Postgres defaults to READ COMMITTED. Two concurrent `placeHold` calls
        // on a work carrying nine active holds each run the count below, each
        // sees 9 (the other's INSERT is uncommitted and therefore invisible),
        // both pass the cap, both insert — and the work ends up with ELEVEN
        // active holds, silently, with no error raised anywhere. An invariant
        // violated with no observable is the worst failure shape available.
        //
        // Being inside a transaction buys nothing on its own: a plain SELECT
        // takes no locks. Nor can `SELECT … FOR UPDATE` over `fulfillment_holds`
        // help — this is a PHANTOM, and the offending rows do not exist yet to
        // be locked. Locking the PARENT `fulfillment_works` row is what
        // serialises count-then-insert per work object, which is the only thing
        // that makes the cap true.
        const parent = await em
          .createQueryBuilder(FulfillmentWorkOrmEntity, 'work')
          .setLock('pessimistic_write')
          .where('work.id = :id', { id: input.workId })
          .getOne();
        if (parent === null) throw new FulfillmentWorkNotFoundError(input.workId);

        // ## The optimistic token, checked under the lock taken above
        //
        // A read-compare is normally read-then-act and racy — but the parent row
        // is held `FOR UPDATE` from here to commit, so no peer can move
        // `version` in between. This is the same serialisation the hold cap
        // relies on, reused rather than a second mechanism.
        if (input.expectedVersion !== undefined && parent.version !== input.expectedVersion) {
          throw new FulfillmentWorkVersionMismatchError(
            input.workId,
            input.expectedVersion,
            parent.version
          );
        }

        const active = await em.count(FulfillmentHoldOrmEntity, {
          where: { fulfillmentWorkId: input.workId, releasedAt: IsNull() },
        });
        if (active >= FULFILLMENT_HOLD_ACTIVE_LIMIT) {
          throw new FulfillmentHoldLimitExceededError(
            input.workId,
            active,
            FULFILLMENT_HOLD_ACTIVE_LIMIT
          );
        }

        const hold = new FulfillmentHoldOrmEntity();
        hold.fulfillmentWorkId = input.workId;
        hold.reason = input.reason;
        hold.note = input.note ?? null;
        hold.placedByUserId = input.placedByUserId ?? null;
        hold.placedByService = input.placedByService ?? null;
        hold.placedAt = input.placedAt;
        hold.releasedAt = null;
        hold.releasedByUserId = null;
        hold.releaseNote = null;

        const saved = await em.save(FulfillmentHoldOrmEntity, hold);

        // Placing a hold IS a state change: it adds `release_hold` and
        // suppresses every forward-motion action. Leaving `version` still while
        // `supportedActions` moved is the false-negative direction for
        // optimistic concurrency — `claimDispatchRelay` names it in those words
        // — and would let a stale client's next write through.
        await em.increment(FulfillmentWorkOrmEntity, { id: input.workId }, 'version', 1);

        return this.toHoldDomain(saved);
      });
    } catch (error) {
      if (
        error instanceof FulfillmentHoldLimitExceededError ||
        error instanceof FulfillmentWorkNotFoundError ||
        error instanceof FulfillmentWorkVersionMismatchError
      ) {
        throw error;
      }
      throw new FulfillmentPersistenceError('placeHold', error);
    }
  }

  async releaseHold(input: ReleaseFulfillmentHoldInput): Promise<FulfillmentHold> {
    try {
      return await this.dataSource.transaction(async (em) => {
        // The hold is located first because it is what carries the work id —
        // `workId` on the input is optional, and a caller passing no
        // `expectedVersion` has no reason to supply it.
        const existing = await em.findOne(FulfillmentHoldOrmEntity, {
          where: { id: input.holdId },
        });
        if (existing === null) throw new FulfillmentHoldNotFoundError(input.holdId);

        const workId = input.workId ?? existing.fulfillmentWorkId;

        // ## The optimistic token, checked under a lock — the `placeHold` shape
        //
        // Only taken when a token was supplied: an unguarded caller pays no
        // lock. Held `FOR UPDATE` to commit, so the compare is not read-then-act.
        if (input.expectedVersion !== undefined) {
          const parent = await em
            .createQueryBuilder(FulfillmentWorkOrmEntity, 'work')
            .setLock('pessimistic_write')
            .where('work.id = :id', { id: workId })
            .getOne();
          if (parent === null) throw new FulfillmentWorkNotFoundError(workId);
          if (parent.version !== input.expectedVersion) {
            throw new FulfillmentWorkVersionMismatchError(
              workId,
              input.expectedVersion,
              parent.version
            );
          }
        }

        // Conditional on `releasedAt IS NULL`: `affected` and the returned row
        // cannot disagree, and there is no read-after-write.
        const result = await em
          .createQueryBuilder()
          .update(FulfillmentHoldOrmEntity)
          .set({
            releasedAt: input.releasedAt,
            releasedByUserId: input.releasedByUserId ?? null,
            releaseNote: input.releaseNote ?? null,
          })
          .where('"id" = :id AND "releasedAt" IS NULL', { id: input.holdId })
          .returning('*')
          .execute();

        const rows = result.raw as FulfillmentHoldOrmEntity[];
        if (rows.length === 0) {
          // Zero rows now has ONE remaining cause — the hold exists (checked
          // above) and was already released. A benign double-release and a
          // dangling id stay different facts, reported by different errors.
          //
          // `existing.releasedAt` cannot be null here, but falling back to the
          // CALLER's timestamp would report a fabricated moment of release as an
          // audit fact, so the impossible branch is reported as itself.
          if (existing.releasedAt === null) {
            throw new FulfillmentPersistenceError(
              'releaseHold',
              new Error(
                `Hold ${input.holdId} matched no conditional update yet reads as unreleased`
              )
            );
          }
          throw new FulfillmentHoldAlreadyReleasedError(input.holdId, existing.releasedAt);
        }

        // Releasing a hold is a state change for the same reason placing one is:
        // it restores forward-motion actions. See `placeHold`.
        await em.increment(FulfillmentWorkOrmEntity, { id: workId }, 'version', 1);

        return this.toHoldDomain(rows[0]);
      });
    } catch (error) {
      if (
        error instanceof FulfillmentHoldNotFoundError ||
        error instanceof FulfillmentHoldAlreadyReleasedError ||
        error instanceof FulfillmentWorkNotFoundError ||
        error instanceof FulfillmentWorkVersionMismatchError ||
        error instanceof FulfillmentPersistenceError
      ) {
        throw error;
      }
      throw new FulfillmentPersistenceError('releaseHold', error);
    }
  }

  async listWorks(filter: FulfillmentWorkListFilter): Promise<FulfillmentWorkPage> {
    try {
      // Clamped HERE as well as in the request DTO. Reported === enforced: a
      // caller that bypasses the HTTP boundary (a worker, a future MCP tool)
      // must not be able to ask for an unbounded page either.
      const limit = clampWorklistLimit(filter.limit);
      const offset = clampWorklistOffset(filter.offset);

      const qb = this.works.createQueryBuilder('work');
      if (filter.status !== undefined && filter.status.length > 0) {
        qb.andWhere('work.status IN (:...status)', { status: [...filter.status] });
      }
      if (filter.requestStatus !== undefined && filter.requestStatus.length > 0) {
        qb.andWhere('work.requestStatus IN (:...requestStatus)', {
          requestStatus: [...filter.requestStatus],
        });
      }
      if (filter.locationId !== undefined) {
        qb.andWhere('work.locationId = :locationId', { locationId: filter.locationId });
      }
      if (filter.orderId !== undefined) {
        qb.andWhere('work.orderId = :orderId', { orderId: filter.orderId });
      }
      if (filter.assignedConnectionId !== undefined) {
        // An EMPTY list means "these zero connections", never "any" — see the
        // filter's own docblock. `IN ()` is a Postgres syntax error rather than
        // an empty set, so it is spelled as an always-false predicate instead of
        // being dropped: dropping it would widen the page to every executor's
        // work, which for the bench caller is the one wrong answer.
        if (filter.assignedConnectionId.length === 0) {
          qb.andWhere('1 = 0');
        } else {
          qb.andWhere('work.assignedConnectionId IN (:...assignedConnectionId)', {
            assignedConnectionId: [...filter.assignedConnectionId],
          });
        }
      }
      if (filter.orderSource !== undefined) {
        // `order_records` is another context's table, read by name as a predicate (ADR-036).
        qb.andWhere(
          `(EXISTS (SELECT 1 FROM "order_records" o
              WHERE o."internalOrderId" = work."orderId"
                AND o."sourceConnectionId" = ANY(:orderSources))
            OR work."assignedToUserId" = :orAssignedToUserId)`,
          {
            orderSources: [...filter.orderSource.connectionIds],
            orAssignedToUserId: filter.orderSource.orAssignedToUserId ?? null,
          }
        );
      }
      if (filter.parcelClosed !== undefined) {
        // Three-state: absent selects both. `true` is the bench's
        // packed-but-unlabelled predicate (#2418, story F4).
        qb.andWhere(
          filter.parcelClosed
            ? 'work.parcelClosedAt IS NOT NULL'
            : 'work.parcelClosedAt IS NULL'
        );
      }
      // #3413's "packed today" range, independent of `parcelClosed` above —
      // a half-open window on the caller's own instants.
      if (filter.parcelClosedAfter !== undefined) {
        qb.andWhere('work.parcelClosedAt >= :parcelClosedAfter', {
          parcelClosedAfter: filter.parcelClosedAfter,
        });
      }
      if (filter.packedByUserId !== undefined) {
        qb.andWhere('work.packedByUserId = :packedByUserId', {
          packedByUserId: filter.packedByUserId,
        });
      }
      if (filter.parcelClosedBefore !== undefined) {
        qb.andWhere('work.parcelClosedAt < :parcelClosedBefore', {
          parcelClosedBefore: filter.parcelClosedBefore,
        });
      }

      // `createdAt` alone is not unique, so a page boundary landing inside a
      // same-timestamp run would drop or repeat rows between pages. The id is
      // the tiebreak that makes the page stable.
      //
      // The direction is the caller's (#2416) and defaults to DESC, which is
      // what this read has always done. It decides WHICH rows a truncated page
      // contains, not merely their order — see `FulfillmentWorkListFilter.orderBy`.
      const direction = filter.orderBy === 'createdAt_ASC' ? 'ASC' : 'DESC';
      const [headers, total] = await qb
        .orderBy('work.createdAt', direction)
        .addOrderBy('work.id', direction)
        .take(limit)
        .skip(offset)
        .getManyAndCount();

      if (headers.length === 0) return { works: [], total };

      // One query for the page's lines, not one per work.
      const lines = await this.lines.find({
        where: { fulfillmentWorkId: In(headers.map((header) => header.id)) },
        order: { createdAt: 'ASC' },
      });
      const linesByWork = new Map<string, FulfillmentWorkLineOrmEntity[]>();
      for (const line of lines) {
        const bucket = linesByWork.get(line.fulfillmentWorkId);
        if (bucket === undefined) linesByWork.set(line.fulfillmentWorkId, [line]);
        else bucket.push(line);
      }

      return {
        works: headers.map((header) => this.toDomain(header, linesByWork.get(header.id) ?? [])),
        total,
      };
    } catch (error) {
      throw new FulfillmentPersistenceError('listWorks', error);
    }
  }

  async listActiveHoldsForWorks(
    workIds: readonly string[]
  ): Promise<Map<string, FulfillmentHold[]>> {
    const byWork = new Map<string, FulfillmentHold[]>();
    // `In([])` is an empty-set query rather than a syntax error, but issuing it
    // at all is pointless; short-circuiting also keeps the caller's page-of-zero
    // path free of a round trip.
    if (workIds.length === 0) return byWork;

    try {
      const rows = await this.holds.find({
        where: { fulfillmentWorkId: In([...workIds]), releasedAt: IsNull() },
        order: { placedAt: 'ASC' },
      });
      for (const row of rows) {
        const hold = this.toHoldDomain(row);
        const bucket = byWork.get(row.fulfillmentWorkId);
        if (bucket === undefined) byWork.set(row.fulfillmentWorkId, [hold]);
        else bucket.push(hold);
      }
      return byWork;
    } catch (error) {
      throw new FulfillmentPersistenceError('listActiveHoldsForWorks', error);
    }
  }

  async listActiveHolds(workId: string): Promise<FulfillmentHold[]> {
    try {
      const rows = await this.holds.find({
        where: { fulfillmentWorkId: workId, releasedAt: IsNull() },
        order: { placedAt: 'ASC' },
      });
      return rows.map((row) => this.toHoldDomain(row));
    } catch (error) {
      throw new FulfillmentPersistenceError('listActiveHolds', error);
    }
  }

  /**
   * The one place a guarded UPDATE on `fulfillment_works` is issued, so the
   * `?? 0` and the error conversion cannot be forgotten per transition.
   */
  /**
   * Attach the optimistic-concurrency precondition to a conditional UPDATE.
   *
   * Applied to the SAME statement as the state guard, which is the whole design
   * (#2406 / REVIEW C10): the state predicate, the version predicate and the
   * write commit together, so no window exists between checking the token and
   * using it. A separate claim-then-act would both reverse `version`'s
   * "counts state changes, not writes" contract and leave that window open.
   *
   * `undefined` attaches nothing, which is what keeps every pre-#2406 caller
   * byte-identical.
   */
  private withVersionGuard(
    qb: UpdateQueryBuilder<FulfillmentWorkOrmEntity>,
    expectedVersion: number | undefined
  ): UpdateQueryBuilder<FulfillmentWorkOrmEntity> {
    if (expectedVersion === undefined) return qb;
    return qb.andWhere('"version" = :expectedVersion', { expectedVersion });
  }

  private async applyGuardedUpdate(
    operation: string,
    build: (
      qb: UpdateQueryBuilder<FulfillmentWorkOrmEntity>
    ) => UpdateQueryBuilder<FulfillmentWorkOrmEntity>
  ): Promise<boolean> {
    try {
      const base = this.works.createQueryBuilder().update(FulfillmentWorkOrmEntity);
      const result = await build(base).execute();
      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new FulfillmentPersistenceError(operation, error);
    }
  }

  /**
   * The RETURNING sibling of `applyGuardedUpdate`.
   *
   * A SEPARATE method rather than a widened signature on the shared helper:
   * that one answers `boolean` and seven callers depend on it, and its docblock
   * exists precisely so the `?? 0` and the error conversion cannot be forgotten
   * per transition. Widening a discipline-carrying choke point so one caller can
   * read a column back would erode the discipline for the other seven. The two
   * share the shape and the error translation; only the projection differs.
   */
  private async applyGuardedUpdateReturning(
    operation: string,
    build: (
      qb: UpdateQueryBuilder<FulfillmentWorkOrmEntity>
    ) => UpdateQueryBuilder<FulfillmentWorkOrmEntity>
  ): Promise<Array<Partial<FulfillmentWorkOrmEntity>>> {
    try {
      const base = this.works.createQueryBuilder().update(FulfillmentWorkOrmEntity);
      const result = await build(base).execute();
      // `raw` is `any` from TypeORM; an unapplied UPDATE returns an empty array
      // rather than a row, which is what makes `rows[0]` the claim test.
      const raw: unknown = result.raw;
      return Array.isArray(raw) ? (raw as Array<Partial<FulfillmentWorkOrmEntity>>) : [];
    } catch (error) {
      throw new FulfillmentPersistenceError(operation, error);
    }
  }

  private toRejectionDomain(entity: FulfillmentWorkRejectionOrmEntity): FulfillmentWorkRejection {
    return {
      id: entity.id,
      fulfillmentWorkId: entity.fulfillmentWorkId,
      orderId: entity.orderId,
      connectionId: entity.connectionId,
      assignmentAttempt: Number(entity.assignmentAttempt),
      reason: entity.reason,
      blocking: entity.blocking,
      detail: entity.detail,
      rejectedAt: entity.rejectedAt,
    };
  }

  /**
   * Whether `error` is a unique violation on ONE named constraint.
   *
   * Constraint-scoped rather than code-scoped: a bare `23505` test would let a
   * collision on any other index — present or future — be reported as this
   * one's domain error. A `QueryFailedError` carrying any other code or
   * constraint still propagates untranslated, deliberately: a repository that
   * swallowed every database error would be worse than one that leaked.
   */
  private isUniqueViolationOn(error: unknown, constraint: string): boolean {
    if (!(error instanceof QueryFailedError)) return false;
    // `QueryFailedError.driverError` is typed `any`, so it is narrowed through
    // `unknown` rather than an intersection cast — the intersection would leave
    // every member access unsafe.
    const readString = (source: unknown, key: 'code' | 'constraint'): string | undefined => {
      if (typeof source !== 'object' || source === null) return undefined;
      const value = (source as Record<string, unknown>)[key];
      return typeof value === 'string' ? value : undefined;
    };

    const driverError = (error as { driverError?: unknown }).driverError;
    const code = readString(error, 'code') ?? readString(driverError, 'code');
    const name = readString(error, 'constraint') ?? readString(driverError, 'constraint');
    return code === PG_UNIQUE_VIOLATION && name === constraint;
  }

  private toDomain(
    header: FulfillmentWorkOrmEntity,
    lines: FulfillmentWorkLineOrmEntity[]
  ): FulfillmentWork {
    return {
      id: header.id,
      orderId: header.orderId,
      locationId: header.locationId,
      deliveryMethod: header.deliveryMethod,
      assignedConnectionId: header.assignedConnectionId,
      assignedToUserId: header.assignedToUserId,
      unassignedSince: header.unassignedSince,
      selfServeEligible: header.selfServeEligible,
      // Narrow-or-fallback, never a blind cast — both guards ship in this same
      // context (#2391), so unlike `HoldReason` there is no leaf constraint
      // here. A row written by a newer release and rolled back reads as the
      // initial state rather than as an unrenderable value.
      status: isFulfillmentWorkStatus(header.status)
        ? header.status
        : ('open' satisfies FulfillmentWorkStatus),
      requestStatus: isFulfillmentRequestStatus(header.requestStatus)
        ? header.requestStatus
        : ('unsubmitted' satisfies FulfillmentRequestStatus),
      assignmentAttempt: Number(header.assignmentAttempt),
      cancellationReason:
        header.cancellationReason === null
          ? null
          : (header.cancellationReason as FulfillmentWork['cancellationReason']),
      version: Number(header.version),
      cancelledAt: header.cancelledAt,
      dispatchRelayedAt: header.dispatchRelayedAt,
      expeditedAt: header.expeditedAt,
      acceptedAt: header.acceptedAt,
      externalWorkId: header.externalWorkId,
      parcelClosedAt: header.parcelClosedAt,
      packedByUserId: header.packedByUserId,
      packedByService: header.packedByService,
      invoicePrintedAt: header.invoicePrintedAt,
      labelPrintedAt: header.labelPrintedAt,
      slipPrintedAt: header.slipPrintedAt ?? null,
      buyerNoteAcknowledgedAt: header.buyerNoteAcknowledgedAt,
      buyerNoteAcknowledgedByUserId: header.buyerNoteAcknowledgedByUserId,
      completedAt: header.completedAt,
      completedByUserId: header.completedByUserId,
      lines: lines.map((line) => this.toLineDomain(line)),
      createdAt: header.createdAt,
      updatedAt: header.updatedAt,
    };
  }

  private toLineDomain(entity: FulfillmentWorkLineOrmEntity): FulfillmentWorkLine {
    return {
      id: entity.id,
      orderLineId: entity.orderLineId,
      productVariantId: entity.productVariantId,
      // `integer` comes back from pg as a number already, but a DEFAULT-ed
      // column read through an older row could be undefined; coerce once here.
      totalQuantity: Number(entity.totalQuantity),
      fulfilledQuantity: Number(entity.fulfilledQuantity),
      cancelledQuantity: Number(entity.cancelledQuantity),
    };
  }

  private toHoldDomain(entity: FulfillmentHoldOrmEntity): FulfillmentHold {
    return {
      id: entity.id,
      fulfillmentWorkId: entity.fulfillmentWorkId,
      // Cast, not narrowed — `isHoldReason` is a VALUE import from a sibling
      // context, which `barrel-purity.spec.ts` forbids from a registered
      // zero-sibling-edge leaf unconditionally. The write path keeps this
      // honest: the port accepts a `HoldReason`, so every row this context
      // writes is valid by construction. See `domain/types/fulfillment-hold.types.ts`.
      reason: entity.reason as HoldReason,
      note: entity.note,
      placedByUserId: entity.placedByUserId,
      placedByService: entity.placedByService,
      placedAt: entity.placedAt,
      releasedAt: entity.releasedAt,
      releasedByUserId: entity.releasedByUserId,
      releaseNote: entity.releaseNote,
    };
  }

  // ---------------------------------------------------------------------------
  // Parcel verification at the pack bench (#2418, spec § 2.5)
  // ---------------------------------------------------------------------------

  async lockWorkForVerification(
    workId: string,
    transaction: FulfillmentWorkTransaction
  ): Promise<FulfillmentWork | null> {
    const manager = transaction as EntityManager;
    try {
      // `SELECT … FOR UPDATE` on the PARENT row, which is the whole of what
      // makes the per-line over-pack cap (E3) enforceable: the cap is greater
      // than one, so no unique index can express it, and the row that would
      // conflict is a phantom until it exists. That is the identical
      // adjudication `fulfillment_holds` already carries for its ≤10
      // active-hold cap, one table over.
      const header = await manager
        .createQueryBuilder(FulfillmentWorkOrmEntity, 'work')
        .setLock('pessimistic_write')
        .where('work.id = :workId', { workId })
        .getOne();
      if (header === null) return null;

      // Lines are re-read INSIDE the lock, never carried in from an earlier
      // read: `cancelledQuantity` moves independently of packing and the close
      // predicate is computed from it.
      const lines = await manager.find(FulfillmentWorkLineOrmEntity, {
        where: { fulfillmentWorkId: workId },
        order: { createdAt: 'ASC' },
      });
      return this.toDomain(header, lines);
    } catch (error) {
      throw new FulfillmentPersistenceError('lockWorkForVerification', error);
    }
  }

  async recordParcelVerification(
    input: RecordParcelVerificationInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean> {
    const manager = transaction as EntityManager | undefined;
    const repo =
      manager === undefined
        ? this.verifications
        : manager.getRepository(FulfillmentWorkVerificationOrmEntity);
    try {
      // `ON CONFLICT DO NOTHING` against the gesture index, never a
      // read-then-insert: at READ COMMITTED the conflicting row cannot be
      // locked before it exists. The conflict target is NAMED rather than left
      // bare, so a second unique index added later cannot report an unrelated
      // collision as "already recorded" and silently swallow a real unit.
      const result = await repo
        .createQueryBuilder()
        .insert()
        .into(FulfillmentWorkVerificationOrmEntity)
        .values({
          fulfillmentWorkId: input.workId,
          workLineId: input.workLineId,
          gestureId: input.gestureId,
          verifiedByUserId: input.verifiedByUserId,
          verifiedAt: input.verifiedAt,
          voidedAt: null,
          voidedByUserId: null,
        })
        .onConflict('("fulfillmentWorkId", "gestureId") DO NOTHING')
        .returning('id')
        .execute();
      const raw: unknown = result.raw;
      return Array.isArray(raw) && raw.length > 0;
    } catch (error) {
      throw new FulfillmentPersistenceError('recordParcelVerification', error);
    }
  }

  async countParcelVerifications(
    workId: string,
    transaction?: FulfillmentWorkTransaction
  ): Promise<ParcelVerifiedCount[]> {
    const manager = transaction as EntityManager | undefined;
    const repo =
      manager === undefined
        ? this.verifications
        : manager.getRepository(FulfillmentWorkVerificationOrmEntity);
    try {
      const rows = await repo
        .createQueryBuilder('verification')
        .select('verification.workLineId', 'workLineId')
        .addSelect('COUNT(*)', 'verifiedQuantity')
        .where('verification.fulfillmentWorkId = :workId', { workId })
        // Voided rows are history: a reopen takes its units back out of the box
        // (E6). This is the predicate the partial index serves.
        .andWhere('verification.voidedAt IS NULL')
        .groupBy('verification.workLineId')
        .getRawMany<{ workLineId: string; verifiedQuantity: string }>();
      return rows.map((row) => ({
        workLineId: row.workLineId,
        verifiedQuantity: Number(row.verifiedQuantity),
      }));
    } catch (error) {
      throw new FulfillmentPersistenceError('countParcelVerifications', error);
    }
  }

  async claimParcelClose(
    input: ClaimParcelCloseInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean> {
    const manager = transaction as EntityManager | undefined;
    try {
      const base =
        manager === undefined
          ? this.works.createQueryBuilder().update(FulfillmentWorkOrmEntity)
          : manager.createQueryBuilder().update(FulfillmentWorkOrmEntity);
      const result = await base
        .set({
          parcelClosedAt: input.closedAt,
          packedByUserId: input.packedByUserId,
          // `version` counts STATE CHANGES, and a client polling this parcel
          // must see the close as one. Every other header write on this
          // repository bumps it; a close that did not would make the optimistic
          // token lie about the row.
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        // The at-most-once claim (the `recordAcceptance` / `claimWaybillRelay`
        // idiom): two completing verifications race, exactly one wins, and the
        // loser never rewrites `packedByUserId`.
        .andWhere('"parcelClosedAt" IS NULL')
        .execute();
      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new FulfillmentPersistenceError('claimParcelClose', error);
    }
  }

  async reopenParcel(
    input: ReopenParcelWriteInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean> {
    const run = async (manager: EntityManager): Promise<boolean> => {
      const update = manager
        .createQueryBuilder()
        .update(FulfillmentWorkOrmEntity)
        .set({
          parcelClosedAt: null,
          packedByUserId: null,
          packedByService: null,
          // A completed parcel cannot survive being reopened — "this box is
          // not finished after all" is what a reopen MEANS, so `completedAt`
          // / `completedByUserId` are cleared in this SAME statement rather
          // than a second write a crash between the two could leave half-
          // applied. Before this fix, `reopenParcel` guarded only on
          // `parcelClosedAt`, so a completed-then-reopened parcel kept its
          // stale `completedAt` while `parcelClosedAt` went NULL — a state no
          // list query selects: the bench rail filters on `completedAt`,
          // "packed today" keys on `parcelClosedAt` (which this write just
          // cleared), and the unlabelled-parcels list requires
          // `parcelClosed: true`. The parcel became findable by nobody.
          completedAt: null,
          completedByUserId: null,
          version: () => '"version" + 1',
        })
        .where('"id" = :id', { id: input.workId })
        // The mirror of the close claim, which is what makes the service's
        // `not-closed` refusal race-safe rather than a pre-read.
        .andWhere('"parcelClosedAt" IS NOT NULL');
      const guarded =
        input.expectedVersion === undefined
          ? update
          : update.andWhere('"version" = :expectedVersion', {
              expectedVersion: input.expectedVersion,
            });
      const result = await guarded.execute();
      if ((result.affected ?? 0) === 0) return false;

      // Voiding, never deleting: these two columns ARE the reopen audit — who
      // and when — which is why no `lastReopenedAt` column exists on the work.
      // And voiding, never KEEPING: a closed parcel's counts are by definition
      // full, so keeping them would re-shut the box on the next recount and
      // "verification resumes" would be unexpressible.
      await manager
        .createQueryBuilder()
        .update(FulfillmentWorkVerificationOrmEntity)
        .set({ voidedAt: input.reopenedAt, voidedByUserId: input.reopenedByUserId })
        .where('"fulfillmentWorkId" = :workId', { workId: input.workId })
        .andWhere('"voidedAt" IS NULL')
        .execute();
      return true;
    };

    try {
      const manager = transaction as EntityManager | undefined;
      // Both writes or neither: a cleared `parcelClosedAt` beside a full ledger
      // would re-close the parcel on the very next scan.
      return manager === undefined
        ? await this.dataSource.transaction(async (m) => run(m))
        : await run(manager);
    } catch (error) {
      throw new FulfillmentPersistenceError('reopenParcel', error);
    }
  }

  async findLatestActiveVerification(
    workId: string,
    transaction?: FulfillmentWorkTransaction
  ): Promise<LatestActiveParcelVerification | null> {
    const manager = transaction as EntityManager | undefined;
    const repo =
      manager === undefined
        ? this.verifications
        : manager.getRepository(FulfillmentWorkVerificationOrmEntity);
    try {
      const row = await repo
        .createQueryBuilder('verification')
        .where('verification.fulfillmentWorkId = :workId', { workId })
        .andWhere('verification.voidedAt IS NULL')
        .orderBy('verification.verifiedAt', 'DESC')
        .getOne();
      if (row === null) return null;
      return { id: row.id, workLineId: row.workLineId, verifiedByUserId: row.verifiedByUserId };
    } catch (error) {
      throw new FulfillmentPersistenceError('findLatestActiveVerification', error);
    }
  }

  async findLatestActiveVerificationForLine(
    workId: string,
    workLineId: string,
    transaction?: FulfillmentWorkTransaction
  ): Promise<LatestActiveParcelVerification | null> {
    const manager = transaction as EntityManager | undefined;
    const repo =
      manager === undefined
        ? this.verifications
        : manager.getRepository(FulfillmentWorkVerificationOrmEntity);
    try {
      const row = await repo
        .createQueryBuilder('verification')
        .where('verification.fulfillmentWorkId = :workId', { workId })
        .andWhere('verification.workLineId = :workLineId', { workLineId })
        .andWhere('verification.voidedAt IS NULL')
        .orderBy('verification.verifiedAt', 'DESC')
        .getOne();
      if (row === null) return null;
      return { id: row.id, workLineId: row.workLineId, verifiedByUserId: row.verifiedByUserId };
    } catch (error) {
      throw new FulfillmentPersistenceError('findLatestActiveVerificationForLine', error);
    }
  }

  async listVerifications(workId: string): Promise<readonly ParcelVerificationEvent[]> {
    try {
      const rows = await this.verifications
        .createQueryBuilder('verification')
        .where('verification.fulfillmentWorkId = :workId', { workId })
        .orderBy('verification.verifiedAt', 'DESC')
        .getMany();
      return rows.map((row) => ({
        workLineId: row.workLineId,
        verifiedByUserId: row.verifiedByUserId,
        verifiedAt: row.verifiedAt,
        voidedAt: row.voidedAt,
        voidedByUserId: row.voidedByUserId,
      }));
    } catch (error) {
      throw new FulfillmentPersistenceError('listVerifications', error);
    }
  }

  async voidVerificationById(
    verificationId: string,
    input: VoidLastVerificationWriteInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean> {
    const manager = transaction as EntityManager | undefined;
    try {
      const base =
        manager === undefined
          ? this.verifications.createQueryBuilder().update(FulfillmentWorkVerificationOrmEntity)
          : manager.createQueryBuilder().update(FulfillmentWorkVerificationOrmEntity);
      const result = await base
        .set({ voidedAt: input.voidedAt, voidedByUserId: input.voidedByUserId })
        .where('"id" = :id', { id: verificationId })
        // At-most-once: a concurrent reopen or a second undo racing this one
        // may have voided the row already, in which case this write must be
        // a no-op rather than a double-void.
        .andWhere('"voidedAt" IS NULL')
        .execute();
      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new FulfillmentPersistenceError('voidVerificationById', error);
    }
  }
}

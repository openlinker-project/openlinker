/**
 * Return Repository
 *
 * TypeORM implementation of `ReturnRepositoryPort` (#2327, ADR-060).
 *
 * **Ids are minted with `formatInternalId('Return')`**, which falls through to
 * the lowercased default and yields `ol_return_*`. That is deliberate and
 * complete: there is NO `ENTITY_TYPE_ID_PREFIX` override and NO
 * `CoreEntityTypeValues` member, because that union is the *external-mapping*
 * vocabulary and a return is not mapped through `identifier_mappings` —
 * `externalReturnId` is a column on the row itself, resolved by the partial
 * unique index rather than by the mapping service. A later reader should not
 * "fix" the omission. Same shape as `LocationRepository`'s
 * `formatInternalId('Location')` and `ShipmentRepository`'s `'Shipment'`.
 *
 * The header and its lines are written in ONE transaction: a return without its
 * lines is not a return, so a partial write must never be observable — least of
 * all by #2328's update-or-create, which would read the header, find no lines,
 * and conclude the source had sent none.
 *
 * @module libs/core/src/returns/infrastructure/persistence/repositories
 * @implements {ReturnRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import type { EntityManager, SelectQueryBuilder } from 'typeorm';
import { formatInternalId } from '@openlinker/core/identifier-mapping';
import type { RefundReason } from '@openlinker/core/orders/types';
import { Logger } from '@openlinker/shared/logging';
import { ReturnOrmEntity } from '../entities/return.orm-entity';
import { ReturnLineOrmEntity } from '../entities/return-line.orm-entity';
import { ReturnLineEventOrmEntity } from '../entities/return-line-event.orm-entity';
import { ReturnRecord } from '../../../domain/entities/return-record.entity';
import { ReturnLine } from '../../../domain/entities/return-line.entity';
import { ReturnLineEvent } from '../../../domain/entities/return-line-event.entity';
import { narrowRefundReason } from '../../../domain/return-reason.mapper';
import { ReturnPersistenceError } from '../../../domain/exceptions/return-persistence.error';
import type {
  ReturnAttributionMatch,
  ReturnLineWriteDecision,
  ReturnRepositoryPort,
} from '../../../domain/ports/return-repository.port';
import type { CreateReturnRecordInput, ReturnOrigin } from '../../../domain/types/return.types';
import type {
  ReturnTimelineContext,
  ReturnTimelineEntriesForOrder,
  ReturnTimelineEntry,
} from '../../../domain/types/return-timeline-entry.types';
import type {
  UpsertReturnRecordInput,
  UpsertReturnResult,
} from '../../../domain/types/return-upsert.types';
import type {
  ReturnSourceSweepFilter,
  ReturnSweepCandidate,
} from '../../../domain/types/return-sweep.types';
import type { ReturnReattributionCandidate } from '../../../domain/types/return-reattribution.types';
import type {
  OpenReturnOrderSummary,
  ReturnBucketCounts,
  ReturnListFilter,
  ReturnStageCounts,
} from '../../../domain/types/return-query.types';
import { ReturnSegmentValues } from '../../../domain/types/return-segment.types';
import {
  ReturnListTabValues,
  type ReturnListTab,
  type ReturnReasonsReport,
  type ReturnTabCounts,
} from '../../../domain/types/return-query.types';
import type {
  ReturnSegment,
  ReturnSegmentCounts,
} from '../../../domain/types/return-segment.types';
import { ReturnStageValues } from '../../../domain/types/return-stage.types';
import type { ReturnStage, ReturnStageCounters } from '../../../domain/types/return-stage.types';
import {
  OPERATOR_LINE_INDEX_BASE,
  type CreateReturnLineInput,
  REFUND_ATTEMPTABLE_MONEY_STATES,
  isReturnItemCondition,
  isReturnSetAsideReason,
  type ReturnCustodyState,
  type ReturnDisposition,
  type ReturnMoneyState,
} from '../../../domain/types/return-line.types';
import type { ReturnCustodyOutcome } from '../../../domain/domain-services/return-custody-transitions.domain-service';
import {
  ReturnLineEventKindValues,
  type CreateReturnLineEventInput,
  type ReturnLineEventKind,
  type ReturnRestockBlockReason,
  type ReturnRestockState,
  type RestockedBy,
  type SettleReturnLineEventInput,
} from '../../../domain/types/return-line-event.types';
import { ReturnLineNotFoundError } from '../../../domain/exceptions/return-line-not-found.error';

/**
 * One joined row of the timeline read — a `returns` header repeated once per
 * act (or once with every `ev.*` null, for a return with no acts yet).
 */
interface ReturnTimelineRawRow {
  returnId: string;
  sourceConnectionId: string;
  externalReturnId: string | null;
  origin: string;
  openedAt: Date | null;
  authorizedAt: Date | null;
  declinedAt: Date | null;
  closedAt: Date | null;
  matchedAt: Date | null;
  matchedByUserId: string | null;
  eventId: string | null;
  kind: string | null;
  quantity: number | null;
  restockState: string | null;
  disposition: string | null;
  actorUserId: string | null;
  occurredAt: Date | null;
}

/**
 * What one aggregate row supplies for a list row (#2377 counters, #2381 flag).
 *
 * The flag is a SIBLING of the counters rather than a member, because the fetch
 * mechanism must not dictate the projection shape — see
 * `ReturnRecord.restockBlocked`.
 */
interface ReturnRowAggregate {
  counters: ReturnStageCounters;
  restockBlocked: boolean;
}
import {
  buildAuthorityAttentionPayload,
  buildAuthorityAttentionUpsertSql,
  readAuthorityAttentionEntries,
} from '@openlinker/core/fulfillment-authority';
import type {
  AuthorityAttentionOutcome,
  AuthorityAttentionProducer,
} from '@openlinker/core/fulfillment-authority';
import {
  readComplaintDecision,
  readComplaintDeadlineEffect,
  readComplaintItemReturn,
  readComplaintRemedy,
} from '../../../domain/types/return-complaint.types';
import type {
  RefundPaymentRetryClaim,
  ReturnRefundPaymentTrace,
} from '../../../domain/types/return-refund-payment.types';

@Injectable()
export class ReturnRepository implements ReturnRepositoryPort {
  /**
   * The counters a return with no lines carries on a read that DID load them.
   *
   * Distinct from `ReturnRecord.counters === null`, which means the read loaded
   * none at all. Zeroes here are a fact about the return; `null` is a fact about
   * the query.
   */
  private static readonly EMPTY_COUNTERS: ReturnStageCounters = {
    lineCount: 0,
    notReturnedLineCount: 0,
    quantityAdvised: 0,
    notReturnedQuantityAdvised: 0,
    quantityReceived: 0,
    quantityRestocked: 0,
    quantityScrapped: 0,
  };

  /**
   * The per-return counter rollup, as a joinable subquery (#2377).
   *
   * The same six numbers `aggregateCounters` reads for the page, expressed in
   * SQL so the stage filter and the stage counts can test them without loading
   * a single line row.
   */
  private static readonly COUNTERS_SUBQUERY = `(
    SELECT l."returnId" AS "returnId",
           COUNT(*) AS "lineCount",
           COUNT(*) FILTER (WHERE l."custodyState" = 'not_returned') AS "notReturnedLineCount",
           COALESCE(SUM(l."quantityAdvised"), 0) AS "quantityAdvised",
           COALESCE(SUM(l."quantityAdvised") FILTER (WHERE l."custodyState" = 'not_returned'), 0) AS "notReturnedQuantityAdvised",
           COALESCE(SUM(l."quantityReceived"), 0) AS "quantityReceived",
           COALESCE(SUM(l."quantityRestocked"), 0) AS "quantityRestocked",
           COALESCE(SUM(l."quantityScrapped"), 0) AS "quantityScrapped",
           -- #2378 segment inputs. Kept in the SAME subquery as the #2377
           -- counters so the strip, the filter and the stage all read one scan.
           COUNT(*) FILTER (WHERE l."custodyState" IN ('advised', 'in_transit')) AS "awaitingArrivalLineCount",
           COUNT(*) FILTER (WHERE l."moneyState" IN ('pending', 'in_doubt')) AS "moneyPendingLineCount"
      FROM return_lines l
     GROUP BY l."returnId"
  )`;

  /**
   * The orphan rule, in SQL, ONCE.
   *
   * `ReturnRecord.isOrphan()` is the single definition (#2332's docblock forbids
   * a second one — the bucket count, the trigger guard and the reconcile
   * candidate query all derive from it). SQL cannot call it, so this constant is
   * how the same rule reaches the bucket count, the bucket filter arm and the
   * `orphans` segment without three hand-written copies that happen to agree.
   */
  private static readonly ORPHAN_PREDICATE = `r."internalOrderId" IS NULL`;

  /**
   * Whether the return holds a restock the master refused and nobody attested.
   *
   * The predicate is `findOutstandingRestockEventsForReturn`'s, and that method
   * is the authority on what "outstanding" means — attestation does not stamp
   * the blocked act, it FLIPS its `restockState` to `handled_manually` (see
   * `ReturnCustodyService.markStockHandledManually`), so state membership is the
   * whole test. An `attestedByEventId IS NULL` clause would be backwards: it
   * would keep every settled block and drop the attestation.
   *
   * **A function of the correlating expression, not a constant (#2381)**, because
   * two callers need it in two scopes: the list query has `r.id`, while
   * `aggregateCounters` groups over `return_lines` and has only `l."returnId"`.
   * Copying the SQL for the second scope would be two rules that agree today —
   * which is what `orphans` cost a round in #2378 — so the badge and the
   * `restock_blocked` segment go through this one function instead and cannot
   * disagree about the same return.
   */
  private static restockBlockedExists(returnIdExpr: string): string {
    return `EXISTS (
    SELECT 1 FROM return_line_events ev
     WHERE ev."returnId" = ${returnIdExpr}
       AND ev."restockState" IN ('blocked', 'in_doubt')
  )`;
  }

  /** The segment/filter scope, correlated on the list query's own alias. */
  private static readonly RESTOCK_BLOCKED_EXISTS = ReturnRepository.restockBlockedExists('r.id');

  /** Units still expected — see `expectedQuantity`. LEFT JOIN, so COALESCE. */
  private static readonly SQL_EXPECTED = `(COALESCE(sc."quantityAdvised", 0) - COALESCE(sc."notReturnedQuantityAdvised", 0))`;

  private static readonly SQL_RECEIVED = `COALESCE(sc."quantityReceived", 0)`;

  private static readonly SQL_UNDISPOSED = `(COALESCE(sc."quantityReceived", 0) - (COALESCE(sc."quantityRestocked", 0) + COALESCE(sc."quantityScrapped", 0)))`;

  /**
   * The SQL twin of `deriveReturnStage` (#2377), arm for arm.
   *
   * Mirrors `LIFECYCLE_PHASE_PREDICATES` (#2311): a `Record` of fragments the
   * `CASE` is BUILT from by iterating the vocabulary, never a hand-written
   * ladder restating the precedence a second time.
   *
   * `scripts/check-return-stage-mirror.mjs` pins this STRUCTURALLY — same keys,
   * same order, still consumed by a `ReturnStageValues.map(`. It deliberately
   * does NOT claim each fragment is semantically its TS arm: the two are
   * different languages over different shapes, and a script asserting
   * equivalence would be claiming something it cannot check. The shared
   * `RETURN_STAGE_FIXTURES` table is what proves meaning.
   */
  private static readonly RETURN_STAGE_PREDICATES: Record<ReturnStage, string> = {
    // 1. The SOURCE said it refused the return; that outranks every custody fact.
    declined: `r."declinedAt" IS NOT NULL`,
    // 1b. The channel cancelled it and nothing arrived (#4624).
    cancelled: `r."sourceCancelledSeenAt" IS NOT NULL AND ${ReturnRepository.SQL_RECEIVED} = 0`,
    // 2. Every line written off as never arriving. Needs the line COUNTS — no
    //    combination of quantity sums can express "every line".
    not_returned: `COALESCE(sc."lineCount", 0) > 0 AND COALESCE(sc."notReturnedLineCount", 0) = COALESCE(sc."lineCount", 0)`,
    // 3. Outranks `disposed` deliberately: units may still turn up, so calling a
    //    partly-arrived return "Disposed" would say it is closed when it is not.
    partially_received: `${ReturnRepository.SQL_RECEIVED} > 0 AND ${ReturnRepository.SQL_RECEIVED} < ${ReturnRepository.SQL_EXPECTED}`,
    // 4. Everything expected arrived; some of it is still undisposed.
    received_awaiting_disposition: `${ReturnRepository.SQL_RECEIVED} >= ${ReturnRepository.SQL_EXPECTED} AND ${ReturnRepository.SQL_UNDISPOSED} > 0`,
    // 5. Everything expected arrived and all of it was disposed of.
    disposed: `${ReturnRepository.SQL_RECEIVED} > 0 AND ${ReturnRepository.SQL_RECEIVED} >= ${ReturnRepository.SQL_EXPECTED}`,
    // 6. The declared fallback arm, matching the TS function's final `return`.
    awaiting_parcel: 'TRUE',
  };

  /**
   * The six segment predicates (#2378, spec § 4.1).
   *
   * **Independent booleans, NOT a `CASE` ladder** — unlike `RETURN_STAGE_PREDICATES`,
   * which is a partition. Segments overlap: one return can satisfy several at
   * once, and `all_open` deliberately overlaps almost everything. There is
   * therefore no precedence here and no `ELSE` arm; each is counted on its own.
   */
  // A decline the source reported (`declinedAt`) or accepted without an instant
  // of its own (`declineAcceptedAt`, Shopify): either way no parcel is expected.
  // A return the channel cancelled is not expected to arrive either (#4624).
  private static readonly SQL_NOT_DECLINED = `(r."declinedAt" IS NULL AND r."declineAcceptedAt" IS NULL AND r."sourceCancelledSeenAt" IS NULL)`;

  private static readonly SEGMENT_PREDICATES: Record<ReturnSegment, string> = {
    // Custody has not finished arriving: nothing/partly here, or units still expected.
    // A return the source declined is not expected to arrive at all (#4624: both
    // Allegro and Shopify declines stayed in "to receive" for ever).
    needs_receiving: `(${ReturnRepository.SQL_NOT_DECLINED} AND (COALESCE(sc."awaitingArrivalLineCount", 0) > 0 OR ${ReturnRepository.SQL_RECEIVED} < ${ReturnRepository.SQL_EXPECTED}))`,
    // Received units neither restocked nor scrapped.
    needs_disposition: `${ReturnRepository.SQL_UNDISPOSED} > 0`,
    // A master write refused and nobody has attested.
    restock_blocked: ReturnRepository.RESTOCK_BLOCKED_EXISTS,
    // Money `pending` OR `in_doubt` on any line — two states, which is why this
    // is a segment and not a value of the single-valued `money` filter.
    money_pending: `COALESCE(sc."moneyPendingLineCount", 0) > 0`,
    // The SAME rule `ReturnRecord.isOrphan()` states, reached through one constant.
    orphans: ReturnRepository.ORPHAN_PREDICATE,
    // Still needing something on EITHER rail. The one segment whose predicate
    // spans both, which is why the money aggregate lives in the counters
    // subquery rather than in a join of its own.
    // The arrival arms drop for a declined return exactly as `needs_receiving`
    // does; units that DID arrive still need a disposition, so that arm stays.
    all_open: `((${ReturnRepository.SQL_NOT_DECLINED} AND (COALESCE(sc."awaitingArrivalLineCount", 0) > 0 OR ${ReturnRepository.SQL_RECEIVED} < ${ReturnRepository.SQL_EXPECTED})) OR ${ReturnRepository.SQL_UNDISPOSED} > 0 OR COALESCE(sc."moneyPendingLineCount", 0) > 0)`,
  };

  /** A dispute the channel reports, read from its own status word. */
  private static readonly SQL_IN_DISPUTE = `(COALESCE(r."rawStatus", '') ILIKE '%DISPUT%')`;

  /**
   * Open, nothing arrived yet, and nothing for the operator to do until it
   * does: a request still waiting for acceptance and an undecided complaint are
   * work, so they stay in `todo`.
   */
  private static readonly SQL_IN_TRANSIT = `(${ReturnRepository.SQL_RECEIVED} = 0
    AND COALESCE(sc."awaitingArrivalLineCount", 0) > 0
    AND ${ReturnRepository.SQL_NOT_DECLINED}
    AND NOT (r."authorizedAt" IS NULL AND COALESCE(r."rawStatus", '') = 'REQUESTED')
    AND NOT (r."kind" = 'complaint' AND r."complaintDecision" IS NULL))`;

  /** The list tabs (#4624 E7): a partition, so every arm excludes the ones above it. */
  private static readonly TAB_PREDICATES: Record<ReturnListTab, string> = {
    closed: `NOT ${ReturnRepository.SEGMENT_PREDICATES.all_open}`,
    dispute: `(${ReturnRepository.SEGMENT_PREDICATES.all_open} AND ${ReturnRepository.SQL_IN_DISPUTE})`,
    transit: `(${ReturnRepository.SEGMENT_PREDICATES.all_open} AND NOT ${ReturnRepository.SQL_IN_DISPUTE} AND ${ReturnRepository.SQL_IN_TRANSIT})`,
    todo: `(${ReturnRepository.SEGMENT_PREDICATES.all_open} AND NOT ${ReturnRepository.SQL_IN_DISPUTE} AND NOT ${ReturnRepository.SQL_IN_TRANSIT})`,
  };

  private static readonly RETURN_STAGE_EXPR = `CASE ${ReturnStageValues.map(
    (stage) => `WHEN ${ReturnRepository.RETURN_STAGE_PREDICATES[stage]} THEN '${stage}'`
  ).join(' ')} ELSE 'awaiting_parcel' END`;

  private readonly logger = new Logger(ReturnRepository.name);

  constructor(
    @InjectRepository(ReturnOrmEntity)
    private readonly returns: Repository<ReturnOrmEntity>,
    @InjectRepository(ReturnLineOrmEntity)
    private readonly lines: Repository<ReturnLineOrmEntity>,
    @InjectRepository(ReturnLineEventOrmEntity)
    private readonly lineEvents: Repository<ReturnLineEventOrmEntity>,
    private readonly dataSource: DataSource
  ) {}

  async create(input: CreateReturnRecordInput): Promise<ReturnRecord> {
    const header = new ReturnOrmEntity();
    header.id = formatInternalId('Return');
    header.sourceConnectionId = input.sourceConnectionId;
    header.externalReturnId = input.externalReturnId;
    header.internalOrderId = input.internalOrderId;
    header.externalOrderId = input.externalOrderId;
    header.origin = input.origin;
    header.rawStatus = input.rawStatus;
    header.rawPayload = input.rawPayload;
    header.openedAt = input.openedAt;
    header.authorizedAt = input.authorizedAt;
    header.declinedAt = input.declinedAt;
    header.closedAt = input.closedAt;
    if (input.complaint) {
      header.kind = 'complaint';
      header.deadlineAt = input.complaint.deadlineAt;
      header.deadlineEffect = input.complaint.deadlineEffect;
      header.customerWants = input.complaint.customerWants;
    }

    const lineEntities = input.lines.map((line) => {
      const entity = new ReturnLineOrmEntity();
      entity.returnId = header.id;
      entity.lineIndex = line.lineIndex;
      entity.externalLineId = line.externalLineId;
      entity.resolvedOrderLineId = line.resolvedOrderLineId;
      entity.offerId = line.offerId;
      entity.sku = line.sku;
      entity.name = line.name;
      entity.reason = line.reason;
      entity.quantityAdvised = line.quantityAdvised;
      entity.note = line.note;
      return entity;
    });

    // One transaction — see the class docblock.
    const { savedHeader, savedLines } = await this.dataSource.transaction(async (manager) => {
      const persistedHeader = await manager.save(ReturnOrmEntity, header);
      const persistedLines =
        lineEntities.length === 0 ? [] : await manager.save(ReturnLineOrmEntity, lineEntities);
      return { savedHeader: persistedHeader, savedLines: persistedLines };
    });

    return this.toDomain(savedHeader, savedLines);
  }

  /**
   * Idempotent update-or-create keyed `(sourceConnectionId, externalReturnId)`.
   *
   * Raw SQL rather than `save()`, for the reason `OrderRecordRepository.upsert`
   * is: the write set differs between the INSERT and the UPDATE halves, and a
   * full-object save cannot express that. A read-then-write cannot either —
   * two concurrent ingestions of the same return would both find nothing and
   * both insert.
   *
   * ## Columns absent from BOTH halves, and who owns them
   *
   * Every column not named in the statements below keeps its committed value on
   * conflict, or its DB default on insert. This is the raw-SQL form of the
   * `toOrm` exclusion the order path documents; the enumeration is the contract,
   * so do not add one of these to either half:
   *
   * - `authorizedAt` / `declinedAt` / `closedAt` (#2327, ADR-060) — OPERATOR
   *   decisions. No source reports them, so ingestion's value is always `null`,
   *   and writing that would silently un-authorize a return on every re-poll
   *   with no way for the operator to tell it from a colleague's deliberate
   *   reversal. `return.decline` (#2333) gets its own narrow writer.
   * - `quantityReceived` / `quantityRestocked` / `quantityScrapped`,
   *   `custodyState`, `moneyState`, `disposition`, `receivedAt`, `disposedAt`
   *   (Wave 2) — facts about the operator's own building. A marketplace cannot
   *   observe whether a parcel arrived; re-ingestion resetting a received line
   *   to `advised` would also violate `CHK_return_lines_quantity_ordering` in
   *   the cases where it did not silently lose custody state.
   * - `resolvedOrderLineId` / `resolvedProductId` / `resolvedVariantId` —
   *   core-resolved attribution, never adapter-supplied (the type carries no
   *   field for any of them); `claimOrderLineResolution` (#3450) is their one
   *   writer, always `null` on ingestion since `order_records` has no lines
   *   table to point at.
   * - `createdAt` on both tables, and the line's `id` — each records a first
   *   write. Churning a line id would re-key a parcel physically in transit.
   *
   * `sourceConnectionId`, `externalReturnId` and `origin` ARE assigned, but on
   * the INSERT half only: the first write establishes the return's origin, and
   * an `operator_authored` return must never be demoted to `source_ingested` by
   * a later feed.
   */
  async upsertFromSource(input: UpsertReturnRecordInput): Promise<UpsertReturnResult> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const header = await this.upsertHeader(manager, input);
        await this.upsertLines(manager, header.id, input);
        const lines = await manager.find(ReturnLineOrmEntity, {
          where: { returnId: header.id },
          order: { lineIndex: 'ASC' },
        });
        this.warnOnVanishedLines(header.id, input, lines);
        return { record: this.toDomain(header, lines) };
      });
    } catch (error) {
      if (error instanceof ReturnPersistenceError) {
        throw error;
      }
      throw new ReturnPersistenceError('upsertFromSource', error);
    }
  }

  private async upsertHeader(
    manager: EntityManager,
    input: UpsertReturnRecordInput
  ): Promise<ReturnOrmEntity> {
    const rows = (await manager.query(
      `INSERT INTO "returns" (
         "id", "sourceConnectionId", "externalReturnId", "internalOrderId",
         "externalOrderId", "origin", "rawStatus", "rawPayload", "openedAt",
         "sourceCancelledSeenAt", "kind", "deadlineAt", "deadlineEffect", "customerWants",
         "declineAcceptedAt"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, CASE WHEN $10::boolean THEN now() END,
         $11, $12, $13, $14, CASE WHEN $15::boolean THEN now() END)
       ON CONFLICT ("sourceConnectionId", "externalReturnId")
         WHERE "externalReturnId" IS NOT NULL
       DO UPDATE SET
         -- Attribution is MONOTONIC: a later write may name the order, a
         -- failed re-resolve must never re-orphan an attributed return.
         "internalOrderId" = COALESCE(EXCLUDED."internalOrderId", "returns"."internalOrderId"),
         -- The re-attribution key (#2332). COALESCE, not latest-wins: a source that
         -- stops naming the order has not made the return belong to a different one,
         -- and blanking it would destroy the only thing the reconcile can resolve from.
         "externalOrderId" = COALESCE(EXCLUDED."externalOrderId", "returns"."externalOrderId"),
         -- The source's own words, refreshed verbatim (latest-wins): a source
         -- that stops sending a status has genuinely stopped saying it.
         -- A read that reports no status never blanks a known one (#4624: an
         -- Allegro return read back with status null wiped FINISHED to '').
         "rawStatus" = COALESCE(NULLIF(EXCLUDED."rawStatus", ''), "returns"."rawStatus"),
         "rawPayload" = EXCLUDED."rawPayload",
         -- Opening happened once. A write that omits it must not erase it.
         "openedAt" = COALESCE(EXCLUDED."openedAt", "returns"."openedAt"),
         -- The first sighting of a cancellation sticks (#4624): a later read
         -- never moves it and never clears it.
         "sourceCancelledSeenAt" = COALESCE("returns"."sourceCancelledSeenAt", EXCLUDED."sourceCancelledSeenAt"),
         -- A decline made in the channel's own admin is the same fact as one sent
         -- from OpenLinker (#4624): first sighting sticks, never cleared.
         "declineAcceptedAt" = COALESCE("returns"."declineAcceptedAt", EXCLUDED."declineAcceptedAt"),
         -- A complaint's deadline and the buyer's ask are the source's words:
         -- refreshed, never blanked by a read that omits them (#4624 E4).
         "deadlineAt" = COALESCE(EXCLUDED."deadlineAt", "returns"."deadlineAt"),
         "deadlineEffect" = COALESCE(EXCLUDED."deadlineEffect", "returns"."deadlineEffect"),
         "customerWants" = COALESCE(EXCLUDED."customerWants", "returns"."customerWants"),
         -- "sourceConnectionId" / "externalReturnId" / "origin" / "createdAt"
         -- are deliberately absent: insert-only, see the method docblock.
         "updatedAt" = now()
       RETURNING *`,
      [
        formatInternalId('Return'),
        input.sourceConnectionId,
        input.externalReturnId,
        input.internalOrderId,
        input.externalOrderId,
        input.origin,
        input.rawStatus,
        input.rawPayload === null ? null : JSON.stringify(input.rawPayload),
        input.openedAt,
        input.cancelledAtSource === true,
        input.kind ?? 'return',
        input.deadlineAt ?? null,
        input.deadlineEffect ?? null,
        input.customerWants ?? null,
        input.declinedAtSource === true,
      ]
    )) as unknown;

    if (!Array.isArray(rows) || rows.length === 0) {
      // Unreachable: `ON CONFLICT ... DO UPDATE` always produces a row.
      throw new ReturnPersistenceError(
        'upsertFromSource',
        new Error(
          `Header upsert returned no row (sourceConnectionId=${input.sourceConnectionId}, externalReturnId=${input.externalReturnId})`
        )
      );
    }

    return this.fromRawRow(rows[0] as Record<string, unknown>);
  }

  /**
   * One multi-row `VALUES` statement keyed `(returnId, lineIndex)` — never a
   * delete-and-replace.
   *
   * Replace-all would destroy the Wave-2 custody and money state of a parcel
   * that is physically in the building, and would churn line ids on every
   * re-sync. The per-line upsert converges instead: a re-reported line is
   * refreshed in place, a newly-reported one is appended, and a line the source
   * has stopped reporting is left alone.
   */
  private async upsertLines(
    manager: EntityManager,
    returnId: string,
    input: UpsertReturnRecordInput
  ): Promise<void> {
    if (input.lines.length === 0) {
      // An empty VALUES list is a syntax error, and a source reporting no lines
      // is not an error — skip the statement entirely.
      return;
    }

    const columnsPerRow = 11;
    const values = input.lines
      .map(
        (_line, rowIndex) =>
          `(${Array.from(
            { length: columnsPerRow },
            (__, columnIndex) => `$${rowIndex * columnsPerRow + columnIndex + 1}`
          ).join(', ')})`
      )
      .join(', ');

    const params = input.lines.flatMap((line) => [
      returnId,
      line.lineIndex,
      line.externalLineId,
      line.offerId,
      line.sku,
      line.name,
      line.reason,
      line.quantityAdvised,
      line.note,
      line.sourceReasonCode,
      line.sourceReasonLabel,
    ]);

    await manager.query(
      `INSERT INTO "return_lines" (
         "returnId", "lineIndex", "externalLineId", "offerId", "sku", "name",
         "reason", "quantityAdvised", "note", "sourceReasonCode", "sourceReasonLabel"
       ) VALUES ${values}
       ON CONFLICT ("returnId", "lineIndex") DO UPDATE SET
         "externalLineId" = EXCLUDED."externalLineId",
         "offerId" = EXCLUDED."offerId",
         "sku" = EXCLUDED."sku",
         "name" = EXCLUDED."name",
         "reason" = EXCLUDED."reason",
         -- #4624 E3: the source's count plus the extra units the operator
         -- found in the parcel, and never below what was physically received -
         -- a re-sync that lowered it would break CHK_return_lines_quantity_ordering
         -- and stop this return syncing for good.
         "quantityAdvised" = GREATEST(
           EXCLUDED."quantityAdvised" + "return_lines"."quantityAdvisedExtra",
           "return_lines"."quantityReceived"
         ),
         "note" = EXCLUDED."note",
         "sourceReasonCode" = EXCLUDED."sourceReasonCode",
         "sourceReasonLabel" = EXCLUDED."sourceReasonLabel",
         -- Every Wave-2 column and the line's own id/createdAt are absent by
         -- design — see the enumeration in upsertFromSource's docblock.
         "updatedAt" = now()`,
      params
    );
  }

  /**
   * A line OL knows about that the source has stopped reporting is KEPT, and
   * only warned about.
   *
   * Deleting it would erase the record of a parcel that may already have
   * arrived — the source withdrawing a line says nothing about physical
   * custody. What SHOULD happen to such a line is a Wave-2 decision (it may
   * warrant a `not_returned` custody transition); until then the honest
   * behaviour is to keep the row and make the divergence visible.
   */
  private warnOnVanishedLines(
    returnId: string,
    input: UpsertReturnRecordInput,
    persisted: ReturnLineOrmEntity[]
  ): void {
    const reported = new Set(input.lines.map((line) => line.lineIndex));
    const vanished = persisted
      // An operator-added line (#4624 E3) was never the source's to report.
      .filter((line) => line.lineIndex < OPERATOR_LINE_INDEX_BASE && !reported.has(line.lineIndex))
      .map((line) => line.lineIndex);

    if (vanished.length > 0) {
      this.logger.warn(
        `Return ${returnId}: source no longer reports line index(es) ${vanished.join(', ')} — kept, not deleted (custody may already have changed)`
      );
    }
  }

  /**
   * Project a `RETURNING *` row onto a `ReturnOrmEntity`, resetting the three
   * OL-owned timestamps the upsert does not write.
   *
   * The reset is the point, not tidiness: `RETURNING *` carries the row's TRUE
   * `authorizedAt` / `declinedAt` / `closedAt`, but `upsertFromSource`'s
   * contract (repeated on the port) promises callers that those read empty and
   * must be re-read via `findById`. Passing the true values through would make
   * the return value inconsistent with the documented contract, and
   * inconsistently so — only on the conflict path, since a first insert has
   * nothing to carry.
   */
  private fromRawRow(row: Record<string, unknown>): ReturnOrmEntity {
    const entity = Object.assign(new ReturnOrmEntity(), row);
    entity.authorizedAt = null;
    entity.declinedAt = null;
    entity.closedAt = null;
    return entity;
  }

  async findById(id: string): Promise<ReturnRecord | null> {
    const header = await this.returns.findOne({ where: { id } });
    if (!header) {
      return null;
    }
    const lines = await this.lines.find({
      where: { returnId: id },
      order: { lineIndex: 'ASC' },
    });
    return this.toDomain(header, lines);
  }

  async findExternalReturnIds(ids: readonly string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const rows = await this.returns.find({
      where: { id: In([...ids]) },
      select: { id: true, externalReturnId: true },
    });
    return new Map(rows.map((row) => [row.id, row.externalReturnId]));
  }

  async findIdsByExternalReturnId(externalReturnId: string, limit: number): Promise<string[]> {
    if (externalReturnId.length === 0) return [];
    const rows = await this.returns.find({
      where: { externalReturnId },
      select: { id: true },
      take: limit,
    });
    return rows.map((row) => row.id);
  }

  async findIdsByScanCode(
    code: string,
    limit: number
  ): Promise<
    Array<{ returnId: string; matchedBy: 'id' | 'return-id' | 'reference' | 'waybill' | 'sku' }>
  > {
    const trimmed = code.trim();
    if (trimmed.length === 0) return [];
    // A waybill is matched as a whole JSON string value, never as a fragment,
    // and only when long enough not to hit every short number in a payload.
    const quoted = JSON.stringify(trimmed);
    const rows: Array<{ id: string; matchedBy: string }> = await this.dataSource.query(
      `SELECT r.id, CASE
          WHEN r.id = $1 THEN 'id'
          WHEN r."externalReturnId" = $1 THEN 'return-id'
          WHEN r."rawPayload"->>'referenceNumber' = $1 THEN 'reference'
          WHEN length($1) >= 6 AND strpos(r."rawPayload"::text, $2) > 0 THEN 'waybill'
          ELSE 'sku' END AS "matchedBy"
        FROM "returns" r
        WHERE r.id = $1
           OR r."externalReturnId" = $1
           OR r."rawPayload"->>'referenceNumber' = $1
           OR (length($1) >= 6 AND strpos(r."rawPayload"::text, $2) > 0)
           OR EXISTS (SELECT 1 FROM "return_lines" l WHERE l."returnId" = r.id AND l.sku = $1)
        ORDER BY r."createdAt" DESC
        LIMIT $3`,
      [trimmed, quoted, limit]
    );
    return rows.map((row) => ({
      returnId: row.id,
      matchedBy: row.matchedBy as 'id' | 'return-id' | 'reference' | 'waybill' | 'sku',
    }));
  }

  async appendOperatorLine(
    returnId: string,
    line: Omit<CreateReturnLineInput, 'lineIndex'>,
    actorUserId: string | null
  ): Promise<ReturnLine> {
    return this.dataSource.transaction(async (manager) => {
      // The header lock serialises appends, so two cannot take one index.
      await manager
        .getRepository(ReturnOrmEntity)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.id = :returnId', { returnId })
        .getOne();
      const top: { max: number | null } | undefined = await manager
        .getRepository(ReturnLineOrmEntity)
        .createQueryBuilder('l')
        .select('MAX(l."lineIndex")', 'max')
        .where('l."returnId" = :returnId', { returnId })
        .getRawOne();
      const lineIndex = Math.max(OPERATOR_LINE_INDEX_BASE, Number(top?.max ?? -1) + 1);
      const entity = new ReturnLineOrmEntity();
      entity.returnId = returnId;
      entity.lineIndex = lineIndex;
      entity.externalLineId = line.externalLineId;
      entity.resolvedOrderLineId = line.resolvedOrderLineId;
      entity.offerId = line.offerId;
      entity.sku = line.sku;
      entity.name = line.name;
      entity.reason = line.reason;
      entity.quantityAdvised = line.quantityAdvised;
      entity.note = line.note;
      const saved = await manager.save(ReturnLineOrmEntity, entity);
      await this.appendEvent(manager, {
        returnId,
        returnLineId: saved.id,
        kind: 'line_added',
        quantity: line.quantityAdvised,
        disposition: null,
        restockState: 'not_applicable',
        restockBlockedReason: null,
        restockBlockedDetail: null,
        restockedBy: null,
        masterConnectionId: null,
        note: line.note,
        actorUserId,
        occurredAt: new Date(),
        attestedByEventId: null,
      });
      return this.toLineDomain(saved);
    });
  }

  async findIdsAwaitingVariants(variantIds: readonly string[], limit: number): Promise<string[]> {
    if (variantIds.length === 0) return [];
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT r.id FROM "returns" r
        WHERE EXISTS (
          SELECT 1 FROM "return_lines" l
           WHERE l."returnId" = r.id
             AND l."resolvedVariantId" = ANY($1)
             AND l."quantityReceived" < l."quantityAdvised"
             AND l."custodyState" <> 'not_returned')
        ORDER BY r."createdAt" DESC
        LIMIT $2`,
      [[...variantIds], limit]
    );
    return rows.map((row) => row.id);
  }

  async findByExternalId(
    sourceConnectionId: string,
    externalReturnId: string
  ): Promise<ReturnRecord | null> {
    const header = await this.returns.findOne({
      where: { sourceConnectionId, externalReturnId },
    });
    if (!header) {
      return null;
    }
    const lines = await this.lines.find({
      where: { returnId: header.id },
      order: { lineIndex: 'ASC' },
    });
    return this.toDomain(header, lines);
  }

  /**
   * Headers only, by design — the orphan bucket is a triage list, and hydrating
   * every line for every row would be an N+1 for data the list does not render.
   * A caller that needs the lines has the id and can call `findById`.
   */
  async listOrphans(limit: number, offset: number): Promise<ReturnRecord[]> {
    const headers = await this.returns.find({
      where: { internalOrderId: IsNull() },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
    return headers.map((header) => this.toDomain(header, []));
  }

  /**
   * The orphan attention number (#2332) — same predicate and same partial index as
   * `listOrphans`, asked as a count.
   */
  async countOrphans(): Promise<number> {
    return this.returns.count({ where: { internalOrderId: IsNull() } });
  }

  /**
   * One page of the general returns list (#2334).
   *
   * Headers only; `toDomain(header, [])` for the reason `listOrphans` gives.
   */
  async listReturns(
    filter: ReturnListFilter,
    limit: number,
    offset: number
  ): Promise<ReturnRecord[]> {
    const headers = await this.buildListQuery(filter)
      // PROPERTY paths, not raw quoted SQL. `take`/`skip` plus ANY join sends
      // TypeORM down its distinct-pagination path, which resolves each ORDER BY
      // term back to column metadata — a raw `r."createdAt"` string has none, and
      // the read throws `Cannot read properties of undefined (reading
      // 'databaseName')`. Unjoined this never fired, so the #2377 stage filter is
      // what made the ordering style load-bearing.
      .orderBy('r.createdAt', 'DESC')
      .addOrderBy('r.id', 'ASC')
      .take(limit)
      .skip(offset)
      .getMany();

    // #2377: the derived stage needs a per-return counter rollup, and the header
    // read deliberately loads no lines. One aggregate query over the page's ids
    // rather than a per-row lookup — and rather than hydrating every line of
    // every row to compute six integers.
    const aggregates = await this.aggregateCounters(headers.map((header) => header.id));

    return headers.map((header) =>
      this.toDomain(
        header,
        [],
        aggregates.get(header.id)?.counters ?? ReturnRepository.EMPTY_COUNTERS,
        // `false`, not `null`, when the row simply has no lines: the aggregate
        // genuinely reports "nothing is blocked here". `null` is reserved for a
        // read that did not ASK — see `ReturnRecord.restockBlocked`.
        aggregates.get(header.id)?.restockBlocked ?? false
      )
    );
  }

  /**
   * The six numbers the derived stage reads, per return (#2377).
   *
   * ONE aggregate query over the whole page's ids — not a per-row lookup, and
   * not an N+1. Said plainly because a query inside a list read is exactly what
   * a reader scanning for N+1s stops on.
   *
   * `notReturnedQuantityAdvised` is the one that is easy to leave out and the one
   * the stage cannot be correct without: `advised` in the stage arms means STILL
   * EXPECTED, not originally announced — see `expectedQuantity`.
   *
   * A return whose lines all vanished still gets a row from the caller's
   * `EMPTY_COUNTERS` fallback rather than `null`: on THIS read the counters were
   * loaded, and the honest answer for a return with no lines is zeroes.
   */
  private async aggregateCounters(returnIds: string[]): Promise<Map<string, ReturnRowAggregate>> {
    if (returnIds.length === 0) {
      return new Map();
    }

    const rows = await this.lines
      .createQueryBuilder('l')
      .select('l."returnId"', 'returnId')
      .addSelect('COUNT(*)', 'lineCount')
      .addSelect(
        `COUNT(*) FILTER (WHERE l."custodyState" = 'not_returned')`,
        'notReturnedLineCount'
      )
      .addSelect('COALESCE(SUM(l."quantityAdvised"), 0)', 'quantityAdvised')
      .addSelect(
        `COALESCE(SUM(l."quantityAdvised") FILTER (WHERE l."custodyState" = 'not_returned'), 0)`,
        'notReturnedQuantityAdvised'
      )
      .addSelect('COALESCE(SUM(l."quantityReceived"), 0)', 'quantityReceived')
      .addSelect('COALESCE(SUM(l."quantityRestocked"), 0)', 'quantityRestocked')
      .addSelect('COALESCE(SUM(l."quantityScrapped"), 0)', 'quantityScrapped')
      // #2381 — the row's blocked flag. It rides THIS query, not the paged one:
      // `listReturns` ends in `getMany()`, which hydrates entities and silently
      // discards a raw `addSelect`, so the column would be `undefined` forever
      // with no error anywhere. Correlated on the GROUP BY key, so it neither
      // fans out the COUNT(*)s (a LEFT JOIN to events would) nor adds a join to
      // the paged read — which also keeps that read clear of TypeORM's
      // distinct-pagination path. See docs/lessons.md.
      .addSelect(ReturnRepository.restockBlockedExists('l."returnId"'), 'restockBlocked')
      .where('l."returnId" IN (:...returnIds)', { returnIds })
      .groupBy('l."returnId"')
      // `string | boolean`: COUNT/SUM come back as strings, but the pg driver
      // hands a real `boolean` back for an EXISTS. Typing it `string` alone made
      // the honest comparison below a compile error and would have pushed it
      // towards `Boolean(row.x)`, which is `true` for the string 'false'.
      .getRawMany<Record<string, string | boolean>>();

    // pg returns COUNT/SUM as STRINGS; leaving them stringly-typed would make
    // every comparison in `deriveReturnStage` a lexicographic one — '10' < '9'
    // — which throws nothing and puts a plausible, wrong stage on the screen.
    return new Map(
      rows.map((row) => [
        row.returnId as string,
        {
          // A SIBLING of the counters, never a member: see
          // `ReturnRecord.restockBlocked`. pg renders booleans as 'true'/'false'
          // through the raw path, so this is a string comparison, not `Boolean(row.x)`
          // — `Boolean('false')` is `true`, which would mark every row blocked.
          restockBlocked: row.restockBlocked === true || row.restockBlocked === 'true',
          counters: {
            lineCount: Number(row.lineCount as string),
            notReturnedLineCount: Number(row.notReturnedLineCount as string),
            quantityAdvised: Number(row.quantityAdvised as string),
            notReturnedQuantityAdvised: Number(row.notReturnedQuantityAdvised as string),
            quantityReceived: Number(row.quantityReceived as string),
            quantityRestocked: Number(row.quantityRestocked as string),
            quantityScrapped: Number(row.quantityScrapped as string),
          },
        },
      ])
    );
  }

  /**
   * The attribution partition over one filter scope (#2334).
   *
   * `COUNT(*)` and a `FILTER (WHERE ...)` aggregate in ONE statement — the two
   * numbers come from the same scan, so no concurrent write can leave the chip
   * row failing to add up. `attributed` is subtracted, never counted (see
   * `ReturnBucketCounts`).
   *
   * `getRawOne` returns pg `bigint`s as STRINGS, so both are `Number()`-ed once
   * here; leaving them stringly-typed would make `total - orphan` a string
   * concatenation and put a plausible, badly wrong number on the operator's
   * screen rather than throwing.
   */
  async countReturnsByBucket(filter: ReturnListFilter): Promise<ReturnBucketCounts> {
    const row = await this.buildListQuery(filter)
      .select('COUNT(*)', 'total')
      .addSelect(`COUNT(*) FILTER (WHERE ${ReturnRepository.ORPHAN_PREDICATE})`, 'orphan')
      .getRawOne<{ total: string; orphan: string }>();

    const total = Number(row?.total ?? 0);
    const orphan = Number(row?.orphan ?? 0);

    return { total, orphan, attributed: total - orphan };
  }

  /**
   * How many returns sit in each derived stage, over one filter scope (#2377).
   *
   * Every bucket tests the SAME `RETURN_STAGE_EXPR` the filter arm tests, so no
   * per-stage count can drift from the rows the filter would return — the
   * property `countByLifecyclePhase` has for the same reason.
   *
   * **The caller strips `stage` from the filter before calling this.** See
   * `ReturnStageCounts`: the count for the dimension you are not looking at must
   * stay truthful, or every chip shows the count of the stage already selected.
   */
  async countReturnsByStage(filter: ReturnListFilter): Promise<ReturnStageCounts> {
    // The scoping rule, enforced HERE rather than trusted to every caller: a
    // count computed with `stage` still applied makes every chip report the
    // count of the stage already selected. Stripping it here also guarantees
    // `buildListQuery` adds no second join under the same alias.
    const scoped: ReturnListFilter = { ...filter };
    delete scoped.stage;
    const query = ReturnRepository.joinCountersOnce(this.buildListQuery(scoped)).select(
      'COUNT(*)',
      'total'
    );

    for (const stage of ReturnStageValues) {
      query.addSelect(
        `COUNT(*) FILTER (WHERE ${ReturnRepository.RETURN_STAGE_EXPR} = '${stage}')`,
        stage
      );
    }

    const row = await query.getRawOne<Record<string, string>>();

    // Same `Number()` discipline `countReturnsByBucket` documents: pg reports
    // these as strings, and a stringly-typed count silently concatenates.
    const byStage = Object.fromEntries(
      ReturnStageValues.map((stage) => [stage, Number(row?.[stage] ?? 0)])
    ) as Record<ReturnStage, number>;

    return { total: Number(row?.total ?? 0), byStage };
  }

  /**
   * How many returns sit in each operator-facing segment (#2378, spec § 4.1).
   *
   * **`total` is NOT the sum of `bySegment`** — segments overlap by design (see
   * `ReturnSegmentValues`). It is the row count of the segment-less scope, which
   * is what the strip's `All returns` card renders. No sum assertion exists here
   * or anywhere else, deliberately.
   *
   * **Strips `segment` from the filter itself**, exactly as `countReturnsByStage`
   * strips `stage`: the count for the dimension you are NOT looking at must stay
   * truthful, or every card reports the count of the segment already selected.
   * That defence already survived a caller forgetting it once.
   */
  async countReturnsByTab(filter: ReturnListFilter): Promise<ReturnTabCounts> {
    const scoped: ReturnListFilter = { ...filter };
    delete scoped.tab;
    const query = ReturnRepository.joinCountersOnce(this.buildListQuery(scoped)).select(
      'COUNT(*)',
      'total'
    );
    for (const tab of ReturnListTabValues) {
      query.addSelect(`COUNT(*) FILTER (WHERE ${ReturnRepository.TAB_PREDICATES[tab]})`, tab);
    }
    const row = await query.getRawOne<Record<string, string>>();
    // pg reports COUNT as a STRING; a stringly-typed count silently concatenates.
    return Object.fromEntries(
      ReturnListTabValues.map((tab) => [tab, Number(row?.[tab] ?? 0)])
    ) as ReturnTabCounts;
  }

  async reasonsReport(since: Date, topLimit: number): Promise<ReturnReasonsReport> {
    const window = `COALESCE(r."openedAt", r."createdAt") >= $1`;
    const [totals, reasons, products, times] = await Promise.all([
      this.dataSource.query<Array<{ returns: string; units: string }>>(
        `SELECT COUNT(DISTINCT r.id) AS "returns", COALESCE(SUM(l."quantityAdvised"), 0) AS "units"
           FROM returns r LEFT JOIN return_lines l ON l."returnId" = r.id WHERE ${window}`,
        [since]
      ),
      this.dataSource.query<Array<{ reason: string; units: string }>>(
        `SELECT COALESCE(l."reason", 'other') AS "reason", SUM(l."quantityAdvised") AS "units"
           FROM return_lines l JOIN returns r ON r.id = l."returnId" WHERE ${window}
          GROUP BY 1 ORDER BY 2 DESC`,
        [since]
      ),
      this.dataSource.query<
        Array<{ productId: string; name: string | null; units: string; reason: string | null }>
      >(
        `SELECT l."resolvedProductId" AS "productId", MAX(COALESCE(l."name", l."sku")) AS "name",
                SUM(l."quantityAdvised") AS "units", mode() WITHIN GROUP (ORDER BY l."reason") AS "reason"
           FROM return_lines l JOIN returns r ON r.id = l."returnId"
          WHERE ${window} AND l."resolvedProductId" IS NOT NULL
          GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT $2`,
        [since, topLimit]
      ),
      // refund_records.returnId is the returns context's own link (#2327).
      this.dataSource.query<
        Array<{ openToReceive: string | null; receiveToRefund: string | null }>
      >(
        `WITH arrived AS (
           SELECT r.id, COALESCE(r."openedAt", r."createdAt") AS opened, MIN(l."receivedAt") AS received
             FROM returns r JOIN return_lines l ON l."returnId" = r.id
            WHERE ${window} AND l."receivedAt" IS NOT NULL GROUP BY r.id
         ), refunded AS (
           SELECT a.id, a.received, MIN(rr."recordedAt") AS refunded
             FROM arrived a JOIN refund_records rr ON rr."returnId" = a.id GROUP BY a.id, a.received
         )
         -- A return recorded after its parcel arrived (a parcel on no list) has no
         -- waiting time to count.
         SELECT (SELECT AVG(EXTRACT(EPOCH FROM (received - opened))) / 3600 FROM arrived WHERE received >= opened) AS "openToReceive",
                (SELECT AVG(EXTRACT(EPOCH FROM (refunded - received))) / 3600 FROM refunded WHERE refunded >= received) AS "receiveToRefund"`,
        [since]
      ),
    ]);
    const hours = (v: string | null | undefined): number | null =>
      v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10;
    return {
      returnCount: Number(totals[0]?.returns ?? 0),
      units: Number(totals[0]?.units ?? 0),
      byReason: reasons.map((r) => ({ reason: r.reason, units: Number(r.units) })),
      topProducts: products.map((p) => ({
        productId: p.productId,
        name: p.name,
        units: Number(p.units),
        reason: p.reason,
      })),
      openToReceiveHours: hours(times[0]?.openToReceive),
      receiveToRefundHours: hours(times[0]?.receiveToRefund),
    };
  }

  async findLinesForReturns(returnIds: readonly string[]): Promise<Map<string, ReturnLine[]>> {
    const byReturn = new Map<string, ReturnLine[]>();
    if (returnIds.length === 0) return byReturn;
    const rows = await this.lines.find({
      where: { returnId: In([...returnIds]) },
      order: { returnId: 'ASC', lineIndex: 'ASC' },
    });
    for (const row of rows) {
      const list = byReturn.get(row.returnId) ?? [];
      list.push(this.toLineDomain(row));
      byReturn.set(row.returnId, list);
    }
    return byReturn;
  }

  async countReturnsBySegment(filter: ReturnListFilter): Promise<ReturnSegmentCounts> {
    const scoped: ReturnListFilter = { ...filter };
    delete scoped.segment;

    const query = ReturnRepository.joinCountersOnce(this.buildListQuery(scoped)).select(
      'COUNT(*)',
      'total'
    );

    for (const segment of ReturnSegmentValues) {
      query.addSelect(
        `COUNT(*) FILTER (WHERE ${ReturnRepository.SEGMENT_PREDICATES[segment]})`,
        segment
      );
    }

    const row = await query.getRawOne<Record<string, string>>();

    // pg reports COUNT as a STRING; a stringly-typed count silently concatenates.
    const bySegment = Object.fromEntries(
      ReturnSegmentValues.map((segment) => [segment, Number(row?.[segment] ?? 0)])
    ) as Record<ReturnSegment, number>;

    return { total: Number(row?.total ?? 0), bySegment };
  }

  /**
   * All internal order ids currently carrying an `all_open` return (#2998).
   *
   * The SAME `SEGMENT_PREDICATES.all_open` fragment `countReturnsBySegment`
   * counts on — reused rather than redefined, per `OpenReturnOrderSummary`'s
   * own docblock. `internalOrderId IS NOT NULL` is part of the query rather
   * than a caller filter, so an orphan return can never contribute an order id
   * nobody asked about.
   */
  async findOpenReturnOrderIds(): Promise<string[]> {
    const query = ReturnRepository.joinCountersOnce(this.returns.createQueryBuilder('r'))
      .select('DISTINCT r."internalOrderId"', 'internalOrderId')
      .where('r."internalOrderId" IS NOT NULL')
      .andWhere(ReturnRepository.SEGMENT_PREDICATES.all_open);

    const rows = await query.getRawMany<{ internalOrderId: string }>();
    return rows.map((row) => row.internalOrderId);
  }

  /**
   * Per-order open-return summary for a page of order ids (#2998) — the
   * `/orders` badge. ONE query for the whole page, never a per-row lookup
   * (the `getLatestInvoicesForOrders` / #2350 shortfall precedent).
   *
   * `openCount` and `latestStage` are both derived in application code from
   * one ordered result set (`internalOrderId ASC, createdAt DESC`) rather than
   * with a SQL window function — the query stays a plain `SELECT`, and the
   * grouping is a handful of rows per order at most.
   */
  async findOpenReturnSummariesForOrders(
    internalOrderIds: readonly string[]
  ): Promise<Map<string, OpenReturnOrderSummary>> {
    if (internalOrderIds.length === 0) {
      return new Map();
    }

    const query = ReturnRepository.joinCountersOnce(this.returns.createQueryBuilder('r'))
      .select('r."internalOrderId"', 'internalOrderId')
      .addSelect(ReturnRepository.RETURN_STAGE_EXPR, 'stage')
      .where('r."internalOrderId" IN (:...internalOrderIds)', {
        internalOrderIds: [...internalOrderIds],
      })
      .andWhere(ReturnRepository.SEGMENT_PREDICATES.all_open)
      .orderBy('r."internalOrderId"', 'ASC')
      .addOrderBy('r."createdAt"', 'DESC');

    const rows = await query.getRawMany<{ internalOrderId: string; stage: string }>();

    const summaries = new Map<string, OpenReturnOrderSummary>();
    for (const row of rows) {
      const existing = summaries.get(row.internalOrderId);
      if (existing) {
        summaries.set(row.internalOrderId, {
          openCount: existing.openCount + 1,
          // Rows are ordered `createdAt DESC` within each order id, so the
          // FIRST row seen for an id already carries its most-recently-opened
          // stage — never overwrite it with a later (older) row's stage.
          latestStage: existing.latestStage,
        });
      } else {
        summaries.set(row.internalOrderId, {
          openCount: 1,
          latestStage: row.stage as ReturnStage,
        });
      }
    }
    return summaries;
  }

  /**
   * The one predicate builder both #2334 reads share.
   *
   * Shared for the reason `buildReattributionQuery` and `buildSweepQuery` are:
   * a page and its total that build their own `where` clauses are one edit away
   * from filtering differently, and the symptom would be a count that does not
   * match the rows underneath it — which reads as a data bug rather than a
   * query bug.
   *
   * An absent filter field adds NO arm (`ReturnListFilter` rule 1).
   */
  private buildListQuery(filter: ReturnListFilter): SelectQueryBuilder<ReturnOrmEntity> {
    const query = this.returns.createQueryBuilder('r');

    if (filter.sourceConnectionId !== undefined) {
      query.andWhere('r."sourceConnectionId" = :sourceConnectionId', {
        sourceConnectionId: filter.sourceConnectionId,
      });
    }

    if (filter.salesSpaceId !== undefined) {
      query.andWhere(
        'r."sourceConnectionId" IN (SELECT c."id" FROM "connections" c WHERE c."salesSpaceId" = :salesSpaceId)',
        { salesSpaceId: filter.salesSpaceId }
      );
    }

    if (filter.bucket === 'orphan') {
      query.andWhere(ReturnRepository.ORPHAN_PREDICATE);
    } else if (filter.bucket === 'attributed') {
      query.andWhere(`NOT (${ReturnRepository.ORPHAN_PREDICATE})`);
    }

    // #2640 — the order-detail returns panel. An ORDINARY arm, deliberately not
    // a translation of `bucket: 'attributed'`: it necessarily selects attributed
    // returns, but conflating the two dimensions is the #2378 `orphans` mistake,
    // and `bucket` must stay independently usable beside it.
    if (filter.internalOrderId !== undefined) {
      query.andWhere('r."internalOrderId" = :internalOrderId', {
        internalOrderId: filter.internalOrderId,
      });
    }

    if (filter.createdFrom !== undefined) {
      query.andWhere('r."createdAt" >= :createdFrom', { createdFrom: filter.createdFrom });
    }

    if (filter.createdTo !== undefined) {
      query.andWhere('r."createdAt" <= :createdTo', { createdTo: filter.createdTo });
    }

    // `money` and `reason` read `return_lines` DIRECTLY rather than the counters
    // subquery, unlike every other arm added in #2378: neither is expressible as
    // an aggregate ("ANY line has this state" is existence, not a sum), and
    // EXISTS short-circuits on the first matching line.
    if (filter.money !== undefined) {
      query.andWhere(
        `EXISTS (SELECT 1 FROM return_lines ml WHERE ml."returnId" = r.id AND ml."moneyState" = :money)`,
        { money: filter.money }
      );
    }

    if (filter.reason !== undefined) {
      query.andWhere(
        `EXISTS (SELECT 1 FROM return_lines rl WHERE rl."returnId" = r.id AND rl."reason" = :reason)`,
        { reason: filter.reason }
      );
    }

    // `openedAt`, NOT `createdAt`. The source's own instant, never OL's ingestion
    // clock — see `ReturnListFilter.openedFrom`.
    if (filter.openedFrom !== undefined) {
      query.andWhere('r."openedAt" >= :openedFrom', { openedFrom: filter.openedFrom });
    }

    if (filter.openedTo !== undefined) {
      query.andWhere('r."openedAt" <= :openedTo', { openedTo: filter.openedTo });
    }

    // `segment` and `stage` both read the counters subquery, and so do both count
    // readers — which call `buildListQuery` FIRST and then need `sc` themselves.
    // Every one of those paths goes through `joinCountersOnce`, because a second
    // `sc` alias is a TypeORM duplicate-alias error on ordinary requests: clicking
    // a card and then narrowing by stage, or counting segments while a stage
    // filter is active. Joined only when something needs it, so the plain list
    // read pays nothing.
    if (filter.search !== undefined && filter.search.trim() !== '') {
      // LIKE wildcards in what the operator typed are matched literally.
      const needle = `%${filter.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      query.andWhere(
        `(r.id ILIKE :search OR r."externalReturnId" ILIKE :search OR r."externalOrderId" ILIKE :search
          OR r."rawPayload"->>'referenceNumber' ILIKE :search
          OR EXISTS (SELECT 1 FROM return_lines sl WHERE sl."returnId" = r.id
                       AND (sl."sku" ILIKE :search OR sl."name" ILIKE :search))
          ${filter.searchOrderIds && filter.searchOrderIds.length > 0 ? 'OR r."internalOrderId" IN (:...searchOrderIds)' : ''})`,
        { search: needle, searchOrderIds: filter.searchOrderIds ?? [] }
      );
    }

    if (filter.segment !== undefined || filter.stage !== undefined || filter.tab !== undefined) {
      ReturnRepository.joinCountersOnce(query);
    }

    if (filter.tab !== undefined) {
      query.andWhere(ReturnRepository.TAB_PREDICATES[filter.tab]);
    }

    if (filter.segment !== undefined) {
      // The SAME predicate `countReturnsBySegment` counts on, so a filtered page
      // can never disagree with its own card.
      query.andWhere(ReturnRepository.SEGMENT_PREDICATES[filter.segment]);
    }

    if (filter.stage !== undefined) {
      // The SAME expression `countReturnsByStage` buckets on — one expression,
      // never per-arm predicates that can drift from their own counts.
      query.andWhere(`${ReturnRepository.RETURN_STAGE_EXPR} = :stage`, { stage: filter.stage });
    }

    return query;
  }

  /**
   * Join the counters subquery, at most once per query builder.
   *
   * Idempotent by inspection rather than by convention: four independent paths
   * can each need `sc` on the same builder (the `segment` arm, the `stage` arm,
   * `countReturnsByStage`, `countReturnsBySegment`), and TypeORM throws on a
   * duplicate alias. Making the join self-checking means no caller has to know
   * what the others did.
   */
  private static joinCountersOnce(
    query: SelectQueryBuilder<ReturnOrmEntity>
  ): SelectQueryBuilder<ReturnOrmEntity> {
    const alreadyJoined = query.expressionMap.joinAttributes.some(
      (join) => join.alias.name === 'sc'
    );
    if (alreadyJoined) {
      return query;
    }
    return query.leftJoin(ReturnRepository.COUNTERS_SUBQUERY, 'sc', 'sc."returnId" = r.id');
  }

  /**
   * One page of re-attribution candidates (#2332).
   *
   * `createdAt DESC` — the opposite direction to `findForSourceSweep`, deliberately; see
   * the port docblock for why "whose order most likely just arrived" is a
   * newest-first question while "who has waited longest for a re-read" is not.
   */
  async findOrphansForReattribution(
    sourceConnectionId: string,
    limit: number,
    offset: number
  ): Promise<ReturnReattributionCandidate[]> {
    const rows = await this.buildReattributionQuery(sourceConnectionId)
      .select(['r.id', 'r.externalOrderId'])
      .orderBy('r."createdAt"', 'DESC')
      .addOrderBy('r.id', 'ASC')
      // `limit`/`offset` rather than `take`/`skip` for the same reason
      // `findForSourceSweep` uses them: this is a raw projection with no joins, so the
      // direct SQL clauses are what it means.
      .limit(limit)
      .offset(offset)
      .getRawMany<{ r_id: string; r_externalOrderId: string }>();

    return rows.map((row) => ({ id: row.r_id, externalOrderId: row.r_externalOrderId }));
  }

  async countOrphansForReattribution(sourceConnectionId: string): Promise<number> {
    return this.buildReattributionQuery(sourceConnectionId).getCount();
  }

  /**
   * The single WHERE the candidate page and its count share — one builder, two callers,
   * so a filter can never be applied to the page but not the total (which would make the
   * scan offset wrap against a set it is not paging through).
   */
  private buildReattributionQuery(sourceConnectionId: string): SelectQueryBuilder<ReturnOrmEntity> {
    return this.returns
      .createQueryBuilder('r')
      .where('r."sourceConnectionId" = :connectionId', { connectionId: sourceConnectionId })
      .andWhere('r."internalOrderId" IS NULL')
      .andWhere('r."externalOrderId" IS NOT NULL');
  }

  /**
   * Fill in an orphan's attribution, if and only if it is still an orphan (#2332).
   *
   * Conditional UPDATE, `affected > 0` as the answer — see the port docblock for why the
   * `IS NULL` arm is both the concurrency seam and the monotonicity guarantee.
   * `updatedAt` is set explicitly because `@UpdateDateColumn` is TypeORM-managed and a
   * query-builder update bypasses it.
   */
  async claimAttribution(
    id: string,
    internalOrderId: string,
    match?: ReturnAttributionMatch
  ): Promise<boolean> {
    try {
      // With `match` absent the statement is byte-identical to its pre-#2372 form —
      // same predicate, same SET list — which is what keeps the #2332 reconcile's
      // two-argument call an untouched path rather than a re-tested one.
      const result = await this.returns
        .createQueryBuilder()
        .update(ReturnOrmEntity)
        .set(
          match === undefined
            ? { internalOrderId, updatedAt: () => 'now()' }
            : {
                internalOrderId,
                matchedAt: match.at,
                matchedByUserId: match.actorUserId,
                updatedAt: () => 'now()',
              }
        )
        .where('"id" = :id', { id })
        .andWhere('"internalOrderId" IS NULL')
        .execute();

      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new ReturnPersistenceError('claimAttribution', error);
    }
  }

  /**
   * See the port. Same shape as `claimAttribution` above: the `IS NULL`
   * conjunct is the whole guarantee, so two concurrent resolves cannot both
   * win and a re-ingestion can never move an answer that already stands.
   */
  async claimOrderLineResolution(
    returnLineId: string,
    orderLineId: string,
    catalogIdentity?: { productId?: string; variantId?: string }
  ): Promise<boolean> {
    try {
      const result = await this.lines
        .createQueryBuilder()
        .update(ReturnLineOrmEntity)
        .set({
          resolvedOrderLineId: orderLineId,
          resolvedProductId: catalogIdentity?.productId ?? null,
          resolvedVariantId: catalogIdentity?.variantId ?? null,
          updatedAt: () => 'now()',
        })
        .where('"id" = :id', { id: returnLineId })
        .andWhere('"resolvedOrderLineId" IS NULL')
        .execute();

      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new ReturnPersistenceError('claimOrderLineResolution', error);
    }
  }

  /**
   * See the port. A NARROWER guard than `claimOrderLineResolution`'s —
   * `resolvedOrderLineId IS NOT NULL AND resolvedProductId IS NULL` — because
   * this claims the catalogue-identity columns alone, on a row whose order
   * line was already resolved before those columns existed.
   */
  async backfillResolvedCatalogIdentity(
    returnLineId: string,
    catalogIdentity: { productId?: string; variantId?: string }
  ): Promise<boolean> {
    try {
      const result = await this.lines
        .createQueryBuilder()
        .update(ReturnLineOrmEntity)
        .set({
          resolvedProductId: catalogIdentity.productId ?? null,
          resolvedVariantId: catalogIdentity.variantId ?? null,
          updatedAt: () => 'now()',
        })
        .where('"id" = :id', { id: returnLineId })
        .andWhere('"resolvedOrderLineId" IS NOT NULL')
        .andWhere('"resolvedProductId" IS NULL')
        .execute();

      return (result.affected ?? 0) > 0;
    } catch (error) {
      throw new ReturnPersistenceError('backfillResolvedCatalogIdentity', error);
    }
  }

  async claimAuthorizedAt(id: string, at: Date): Promise<boolean> {
    // The `claimDeclinedAt` shape, and the same reasoning: `IsNull()` in the WHERE
    // is the at-most-once guarantee, not the ADR-044 proposal slot and not a lock.
    // Claim-only, no release — an authorization does not become untrue.
    const result = await this.returns.update({ id, authorizedAt: IsNull() }, { authorizedAt: at });
    return (result.affected ?? 0) > 0;
  }

  /**
   * Set — or clear — ONE producer's OMS inert state on this return (#2352).
   *
   * The same statement `OrderRecordRepository.updateOmsAttention` runs, from the
   * one shared builder — see `buildAuthorityAttentionUpsertSql` for why each of
   * its clauses is load-bearing. Unlike {@link claimAttribution} this is
   * last-write-wins rather than first-write-wins: a claim records an irreversible
   * fact once, whereas a state report is re-decided and the newest answer is the
   * truthful one.
   */
  async recordComplaintItemReturn(id: string, itemReturn: string, at: Date): Promise<boolean> {
    const rows: unknown = await this.dataSource.query(
      `UPDATE "returns" SET "itemReturn" = $2, "itemReturnAt" = $3, "updatedAt" = now()
       WHERE "id" = $1 AND "kind" = 'complaint' AND "complaintDecision" IS NULL RETURNING "id"`,
      [id, itemReturn, at]
    );
    return updatedSomething(rows);
  }

  async claimComplaintDecision(
    id: string,
    decision: { decision: string; message: string; at: Date }
  ): Promise<boolean> {
    const rows: unknown = await this.dataSource.query(
      `UPDATE "returns" SET "complaintDecision" = $2, "complaintDecisionMessage" = $3,
         "complaintDecisionAt" = $4, "updatedAt" = now()
       WHERE "id" = $1 AND "kind" = 'complaint' AND "complaintDecision" IS NULL RETURNING "id"`,
      [id, decision.decision, decision.message, decision.at]
    );
    return updatedSomething(rows);
  }

  async recordProviderRefund(returnId: string, providerRefundId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE "returns" SET "refundProviderId" = $2, "updatedAt" = now() WHERE "id" = $1`,
      [returnId, providerRefundId]
    );
  }

  async findRefundPaymentTrace(returnId: string): Promise<ReturnRefundPaymentTrace | null> {
    const row = await this.returns.findOne({
      where: { id: returnId },
      select: {
        id: true,
        refundProviderId: true,
        refundPaymentRetryRef: true,
        refundPaymentRetryAt: true,
      },
    });
    return row === null
      ? null
      : {
          providerRefundId: row.refundProviderId,
          retriedDeclineRef: row.refundPaymentRetryRef,
          retriedAt: row.refundPaymentRetryAt,
        };
  }

  async claimRefundPaymentRetry(
    returnId: string,
    claim: RefundPaymentRetryClaim
  ): Promise<boolean> {
    const rows: unknown = await this.dataSource.query(
      `UPDATE "returns" SET "refundPaymentRetryRef" = $2, "refundPaymentRetryAt" = $3, "updatedAt" = now()
       WHERE "id" = $1
         AND "refundPaymentRetryRef" IS DISTINCT FROM $2
         AND ("refundPaymentRetryAt" IS NULL OR "refundPaymentRetryAt" <= $4)
       RETURNING "id"`,
      [returnId, claim.declineRef, claim.at, claim.notSince]
    );
    return updatedSomething(rows);
  }

  async releaseRefundPaymentRetry(returnId: string, declineRef: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE "returns" SET "refundPaymentRetryRef" = NULL, "refundPaymentRetryAt" = NULL, "updatedAt" = now()
       WHERE "id" = $1 AND "refundPaymentRetryRef" = $2`,
      [returnId, declineRef]
    );
  }

  async claimExchange(id: string, connectionId: string): Promise<boolean> {
    const rows: unknown = (await this.dataSource.query(
      `UPDATE "returns" SET "exchangeConnectionId" = $2, "exchangeRequestedAt" = now(), "updatedAt" = now()
       WHERE "id" = $1 AND "exchangeRequestedAt" IS NULL RETURNING "id"`,
      [id, connectionId]
    )) as unknown;
    return updatedSomething(rows);
  }

  async recordExchangeCreated(id: string, externalOrderId: string): Promise<boolean> {
    const rows: unknown = (await this.dataSource.query(
      `UPDATE "returns" SET "exchangeExternalOrderId" = $2, "exchangeCreatedAt" = now(), "updatedAt" = now()
       WHERE "id" = $1 AND "exchangeRequestedAt" IS NOT NULL AND "exchangeCreatedAt" IS NULL RETURNING "id"`,
      [id, externalOrderId]
    )) as unknown;
    return updatedSomething(rows);
  }

  async releaseExchange(id: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE "returns" SET "exchangeConnectionId" = NULL, "exchangeRequestedAt" = NULL, "updatedAt" = now()
       WHERE "id" = $1 AND "exchangeCreatedAt" IS NULL`,
      [id]
    );
  }

  async releaseComplaintDecision(id: string, decision: string, at: Date): Promise<void> {
    await this.dataSource.query(
      `UPDATE "returns" SET "complaintDecision" = NULL, "complaintDecisionMessage" = NULL,
         "complaintDecisionAt" = NULL, "updatedAt" = now()
       WHERE "id" = $1 AND "complaintDecision" = $2 AND "complaintDecisionAt" = $3`,
      [id, decision, at]
    );
  }

  async updateOmsAttention<P extends AuthorityAttentionProducer>(
    id: string,
    producer: P,
    outcome: AuthorityAttentionOutcome<P>
  ): Promise<void> {
    if (outcome.kind === 'indeterminate') {
      return;
    }

    try {
      await this.returns.query(
        buildAuthorityAttentionUpsertSql({ table: 'returns', idColumn: 'id', alias: 'r' }),
        [
          id,
          producer,
          buildAuthorityAttentionPayload(producer, outcome.kind === 'blocked' ? outcome : null),
          new Date().toISOString(),
        ]
      );
    } catch (error) {
      throw new ReturnPersistenceError('updateOmsAttention', error);
    }
  }

  /**
   * The pass-2 candidate page (#2330) — headers projection, deterministic order.
   *
   * Built with the query builder rather than `find()` because two of the three
   * filters have no `FindOptions` spelling that stays honest: the terminal-status
   * exclusion is a `NOT IN` over a list that may legally be EMPTY (in which case
   * the clause must be OMITTED, not rendered as `NOT IN ()`, which is a syntax
   * error in Postgres and would take the whole sweep down for the adapters that
   * declare no vocabulary), and the age bound has to fall back from `openedAt`
   * to `createdAt` for a row whose source sent an unparseable timestamp — those
   * rows are real returns and must not become permanently invisible to the sweep
   * because of a formatting fault at the source.
   *
   * `externalReturnId IS NOT NULL` is not a nicety: a return with no source key
   * has nothing to re-read BY, so including it would guarantee a 404 every run.
   */
  async findForSourceSweep(
    filter: ReturnSourceSweepFilter,
    limit: number,
    offset: number
  ): Promise<ReturnSweepCandidate[]> {
    const rows = await this.buildSweepQuery(filter)
      .select(['r.id', 'r.externalReturnId', 'r.rawStatus'])
      .orderBy('COALESCE(r."openedAt", r."createdAt")', 'ASC')
      .addOrderBy('r.id', 'ASC')
      // `limit`/`offset`, not `take`/`skip`: the latter are entity-paging
      // helpers that switch to a subquery form, and this read is a raw
      // projection with no joins — the direct SQL clauses are what it means.
      .limit(limit)
      .offset(offset)
      .getRawMany<{ r_id: string; r_externalReturnId: string; r_rawStatus: string }>();

    return rows.map((row) => ({
      id: row.r_id,
      externalReturnId: row.r_externalReturnId,
      rawStatus: row.r_rawStatus,
    }));
  }

  async countForSourceSweep(filter: ReturnSourceSweepFilter): Promise<number> {
    return this.buildSweepQuery(filter).getCount();
  }

  async sumAdvisedByOrderLine(internalOrderId: string): Promise<Map<string, number>> {
    const rows: Array<{ orderLineId: string; advised: number }> = await this.returns.manager.query(
      `SELECT rl."resolvedOrderLineId" AS "orderLineId", SUM(rl."quantityAdvised")::int AS "advised"
         FROM "return_lines" rl
         JOIN "returns" r ON r."id" = rl."returnId"
        WHERE r."internalOrderId" = $1
          AND ${ReturnRepository.SQL_NOT_DECLINED}
          AND rl."resolvedOrderLineId" IS NOT NULL
          AND rl."custodyState" <> 'not_returned'
        GROUP BY rl."resolvedOrderLineId"`,
      [internalOrderId]
    );
    return new Map(rows.map((row) => [row.orderLineId, Number(row.advised)]));
  }

  async claimDeclineAccepted(id: string, at: Date): Promise<boolean> {
    const result = await this.returns.update(
      { id, declineAcceptedAt: IsNull() },
      { declineAcceptedAt: at }
    );
    return (result.affected ?? 0) > 0;
  }

  async claimDeclinedAt(id: string, at: Date): Promise<boolean> {
    // Conditional write — `IsNull()` in the WHERE is what makes this atomic
    // under two concurrent triggers, so exactly one UPDATE can affect the row.
    // There is deliberately no release counterpart: a decline observed at the
    // source does not become untrue.
    const result = await this.returns.update({ id, declinedAt: IsNull() }, { declinedAt: at });
    return (result.affected ?? 0) > 0;
  }

  /**
   * The single WHERE the page read and the count read share.
   *
   * One builder, two callers — so a filter can never be applied to the page but
   * not the total, which would make the scan offset wrap against a set it is not
   * actually paging through and silently skip or repeat rows forever.
   */
  private buildSweepQuery(filter: ReturnSourceSweepFilter): SelectQueryBuilder<ReturnOrmEntity> {
    const query = this.returns
      .createQueryBuilder('r')
      .where('r."sourceConnectionId" = :connectionId', { connectionId: filter.sourceConnectionId })
      .andWhere('r."origin" = :origin', { origin: filter.origin })
      .andWhere('r."externalReturnId" IS NOT NULL')
      .andWhere('COALESCE(r."openedAt", r."createdAt") >= :openedSince', {
        openedSince: filter.openedSince,
      });

    if (filter.terminalRawStatuses.length > 0) {
      // Opaque set membership — core never interprets a member. Omitted
      // entirely when empty; `NOT IN ()` is a Postgres syntax error, and an
      // adapter that declares no terminal vocabulary must degrade to the age
      // bound rather than take the sweep down.
      query.andWhere('r."rawStatus" NOT IN (:...terminalRawStatuses)', {
        terminalRawStatuses: filter.terminalRawStatuses,
      });
    }

    return query;
  }

  private toDomain(
    header: ReturnOrmEntity,
    lines: ReturnLineOrmEntity[],
    counters: ReturnStageCounters | null = null,
    restockBlocked: boolean | null = null
  ): ReturnRecord {
    return new ReturnRecord(
      header.id,
      header.sourceConnectionId,
      header.externalReturnId,
      header.internalOrderId,
      header.externalOrderId,
      header.origin as ReturnOrigin,
      header.rawStatus,
      header.rawPayload,
      header.openedAt,
      header.authorizedAt,
      header.declinedAt,
      header.closedAt,
      header.createdAt,
      header.updatedAt,
      lines.map((line) => this.toLineDomain(line)),
      header.matchedAt,
      header.matchedByUserId,
      counters,
      restockBlocked,
      // Coerced at the mapping boundary, so an entry written by a newer release
      // and then rolled back is ABSENT from the domain record rather than
      // present-and-unrenderable (spec §4.4 S2-5).
      readAuthorityAttentionEntries(header.omsAttention),
      header.sourceCancelledSeenAt ?? null,
      header.kind === 'complaint' ? 'complaint' : 'return',
      header.kind === 'complaint'
        ? {
            deadlineAt: header.deadlineAt ?? null,
            deadlineEffect: readComplaintDeadlineEffect(header.deadlineEffect),
            customerWants: readComplaintRemedy(header.customerWants),
            itemReturn: readComplaintItemReturn(header.itemReturn),
            itemReturnAt: header.itemReturnAt ?? null,
            decision: readComplaintDecision(header.complaintDecision),
            decisionAt: header.complaintDecisionAt ?? null,
            decisionMessage: header.complaintDecisionMessage ?? null,
          }
        : null,
      header.exchangeRequestedAt && header.exchangeConnectionId
        ? {
            connectionId: header.exchangeConnectionId,
            externalOrderId: header.exchangeExternalOrderId ?? null,
            requestedAt: header.exchangeRequestedAt,
            createdAt: header.exchangeCreatedAt ?? null,
          }
        : null
    );
  }

  private toLineDomain(entity: ReturnLineOrmEntity): ReturnLine {
    return new ReturnLine(
      entity.id,
      entity.returnId,
      entity.lineIndex,
      entity.externalLineId,
      entity.resolvedOrderLineId,
      entity.resolvedProductId,
      entity.resolvedVariantId,
      entity.offerId,
      entity.sku,
      entity.name,
      this.toRefundReason(entity.reason),
      // `integer` comes back from pg as a number already, but a DEFAULT-ed
      // column read through an older row could be undefined; coerce once here
      // so no consumer ever sees a stringly-typed or absent counter.
      Number(entity.quantityAdvised),
      Number(entity.quantityReceived),
      Number(entity.quantityRestocked),
      Number(entity.quantityScrapped),
      entity.custodyState as ReturnCustodyState,
      entity.moneyState as ReturnMoneyState,
      entity.disposition as ReturnDisposition | null,
      entity.receivedAt,
      entity.disposedAt,
      entity.note,
      entity.createdAt,
      entity.updatedAt,
      entity.sourceReasonCode ?? null,
      entity.sourceReasonLabel ?? null,
      isReturnItemCondition(entity.condition) ? entity.condition : null,
      isReturnSetAsideReason(entity.setAsideReason) ? entity.setAsideReason : null,
      Number(entity.quantitySetAside ?? 0),
      Number(entity.quantityAdvisedExtra ?? 0),
      entity.commissionClaimId ?? null,
      entity.commissionClaimStatus ?? null,
      entity.commissionClaimedAt ?? null
    );
  }

  // ---------------------------------------------------------------------------
  // Custody writes and the act ledger (#2370)
  // ---------------------------------------------------------------------------

  async findLine(lineId: string): Promise<{ line: ReturnLine; record: ReturnRecord } | null> {
    const lineEntity = await this.lines.findOne({ where: { id: lineId } });
    if (lineEntity === null) {
      return null;
    }
    const record = await this.findById(lineEntity.returnId);
    if (record === null) {
      return null;
    }
    return { line: this.toLineDomain(lineEntity), record };
  }

  /**
   * See the port docblock for why the row lock is load-bearing rather than
   * defensive: the counter transitions are read-then-write, and the DB CHECK
   * cannot see a lost update.
   *
   * `seq` is allocated from `MAX(seq) + 1` INSIDE the same locked transaction,
   * which is what makes the `return:{returnId}:{lineId}:{seq}` idempotency key
   * safe to build afterwards — under the lock no peer can mint the same value,
   * and `UQ_return_line_events_line_seq` is the belt to that braces.
   */
  async runLineWrite<T>(
    lineId: string,
    write: (locked: {
      line: ReturnLine;
      record: ReturnRecord;
    }) => ReturnLineWriteDecision<T> | Promise<ReturnLineWriteDecision<T>>
  ): Promise<{ event: ReturnLineEvent; result: T }> {
    return this.dataSource.transaction(async (manager) => {
      const lineEntity = await manager
        .getRepository(ReturnLineOrmEntity)
        .createQueryBuilder('line')
        .setLock('pessimistic_write')
        .where('line.id = :lineId', { lineId })
        .getOne();

      if (lineEntity === null) {
        throw new ReturnLineNotFoundError(lineId);
      }

      const headerEntity = await manager
        .getRepository(ReturnOrmEntity)
        .findOne({ where: { id: lineEntity.returnId } });
      if (headerEntity === null) {
        throw new ReturnLineNotFoundError(lineId);
      }

      const record = this.toDomain(headerEntity, [lineEntity]);
      const decision = await write({ line: this.toLineDomain(lineEntity), record });

      if (decision.supersedeBlockedRestocks === true) {
        await manager
          .getRepository(ReturnLineEventOrmEntity)
          .update(
            { returnLineId: lineId, restockState: 'blocked' },
            { restockState: 'superseded' }
          );
      }

      const saved = await this.appendEvent(manager, decision.event);

      if (decision.outcome !== null) {
        await this.applyCustodyOutcome(manager, lineId, decision.outcome, decision.disposition);
      }
      if (decision.linePatch !== undefined && Object.keys(decision.linePatch).length > 0) {
        await manager.getRepository(ReturnLineOrmEntity).update({ id: lineId }, decision.linePatch);
      }

      return { event: saved, result: decision.result };
    });
  }

  async settleLineRestock(
    eventId: string,
    lineId: string,
    patch: SettleReturnLineEventInput,
    computeOutcome: (line: ReturnLine) => ReturnCustodyOutcome | null,
    disposition: ReturnDisposition | null
  ): Promise<ReturnLineEvent> {
    return this.dataSource.transaction(async (manager) => {
      // Lock the line and compute the move from the LOCKED row — see the port
      // docblock: an outcome carries absolute counters, so computing it from an
      // earlier unlocked read would clobber a concurrent receipt.
      const lineEntity = await manager
        .getRepository(ReturnLineOrmEntity)
        .createQueryBuilder('line')
        .setLock('pessimistic_write')
        .where('line.id = :lineId', { lineId })
        .getOne();

      if (lineEntity === null) {
        throw new ReturnLineNotFoundError(lineId);
      }

      const outcome = computeOutcome(this.toLineDomain(lineEntity));

      await manager.getRepository(ReturnLineEventOrmEntity).update(
        { id: eventId },
        {
          restockState: patch.restockState,
          restockBlockedReason: patch.restockBlockedReason,
          restockBlockedDetail: patch.restockBlockedDetail,
          restockedBy: patch.restockedBy,
          ...(patch.masterConnectionId !== undefined
            ? { masterConnectionId: patch.masterConnectionId }
            : {}),
        }
      );

      if (outcome !== null) {
        await this.applyCustodyOutcome(manager, lineId, outcome, disposition);
      }

      const settled = await manager
        .getRepository(ReturnLineEventOrmEntity)
        .findOne({ where: { id: eventId } });
      if (settled === null) {
        throw new ReturnPersistenceError(
          'settleLineRestock',
          new Error(`Return line event ${eventId} vanished while settling its restock outcome`)
        );
      }
      return this.toLineEventDomain(settled);
    });
  }

  async findOutstandingRestockEvents(lineId: string): Promise<ReturnLineEvent[]> {
    const rows = await this.lineEvents
      .createQueryBuilder('event')
      .where('event."returnLineId" = :lineId', { lineId })
      .andWhere(`event."restockState" IN ('blocked', 'in_doubt')`)
      .orderBy('event."seq"', 'ASC')
      .getMany();
    return rows.map((row) => this.toLineEventDomain(row));
  }

  async findOutstandingRestockEventsForReturn(returnId: string): Promise<ReturnLineEvent[]> {
    const rows = await this.lineEvents
      .createQueryBuilder('event')
      .where('event."returnId" = :returnId', { returnId })
      .andWhere(`event."restockState" IN ('blocked', 'in_doubt')`)
      .orderBy('event."returnLineId"', 'ASC')
      .addOrderBy('event."seq"', 'ASC')
      .getMany();
    return rows.map((row) => this.toLineEventDomain(row));
  }

  async findComponentActsForReturn(returnId: string): Promise<ReturnLineEvent[]> {
    const rows = await this.lineEvents
      .createQueryBuilder('event')
      .where('event."returnId" = :returnId', { returnId })
      .andWhere(`event."kind" = 'dispose'`)
      .andWhere('event."componentVariantId" IS NOT NULL')
      .orderBy('event."returnLineId"', 'ASC')
      .addOrderBy('event."seq"', 'ASC')
      .getMany();
    return rows.map((row) => this.toLineEventDomain(row));
  }

  async findAttestationsForReturn(returnId: string): Promise<ReturnLineEvent[]> {
    const rows = await this.lineEvents
      .createQueryBuilder('event')
      .where('event."returnId" = :returnId', { returnId })
      .andWhere(`event."kind" = 'stock_attestation'`)
      .orderBy('event."returnLineId"', 'ASC')
      .addOrderBy('event."seq"', 'ASC')
      .getMany();
    return rows.map((row) => this.toLineEventDomain(row));
  }

  /**
   * See {@link ReturnRepositoryPort.findTimelineEntriesForOrder}.
   *
   * One query. `returns` is the driving table because every entry — custody
   * act included — needs its `origin` and `externalReturnId`, and a
   * `LEFT JOIN` is what lets a return with no acts yet still contribute its
   * `opened` entry rather than vanishing from the timeline.
   *
   * `getRawMany` rather than `getMany`: this projects a neutral shape and does
   * not want either entity materialised. It is also the shape that cannot
   * silently drop an `addSelect` column, which `getMany` does.
   */
  async findTimelineEntriesForOrder(
    internalOrderId: string
  ): Promise<ReturnTimelineEntriesForOrder> {
    return ReturnRepository.projectTimelineRows(
      await this.timelineRowsQuery()
        .where('r."internalOrderId" = :internalOrderId', { internalOrderId })
        .getRawMany<ReturnTimelineRawRow>()
    );
  }

  /**
   * See {@link ReturnRepositoryPort.findTimelineEntriesForReturn}.
   *
   * The SAME query and the SAME projection as the order-scoped read, differing
   * only in the `WHERE` — which is what makes the two timelines one vocabulary
   * rather than two that happen to agree today. Keying on `returnId` is also
   * what makes it work for an ORPHAN, which by definition has no
   * `internalOrderId` for the sibling read to match on.
   */
  async findTimelineEntriesForReturn(returnId: string): Promise<ReturnTimelineEntriesForOrder> {
    return ReturnRepository.projectTimelineRows(
      await this.timelineRowsQuery()
        .where('r."id" = :returnId', { returnId })
        .getRawMany<ReturnTimelineRawRow>()
    );
  }

  /** The one row shape both timeline reads project from. */
  private timelineRowsQuery(): SelectQueryBuilder<ReturnOrmEntity> {
    return this.returns
      .createQueryBuilder('r')
      .leftJoin(ReturnLineEventOrmEntity, 'ev', 'ev."returnId" = r.id')
      .select([
        'r."id" AS "returnId"',
        'r."sourceConnectionId" AS "sourceConnectionId"',
        'r."externalReturnId" AS "externalReturnId"',
        'r."origin" AS "origin"',
        'r."openedAt" AS "openedAt"',
        'r."authorizedAt" AS "authorizedAt"',
        'r."declinedAt" AS "declinedAt"',
        'r."closedAt" AS "closedAt"',
        'r."matchedAt" AS "matchedAt"',
        'r."matchedByUserId" AS "matchedByUserId"',
        'ev."id" AS "eventId"',
        'ev."kind" AS "kind"',
        'ev."quantity" AS "quantity"',
        'ev."restockState" AS "restockState"',
        'ev."disposition" AS "disposition"',
        'ev."actorUserId" AS "actorUserId"',
        'ev."occurredAt" AS "occurredAt"',
      ])
      .orderBy('ev."occurredAt"', 'ASC');
  }

  /**
   * Rows → entries. STATIC and shared by both reads (#2646): a second copy of
   * this loop is how the order timeline and the return timeline would come to
   * describe the same act in two vocabularies.
   */
  private static projectTimelineRows(rows: ReturnTimelineRawRow[]): ReturnTimelineEntriesForOrder {
    const entries: ReturnTimelineEntry[] = [];
    const sourceConnectionIdByReturn = new Map<string, string>();
    const contexts = new Map<string, ReturnTimelineContext & { sourceConnectionId: string }>();
    // One `opened` / `declined` entry PER RETURN, not per joined row — the join
    // repeats the header columns once per act, and emitting them each time
    // would tell the operator a return was opened four times.
    const headersSeen = new Set<string>();

    for (const row of rows) {
      const origin = row.origin as ReturnOrigin;

      sourceConnectionIdByReturn.set(row.returnId, row.sourceConnectionId);
      contexts.set(row.returnId, {
        returnId: row.returnId,
        externalReturnId: row.externalReturnId,
        returnOrigin: origin,
        // Resolved by the service — a repository does not turn an id into a name.
        sourceConnectionName: null,
        sourceConnectionId: row.sourceConnectionId,
      });

      if (!headersSeen.has(row.returnId)) {
        headersSeen.add(row.returnId);
        // Five header facts, each an INDEPENDENT nullable column — none excludes
        // another (`docs/architecture-overview.md` § 22: "authorization is an
        // ACTION, not a state"), so this emits every one that is set rather than
        // picking a winner.
        //
        // `actorUserId` is per-kind. Most header columns carry NO actor —
        // `opened` and `declined` are a SOURCE claim or nothing, never a person
        // — but `matched` is an OPERATOR's act (#2372) and `returns` persists
        // who performed it. The consumer keys on the actor's PRESENCE rather
        // than on the kind, so a future actor-bearing column attributes itself
        // correctly instead of being credited to the channel.
        for (const [kind, at, actorUserId] of [
          ['opened', row.openedAt, null],
          ['authorized', row.authorizedAt, null],
          ['declined', row.declinedAt, null],
          ['matched', row.matchedAt, row.matchedByUserId],
          // `closed` is DECLARED and not written by anything today: `create`
          // takes it and its one production caller passes null, and
          // `upsertFromSource` blanks it. Emitted anyway because the column is
          // real and the four timestamps are independent facts (ADR-060) — but
          // no operator sees this entry until something writes that column.
          ['closed', row.closedAt, null],
        ] as const) {
          if (at === null) continue;
          entries.push({
            id: `${row.returnId}:${kind}`,
            source: 'record_status',
            kind,
            occurredAt: at,
            returnId: row.returnId,
            externalReturnId: row.externalReturnId,
            returnOrigin: origin,
            sourceConnectionName: null,
            actorUserId,
            quantity: null,
            restockState: null,
            disposition: null,
            refundExecutedBy: null,
            amount: null,
            currency: null,
          });
        }
      }

      if (row.eventId === null || row.occurredAt === null || row.kind === null) continue;

      entries.push({
        id: row.eventId,
        source: 'custody_act',
        kind: row.kind,
        occurredAt: row.occurredAt,
        returnId: row.returnId,
        externalReturnId: row.externalReturnId,
        returnOrigin: origin,
        sourceConnectionName: null,
        actorUserId: row.actorUserId,
        quantity: row.quantity,
        restockState: row.restockState as ReturnRestockState | null,
        disposition: row.disposition,
        refundExecutedBy: null,
        amount: null,
        currency: null,
      });
    }

    return { entries, sourceConnectionIdByReturn, contexts: [...contexts.values()] };
  }

  async listLineEvents(lineId: string): Promise<ReturnLineEvent[]> {
    const rows = await this.lineEvents.find({
      where: { returnLineId: lineId },
      order: { seq: 'ASC' },
    });
    return rows.map((row) => this.toLineEventDomain(row));
  }

  /**
   * Claim every refundable line of a return for ONE attempt (#2371, ADR-056).
   *
   * A single conditional UPDATE — the `claimAttribution` shape — so two
   * concurrent attempts can never both claim the same line and a double refund
   * is impossible independently of the surrounding lock. `RETURNING "id"` is
   * what makes the claim usable: the caller settles exactly the rows it won,
   * never "the return's lines" re-read afterwards, which a peer could have
   * changed in between.
   *
   * `updatedAt` is set explicitly because a query-builder update bypasses
   * `@UpdateDateColumn` (the same note `claimAttribution` carries).
   */
  async claimRefundAttempt(
    returnId: string,
    targetState: Extract<ReturnMoneyState, 'in_doubt' | 'triggered'>,
    at: Date
  ): Promise<string[]> {
    try {
      const result = await this.lines
        .createQueryBuilder()
        .update(ReturnLineOrmEntity)
        // The caller's instant rather than `now()`: one attempt stamps one time
        // across every line it claims, so the rows it won are identifiable as a
        // single act rather than as N writes that happened to be adjacent.
        .set({ moneyState: targetState, updatedAt: at })
        .where('"returnId" = :returnId', { returnId })
        .andWhere('"moneyState" IN (:...attemptable)', {
          attemptable: [...REFUND_ATTEMPTABLE_MONEY_STATES],
        })
        .returning('"id"')
        .execute();

      const raw: unknown = result.raw;
      if (!Array.isArray(raw)) {
        return [];
      }
      return raw
        .map((row) => (row as { id?: unknown }).id)
        .filter((id): id is string => typeof id === 'string');
    } catch (error) {
      throw new ReturnPersistenceError('claimRefundAttempt', error);
    }
  }

  /**
   * Settle the lines an attempt claimed (#2371).
   *
   * Scoped BOTH to the claimed ids and to the caller's `fromStates`, which is
   * required rather than defaulted — see the port, where the two callers' guards
   * are opposite and a shared default would be silently wrong for one of them.
   * Returns the number of rows actually moved so a caller can notice a settle
   * that lost its race, rather than assuming it landed.
   */
  async settleRefundState(
    returnId: string,
    lineIds: readonly string[],
    moneyState: ReturnMoneyState,
    fromStates: readonly ReturnMoneyState[]
  ): Promise<number> {
    if (lineIds.length === 0 || fromStates.length === 0) {
      // An empty `fromStates` would render `IN ()` — a Postgres syntax error —
      // and means "move nothing" anyway (the #2330 `NOT IN ()` lesson).
      return 0;
    }
    try {
      const result = await this.lines
        .createQueryBuilder()
        .update(ReturnLineOrmEntity)
        .set({ moneyState, updatedAt: () => 'now()' })
        .where('"returnId" = :returnId', { returnId })
        .andWhere('"id" IN (:...lineIds)', { lineIds: [...lineIds] })
        .andWhere('"moneyState" IN (:...fromStates)', { fromStates: [...fromStates] })
        .execute();

      return result.affected ?? 0;
    } catch (error) {
      throw new ReturnPersistenceError('settleRefundState', error);
    }
  }

  async recordCommissionClaim(
    lineId: string,
    claim: { claimId: string | null; status: string | null; at: Date }
  ): Promise<void> {
    try {
      // A later answer may fill in what an earlier one lacked, never erase it,
      // and the first filing instant stays.
      await this.lines
        .createQueryBuilder()
        .update(ReturnLineOrmEntity)
        .set({
          commissionClaimId: () => 'COALESCE(:claimId, "commissionClaimId")',
          commissionClaimStatus: () => 'COALESCE(:status, "commissionClaimStatus")',
          commissionClaimedAt: () => 'COALESCE("commissionClaimedAt", :at)',
          updatedAt: () => 'now()',
        })
        .where('"id" = :lineId', { lineId })
        .setParameters({ claimId: claim.claimId, status: claim.status, at: claim.at })
        .execute();
    } catch (error) {
      throw new ReturnPersistenceError('recordCommissionClaim', error);
    }
  }

  /**
   * The money states on a return's lines, for naming a refusal (#2371). Read
   * only on the refusal path — see `claimRefundAttempt`.
   */
  async listLineMoneyStates(returnId: string): Promise<ReturnMoneyState[]> {
    const rows = await this.lines.find({
      where: { returnId },
      select: { moneyState: true },
    });
    return rows.map((row) => row.moneyState as ReturnMoneyState);
  }

  /**
   * Append one act, allocating its `seq` under the caller's already-locked
   * transaction. Never call this outside {@link ReturnRepository.runLineWrite}:
   * the `MAX(seq) + 1` read is only safe because the line row is locked.
   */
  private async appendEvent(
    manager: EntityManager,
    input: CreateReturnLineEventInput
  ): Promise<ReturnLineEvent> {
    const repo = manager.getRepository(ReturnLineEventOrmEntity);
    const highest = await repo
      .createQueryBuilder('event')
      .select('MAX(event."seq")', 'max')
      .where('event."returnLineId" = :lineId', { lineId: input.returnLineId })
      .getRawOne<{ max: number | string | null }>();

    const entity = new ReturnLineEventOrmEntity();
    entity.returnId = input.returnId;
    entity.returnLineId = input.returnLineId;
    entity.seq = Number(highest?.max ?? 0) + 1;
    entity.kind = input.kind;
    entity.quantity = input.quantity;
    entity.disposition = input.disposition;
    entity.restockState = input.restockState;
    entity.restockBlockedReason = input.restockBlockedReason;
    entity.restockBlockedDetail = input.restockBlockedDetail;
    entity.restockedBy = input.restockedBy;
    entity.masterConnectionId = input.masterConnectionId;
    entity.note = input.note;
    entity.actorUserId = input.actorUserId;
    entity.occurredAt = input.occurredAt;
    entity.attestedByEventId = input.attestedByEventId;
    entity.componentVariantId = input.componentVariantId ?? null;
    entity.componentGroup = input.componentGroup ?? null;
    entity.componentShareGross =
      input.componentShareGross === undefined || input.componentShareGross === null
        ? null
        : input.componentShareGross.toFixed(2);
    entity.condition = input.condition ?? null;

    const saved = await repo.save(entity);
    return this.toLineEventDomain(saved);
  }

  /**
   * Write the counters, the custody state and its two instants.
   *
   * `disposition` on `return_lines` is LAST-APPLIED-WINS and is a display
   * convenience only: a line can hold several disposition acts with different
   * dispositions, so the column cannot represent a mixed line and nothing
   * branches on it. The ledger and the counters are authoritative.
   */
  private async applyCustodyOutcome(
    manager: EntityManager,
    lineId: string,
    outcome: ReturnCustodyOutcome,
    disposition: ReturnDisposition | null
  ): Promise<void> {
    await manager.getRepository(ReturnLineOrmEntity).update(
      { id: lineId },
      {
        custodyState: outcome.custodyState,
        quantityReceived: outcome.quantityReceived,
        quantityRestocked: outcome.quantityRestocked,
        quantityScrapped: outcome.quantityScrapped,
        receivedAt: outcome.receivedAt,
        disposedAt: outcome.disposedAt,
        ...(disposition !== null ? { disposition } : {}),
      }
    );
    // #4624 E3: parked units can never outnumber the undisposed ones; a
    // disposal of parked units shrinks the parked count with it.
    const undisposed =
      outcome.quantityReceived - outcome.quantityRestocked - outcome.quantityScrapped;
    await manager
      .createQueryBuilder()
      .update(ReturnLineOrmEntity)
      .set({
        quantitySetAside: () => `LEAST("quantitySetAside", ${Math.max(0, undisposed)})`,
        setAsideReason: () =>
          `CASE WHEN LEAST("quantitySetAside", ${Math.max(0, undisposed)}) = 0 THEN NULL ELSE "setAsideReason" END`,
      })
      .where('id = :lineId', { lineId })
      .execute();
  }

  private toLineEventDomain(entity: ReturnLineEventOrmEntity): ReturnLineEvent {
    return new ReturnLineEvent(
      entity.id,
      entity.returnId,
      entity.returnLineId,
      Number(entity.seq),
      this.toLineEventKind(entity.kind),
      Number(entity.quantity),
      entity.disposition as ReturnDisposition | null,
      entity.restockState as ReturnRestockState,
      entity.restockBlockedReason as ReturnRestockBlockReason | null,
      entity.restockBlockedDetail,
      entity.restockedBy as RestockedBy | null,
      entity.masterConnectionId,
      entity.note,
      entity.actorUserId,
      entity.occurredAt,
      entity.attestedByEventId,
      entity.createdAt,
      entity.componentVariantId,
      entity.componentGroup,
      entity.componentShareGross === null ? null : Number(entity.componentShareGross),
      isReturnItemCondition(entity.condition) ? entity.condition : null
    );
  }

  /**
   * Typed, fail-safe read of the stored `reason` column.
   *
   * The rule itself lives in `domain/return-reason.mapper.ts` (#2328) — this
   * method is only the logging wrapper around it, because the shared rule is
   * pure and a repository read is where the warning belongs. A row written
   * before a future reason was removed from `RefundReasonValues`, or inserted
   * by a caller that bypassed the DTO validator, degrades to `'other'` with a
   * warning rather than handing out a value outside the union.
   */
  /**
   * Fail-safe read of the stored `kind` column — a WARNING, not a coercion.
   *
   * Deliberately unlike {@link ReturnRepository.toRefundReason} one method
   * below, which degrades an unrecognised value to `'other'`. That works only
   * because `RefundReason` HAS an honest default; `ReturnLineEventKind` has
   * none, and `ReturnLineEvent.kind` is non-nullable, so there is no value this
   * method could substitute without either fabricating an act that did not
   * happen or widening the entity type. It therefore passes the stored string
   * through verbatim — which is not a lie, it IS what the row says — and
   * converts the previous silence into a signal.
   *
   * **The residue, stated so the trigger is legible rather than a judgement
   * call.** Pass-through means an unrecognised value reaches consumers TYPED as
   * a member of a union it is not a member of. That is tolerable only while
   * nothing branches on `kind` — today four producers, this one read, and zero
   * branches anywhere in the tree. The first `switch`, exhaustive `Record` or
   * conditional keyed on `kind` makes this cast load-bearing, and at that point
   * widening `ReturnLineEvent.kind` to admit an unrecognised value stops being
   * optional. Follow-up, not this issue.
   */
  private toLineEventKind(rawKind: string): ReturnLineEventKind {
    if (!(ReturnLineEventKindValues as readonly string[]).includes(rawKind)) {
      this.logger.warn(
        `Unrecognised return line event kind "${rawKind}" — this build does not know it; ` +
          'passing it through unchanged'
      );
    }
    return rawKind as ReturnLineEventKind;
  }

  private toRefundReason(rawReason: string): RefundReason {
    const narrowed = narrowRefundReason(rawReason);
    if (narrowed !== null) {
      return narrowed;
    }
    this.logger.warn(`Unrecognised return reason "${rawReason}" — falling back to "other"`);
    return 'other';
  }
}

/** A raw `UPDATE ... RETURNING` answers `[rows, count]` on Postgres; either shape says whether a row changed. */
function updatedSomething(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  const first: unknown = rows[0];
  return Array.isArray(first) ? first.length > 0 : rows.length > 0;
}

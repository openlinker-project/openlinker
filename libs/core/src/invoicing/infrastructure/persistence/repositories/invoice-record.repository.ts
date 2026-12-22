/**
 * Invoice Record Repository
 *
 * TypeORM implementation of `InvoiceRecordRepositoryPort`. Maps ORM ↔ domain
 * privately; callers receive domain entities only. Converts the Postgres
 * unique-violation on the dedup index into `DuplicateInvoiceRecordException`
 * (never leaks `QueryFailedError`), throws `InvoiceRecordNotFoundException`
 * on the update path when the row is absent, and throws
 * `SourceDocumentImmutableError` on an attempt to overwrite the write-once
 * `sourceDocument` snapshot.
 *
 * @module libs/core/src/invoicing/infrastructure/persistence/repositories
 * @implements {InvoiceRecordRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';

import { InvoiceRecord } from '../../../domain/entities/invoice-record.entity';
import { DuplicateInvoiceRecordException } from '../../../domain/exceptions/duplicate-invoice-record.exception';
import { InvoiceRecordNotFoundException } from '../../../domain/exceptions/invoice-record-not-found.exception';
import { SourceDocumentImmutableError } from '../../../domain/exceptions/source-document-immutable.error';
import type {
  InvoiceRecordKeysetPage,
  InvoiceRecordRepositoryPort,
} from '../../../domain/ports/invoice-record-repository.port';
import type {
  CreateInvoiceRecordInput,
  InvoiceOutcomePatch,
  InvoiceRecordFilters,
  InvoiceRecordKeysetCursor,
  InvoiceRecordPagination,
  PaginatedInvoiceRecords,
} from '../../../domain/types/invoicing.types';
import { TerminalRegulatoryStatusValues } from '../../../domain/types/invoicing.types';
import { InvoiceRecordOrmEntity } from '../entities/invoice-record.orm-entity';

@Injectable()
export class InvoiceRecordRepository implements InvoiceRecordRepositoryPort {
  constructor(
    @InjectRepository(InvoiceRecordOrmEntity)
    private readonly repository: Repository<InvoiceRecordOrmEntity>,
  ) {}

  async create(input: CreateInvoiceRecordInput): Promise<InvoiceRecord> {
    const entity = this.buildOrmEntity(input);
    try {
      const saved = await this.repository.save(entity);
      return this.toDomain(saved);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        error.message.includes('duplicate key') &&
        input.idempotencyKey !== null
      ) {
        throw new DuplicateInvoiceRecordException(input.connectionId, input.idempotencyKey);
      }
      throw error;
    }
  }

  async findById(id: string): Promise<InvoiceRecord | null> {
    const entity = await this.repository.findOne({ where: { id } });
    return entity ? this.toDomain(entity) : null;
  }

  async findByOrderId(orderId: string, connectionId: string): Promise<InvoiceRecord | null> {
    // (orderId, connectionId) is a NON-unique index: a keyless re-issue can leave
    // multiple rows for the same pair. Order newest-first so the single-row reads
    // (the AC-5 re-issue gate + GET /orders/:orderId/invoice) deterministically
    // see the LATEST attempt rather than an arbitrary duplicate.
    const entity = await this.repository.findOne({
      where: { orderId, connectionId },
      order: { createdAt: 'DESC' },
    });
    return entity ? this.toDomain(entity) : null;
  }

  async findBySeriesId(seriesId: string): Promise<InvoiceRecord[]> {
    // Only rows that actually consumed a sequence integer from the series back
    // the gap-audit read model (#8); a null `allocatedSeq` carries no seq.
    const entities = await this.repository
      .createQueryBuilder('record')
      .where('record.numberingSeriesId = :seriesId', { seriesId })
      .andWhere('record.allocatedSeq IS NOT NULL')
      .orderBy('record.allocatedSeq', 'ASC')
      .addOrderBy('record.createdAt', 'ASC')
      .getMany();
    return entities.map((e) => this.toDomain(e));
  }

  async findLatestByOrderId(orderId: string): Promise<InvoiceRecord | null> {
    const entity = await this.repository.findOne({
      where: { orderId },
      // `id` is the tiebreaker so two records sharing a createdAt resolve deterministically.
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return entity ? this.toDomain(entity) : null;
  }

  // Unlocked by design: callers hold the per-order issuance lock (see the port).
  async findSuccessorAttempt(recordId: string): Promise<InvoiceRecord | null> {
    const entity = await this.repository.findOne({ where: { previousAttemptId: recordId } });
    return entity ? this.toDomain(entity) : null;
  }

  async findAllByOrderId(orderId: string): Promise<InvoiceRecord[]> {
    // Newest-first with the same `id` tiebreak as `findLatestByOrderId`, so the
    // #2047 guard reports a deterministic blocking row when an order somehow
    // carries several. An order holds a handful of rows at most (original +
    // corrections + failed attempts), so no pagination is warranted.
    const entities = await this.repository.find({
      where: { orderId },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findLatestByOrderIds(orderIds: string[]): Promise<InvoiceRecord[]> {
    if (orderIds.length === 0) {
      return [];
    }
    // DISTINCT ON keeps one row per order — the newest — mirroring
    // `findLatestByOrderId`'s (createdAt DESC, id DESC) tiebreak. One query for
    // the whole orders-list page instead of an N+1.
    const entities = await this.repository
      .createQueryBuilder('record')
      .where('record.orderId IN (:...orderIds)', { orderIds })
      .distinctOn(['record.orderId'])
      .orderBy('record.orderId', 'ASC')
      .addOrderBy('record.createdAt', 'DESC')
      .addOrderBy('record.id', 'DESC')
      .getMany();
    return entities.map((entity) => this.toDomain(entity));
  }

  async findAllByOrderIds(orderIds: string[]): Promise<InvoiceRecord[]> {
    if (orderIds.length === 0) {
      return [];
    }
    // No DISTINCT ON - unlike `findLatestByOrderIds`, this read is about the
    // whole record set per order (the #2047 duplicate an operator must see).
    const entities = await this.repository
      .createQueryBuilder('record')
      .where('record.orderId IN (:...orderIds)', { orderIds })
      .orderBy('record.orderId', 'ASC')
      .addOrderBy('record.createdAt', 'DESC')
      .addOrderBy('record.id', 'DESC')
      .getMany();
    return entities.map((entity) => this.toDomain(entity));
  }

  async findByProviderInvoiceId(
    connectionId: string,
    providerInvoiceId: string,
  ): Promise<InvoiceRecord | null> {
    // Newest-first so a keyless re-issue that produced several rows for the same
    // provider id resolves deterministically to the latest attempt (mirrors
    // `findByOrderId`). Backed by `IDX_invoice_records_provider_invoice_id`.
    const entity = await this.repository.findOne({
      where: { connectionId, providerInvoiceId },
      order: { createdAt: 'DESC' },
    });
    return entity ? this.toDomain(entity) : null;
  }

  async findByIdempotencyKey(
    connectionId: string,
    idempotencyKey: string,
  ): Promise<InvoiceRecord | null> {
    const entity = await this.repository.findOne({ where: { connectionId, idempotencyKey } });
    return entity ? this.toDomain(entity) : null;
  }

  async updateOutcome(id: string, patch: InvoiceOutcomePatch): Promise<InvoiceRecord> {
    // sourceDocument is write-once. When the patch sets it, enforce the
    // invariant with a SINGLE guarded UPDATE (WHERE "sourceDocument" IS NULL)
    // rather than read-then-check-then-write, so a concurrent double-write
    // race can't slip an overwrite between the read and the save.
    if (patch.sourceDocument !== undefined) {
      const result = await this.repository
        .createQueryBuilder()
        .update(InvoiceRecordOrmEntity)
        .set(patch)
        .where('id = :id', { id })
        .andWhere('"sourceDocument" IS NULL')
        .execute();
      if (result.affected === 0) {
        const existing = await this.repository.findOne({ where: { id } });
        if (!existing) {
          throw new InvoiceRecordNotFoundException(id);
        }
        throw new SourceDocumentImmutableError(id);
      }
      const saved = await this.repository.findOne({ where: { id } });
      if (!saved) {
        throw new InvoiceRecordNotFoundException(id);
      }
      return this.toDomain(saved);
    }

    const entity = await this.repository.findOne({ where: { id } });
    if (!entity) {
      throw new InvoiceRecordNotFoundException(id);
    }
    Object.assign(entity, patch);
    const saved = await this.repository.save(entity);
    return this.toDomain(saved);
  }

  /**
   * Atomic compare-and-swap claim of the in-flight issuance slot (#1200). A
   * SINGLE guarded UPDATE flips the row to `issuing` with a fresh lease ONLY when
   * no live attempt holds it — i.e. the row is `pending`/`failed`, OR it is
   * `issuing` with an EXPIRED lease. Postgres serialises the row-level write, so
   * of two concurrent same-key retries exactly one matches the WHERE and updates;
   * the loser's `affected` is 0 and it must back off WITHOUT a provider call.
   *
   * An `issued` row never matches (no `issued` in the allowed-status set), so a
   * terminal document is never re-claimed. Returns the claimed row on a win,
   * `null` on a loss; throws `InvoiceRecordNotFoundException` when the id is
   * absent (distinguished from a contended loss by a follow-up existence read).
   */
  async claimForIssue(id: string, leaseExpiresAt: Date): Promise<InvoiceRecord | null> {
    const now = new Date();
    const result = await this.repository
      .createQueryBuilder()
      .update(InvoiceRecordOrmEntity)
      .set({ status: 'issuing', leaseExpiresAt })
      .where('id = :id', { id })
      .andWhere(
        // Claimable iff NOT currently held by a live attempt and NOT terminal AND
        // NOT an in-doubt failure (a document may already exist — #1200). Defends
        // the fiscal invariant at the PERSISTENCE boundary, not just in the SVC:
        //   - pending (no lease by definition), OR
        //   - a TERMINAL-`rejected` failed row (definitely no document — safe), OR
        //   - issuing with an expired lease (a crashed prior attempt).
        // An `issued`, an in-doubt/mode-less `failed`, or a live `issuing` row
        // NEVER matches, so it can never be re-claimed and re-issued.
        //
        // #3960: a refused row that already has a SUCCESSOR attempt never
        // matches either. Once the operator asked again, the newer attempt owns
        // the invoice; a late job retry of the old row must not issue it twice.
        `(status = 'pending'
          OR (status = 'failed' AND "failureMode" = 'rejected'
              AND NOT EXISTS (
                SELECT 1 FROM "invoice_records" successor
                WHERE successor."previousAttemptId" = "invoice_records"."id"))
          OR (status = 'issuing' AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= :now)))`,
        { now },
      )
      // Single statement: RETURNING hands back the just-claimed row in the SAME
      // write, so there is no UPDATE->read window in which another tx can mutate
      // the row out from under us (closes the won-but-stale-re-read race).
      .returning('*')
      .execute();

    if (result.affected && result.affected > 0) {
      const rawRows = (Array.isArray(result.raw) ? result.raw : []) as unknown[];
      const raw = rawRows[0] as Partial<InvoiceRecordOrmEntity> | undefined;
      if (raw) {
        // RETURNING gives the raw row shape; hydrate it through the repository's
        // entity metadata so the caller gets a fully-typed domain record.
        const entity = this.repository.create(raw);
        return this.toDomain(entity);
      }
      // We provably WON the claim (affected > 0) but could not read the row back
      // (e.g. a driver that does not honour RETURNING). This attempt now HOLDS the
      // lease, so it MUST NOT be reported as a contended loss (which would make the
      // holder back off and orphan the row). Re-read; if still unreadable, fail
      // loud rather than silently downgrade a win to a loss.
      const claimed = await this.repository.findOne({ where: { id } });
      if (claimed) {
        return this.toDomain(claimed);
      }
      throw new InvoiceRecordNotFoundException(id);
    }

    // No row updated: either the id does not exist, or the slot is held by a live
    // attempt / already terminal / an in-doubt failure. Disambiguate so the
    // contract can throw not-found vs. signal a contended-loss (`null`).
    const exists = await this.repository.findOne({ where: { id }, select: { id: true } });
    if (!exists) {
      throw new InvoiceRecordNotFoundException(id);
    }
    return null;
  }

  /**
   * Atomic CAS claim of a `pending-submission` record for the offline-resubmit
   * sweep (#1585 B1). Mirrors `claimForIssue`'s single guarded UPDATE +
   * RETURNING shape, but gates on `regulatoryStatus='pending-submission'` and an
   * absent/expired `leaseExpiresAt` so exactly one overlapping run (or the live
   * path) can hold the resubmit slot.
   */
  async claimPendingSubmission(id: string, leaseExpiresAt: Date): Promise<InvoiceRecord | null> {
    const now = new Date();
    const result = await this.repository
      .createQueryBuilder()
      .update(InvoiceRecordOrmEntity)
      .set({ leaseExpiresAt })
      .where('id = :id', { id })
      .andWhere(`regulatoryStatus = 'pending-submission'`)
      .andWhere('("leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= :now)', { now })
      .returning('*')
      .execute();

    if (result.affected && result.affected > 0) {
      const rawRows = (Array.isArray(result.raw) ? result.raw : []) as unknown[];
      const raw = rawRows[0] as Partial<InvoiceRecordOrmEntity> | undefined;
      if (raw) {
        return this.toDomain(this.repository.create(raw));
      }
      // Provably won but could not read back via RETURNING — re-read rather than
      // downgrade a win to a loss (would orphan the lease).
      const claimed = await this.repository.findOne({ where: { id } });
      if (claimed) {
        return this.toDomain(claimed);
      }
      throw new InvoiceRecordNotFoundException(id);
    }

    // No row updated: id absent, or the slot is held / no longer pending-submission.
    const exists = await this.repository.findOne({ where: { id }, select: { id: true } });
    if (!exists) {
      throw new InvoiceRecordNotFoundException(id);
    }
    return null;
  }

  async findRecentByConnectionId(connectionId: string, limit: number): Promise<InvoiceRecord[]> {
    // Bounded recency read for the connection diagnostics panel (#3179).
    // `find` + `take`, never the paginated `findMany`: that one ends in
    // `getManyAndCount()`, whose COUNT always runs in `typeorm@0.3.17`, and
    // this caller discards the total. Same newest-first ordering and `id`
    // tiebreak as `findAllByOrderId`, so the page is deterministic.
    const entities = await this.repository.find({
      where: { connectionId },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: limit,
    });
    return entities.map((entity) => this.toDomain(entity));
  }

  /**
   * The `findMany` / `findManyKeyset` filter surface, applied identically to
   * both. Extracted so the two pagination strategies can never quietly diverge
   * on WHAT they filter, only on HOW they page.
   */
  private applyListFilters(
    qb: ReturnType<Repository<InvoiceRecordOrmEntity>['createQueryBuilder']>,
    filter: InvoiceRecordFilters,
  ): void {
    if (filter.status !== undefined) {
      qb.andWhere('inv.status = :status', { status: filter.status });
    }
    if (filter.connectionId !== undefined) {
      qb.andWhere('inv.connectionId = :connectionId', { connectionId: filter.connectionId });
    }
    if (filter.regulatoryStatus !== undefined) {
      qb.andWhere('inv.regulatoryStatus = :regulatoryStatus', {
        regulatoryStatus: filter.regulatoryStatus,
      });
    }
    if (filter.issuedFrom !== undefined) {
      qb.andWhere('inv.issuedAt >= :issuedFrom', { issuedFrom: filter.issuedFrom });
    }
    if (filter.issuedTo !== undefined) {
      qb.andWhere('inv.issuedAt <= :issuedTo', { issuedTo: filter.issuedTo });
    }
    if (filter.taxId !== undefined) {
      qb.andWhere('inv.hasBuyerTaxId = :hasBuyerTaxId', {
        hasBuyerTaxId: filter.taxId === 'with',
      });
    }
    if (filter.search !== undefined && filter.search.trim().length > 0) {
      qb.andWhere(
        '(inv.orderId ILIKE :search OR inv.providerInvoiceNumber ILIKE :search OR inv.clearanceReference ILIKE :search)',
        { search: `%${filter.search.trim()}%` },
      );
    }
  }

  /**
   * Read-only AC-6 list (#1119). One `andWhere` per PRESENT filter only —
   * absent filters never constrain the query. The `issuedFrom`/`issuedTo`
   * bounds are inclusive and apply to `inv.issuedAt`. Ordered newest-first by
   * `createdAt` so the page is stable; `skip`/`take` carry the window.
   */
  async findMany(
    filter: InvoiceRecordFilters,
    pagination: InvoiceRecordPagination,
  ): Promise<PaginatedInvoiceRecords> {
    const qb = this.repository.createQueryBuilder('inv');
    this.applyListFilters(qb, filter);
    qb.orderBy('inv.createdAt', 'DESC').skip(pagination.offset).take(pagination.limit);

    const [entities, total] = await qb.getManyAndCount();
    return { items: entities.map((entity) => this.toDomain(entity)), total };
  }

  /**
   * Cross-order operational list (#3306) - SAME filters as {@link findMany},
   * keyset-paginated on `(createdAt, id)` rather than `OFFSET`. See the port
   * docblock for why the two pagination strategies must not be conflated.
   *
   * Row-value keyset comparison at millisecond resolution - the same trick
   * `findIssuedNonTerminal` uses (the column is Postgres `timestamptz`,
   * microsecond precision; the cursor's `createdAt` round-trips through a JS
   * `Date`, millisecond precision).
   */
  async findManyKeyset(
    filter: InvoiceRecordFilters,
    opts: { limit: number; cursor?: InvoiceRecordKeysetCursor },
  ): Promise<InvoiceRecordKeysetPage> {
    const CREATED_AT_MS = "date_trunc('milliseconds', inv.\"createdAt\")";
    const qb = this.repository.createQueryBuilder('inv');
    this.applyListFilters(qb, filter);
    if (opts.cursor) {
      // DESC walk (newest first): the next page is every row STRICTLY BEFORE
      // the cursor in (createdAt, id).
      qb.andWhere(`(${CREATED_AT_MS}, inv.id) < (:cursorCreatedAt, :cursorId)`, {
        cursorCreatedAt: opts.cursor.createdAt,
        cursorId: opts.cursor.id,
      });
    }

    const entities = await qb
      .orderBy(CREATED_AT_MS, 'DESC')
      .addOrderBy('inv.id', 'DESC')
      .take(opts.limit)
      .getMany();

    const items = entities.map((entity) => this.toDomain(entity));
    const last = entities.at(-1);
    // A full page MAY have more rows behind it; a short page cannot. Never a
    // guess either way.
    const nextCursor =
      last && entities.length === opts.limit
        ? { createdAt: last.createdAt, id: last.id }
        : null;
    return { items, nextCursor };
  }

  async findIssuedNonTerminal(
    connectionId: string,
    opts: { limit: number; cursor?: { updatedAt: Date; id: string } },
  ): Promise<{ items: InvoiceRecord[]; total: number }> {
    // Selection predicate (single source of truth in `TerminalRegulatoryStatusValues`,
    // mirrored by the `IDX_invoice_records_reconcile` partial index):
    //   status = 'issued' AND regulatoryStatus NOT IN (TerminalRegulatoryStatusValues)
    // Connection-scoped, ordered `updatedAt ASC, id ASC` (oldest-first, with a
    // fully deterministic `id` tie-break), capped at `opts.limit`. When a cursor
    // is supplied the page is the rows strictly AFTER it in `(updatedAt, id)`
    // order — KEYSET paging that lets the service walk the WHOLE non-terminal
    // frontier within one run even when the oldest rows never bump `updatedAt`
    // (#1121 plan decision #5, revised on #1206).
    //
    // Precision note: the column is Postgres `timestamp` (microsecond precision)
    // but the cursor `updatedAt` round-trips through a JS `Date` (millisecond
    // precision). Comparing/ordering on the raw column would let the cursor row's
    // truncated-millisecond value stay strictly less than its own microsecond
    // value, re-selecting the same row forever (the walk stalls on row 1). We
    // therefore truncate `updatedAt` to milliseconds on BOTH the keyset
    // comparison and the ORDER BY so the column's resolution matches the cursor's
    // — the `id` tie-break still yields a fully deterministic total order.
    const UPDATED_AT_MS = "date_trunc('milliseconds', record.updatedAt)";
    const baseWhere = (qb: ReturnType<typeof this.repository.createQueryBuilder>) =>
      qb
        .where('record.connectionId = :connectionId', { connectionId })
        .andWhere('record.status = :status', { status: 'issued' })
        .andWhere('record.regulatoryStatus NOT IN (:...terminal)', {
          terminal: [...TerminalRegulatoryStatusValues],
        })
        // #1585 I5: `pending-submission` is deliberately non-terminal AND its
        // offline rows are `status='issued'`, so they would otherwise be selected
        // here and `getClearanceStatus` would throw every tick (their
        // `providerInvoiceId` is null until a resubmit lands). Leave offline rows
        // to the offline-resubmit sweep alone; the reconcile poller ignores them.
        .andWhere('record.regulatoryStatus != :pendingSubmission', {
          pendingSubmission: 'pending-submission',
        });

    const pageQb = baseWhere(this.repository.createQueryBuilder('record'));
    if (opts.cursor) {
      // Row-value keyset comparison at millisecond resolution:
      // (trunc(updatedAt), id) > (cursor.updatedAt, cursor.id).
      pageQb.andWhere(
        `(${UPDATED_AT_MS}, record.id) > (:cursorUpdatedAt, :cursorId)`,
        { cursorUpdatedAt: opts.cursor.updatedAt, cursorId: opts.cursor.id },
      );
    }
    const entities = await pageQb
      .orderBy(UPDATED_AT_MS, 'ASC')
      .addOrderBy('record.id', 'ASC')
      .take(opts.limit)
      .getMany();

    // `total` is the FULL non-terminal count — coverage logging only, captured by
    // the service on page 1. Computed ONLY on page 1 (no cursor) so the O(n) count
    // does not re-run on every keyset page (#1585 perf).
    const total = opts.cursor
      ? 0
      : await baseWhere(this.repository.createQueryBuilder('record')).getCount();

    return { items: entities.map((e) => this.toDomain(e)), total };
  }

  async findPendingSubmission(
    connectionId: string,
    opts: { limit: number; cursor?: { updatedAt: Date; id: string }; olderThan?: Date },
  ): Promise<{ items: InvoiceRecord[]; total: number }> {
    // Selection predicate (mirrored by the `IDX_invoice_records_pending_submission`
    // partial index): regulatoryStatus = 'pending-submission'. Connection-scoped,
    // ordered `updatedAt ASC, id ASC` (oldest-first, deterministic `id` tie-break),
    // capped at `opts.limit`. When a cursor is supplied the page is the rows
    // strictly AFTER it in `(updatedAt, id)` order - KEYSET paging that lets the
    // offline-resubmit sweep walk the WHOLE pending frontier within one run even
    // when the oldest rows never bump `updatedAt` (#1702).
    //
    // Precision note: the same millisecond-truncation trick as
    // `findIssuedNonTerminal` - the column is Postgres `timestamp` (microsecond
    // precision) while the cursor `updatedAt` round-trips through a JS `Date`
    // (millisecond precision). Truncate `updatedAt` to milliseconds on BOTH the
    // keyset comparison and the ORDER BY so the resolutions match and the walk
    // cannot stall by re-selecting the cursor row forever.
    const UPDATED_AT_MS = "date_trunc('milliseconds', record.updatedAt)";
    const baseWhere = (qb: ReturnType<typeof this.repository.createQueryBuilder>) => {
      qb
        .where('record.connectionId = :connectionId', { connectionId })
        .andWhere('record.regulatoryStatus = :pending', { pending: 'pending-submission' });
      // Settling margin (#1585 B1): exclude rows touched more recently than
      // `olderThan` so a landed-but-unindexed document has time to surface before
      // the sweep trusts a `null` locate as a genuine non-receipt.
      if (opts.olderThan) {
        qb.andWhere('record.updatedAt <= :olderThan', { olderThan: opts.olderThan });
      }
      return qb;
    };

    const pageQb = baseWhere(this.repository.createQueryBuilder('record'));
    if (opts.cursor) {
      pageQb.andWhere(
        `(${UPDATED_AT_MS}, record.id) > (:cursorUpdatedAt, :cursorId)`,
        { cursorUpdatedAt: opts.cursor.updatedAt, cursorId: opts.cursor.id },
      );
    }
    const entities = await pageQb
      .orderBy(UPDATED_AT_MS, 'ASC')
      .addOrderBy('record.id', 'ASC')
      .take(opts.limit)
      .getMany();

    // `total` is the FULL pending-submission count - coverage logging only,
    // captured by the sweep on page 1. Computed ONLY on page 1 (no cursor) so the
    // O(n) count does not re-run on every keyset page (#1585 perf).
    const total = opts.cursor
      ? 0
      : await baseWhere(this.repository.createQueryBuilder('record')).getCount();

    return { items: entities.map((e) => this.toDomain(e)), total };
  }

  async findResolvableInDoubt(connectionId: string, limit: number): Promise<InvoiceRecord[]> {
    const entities = await this.repository
      .createQueryBuilder('record')
      .where('record.connectionId = :connectionId', { connectionId })
      .andWhere(`record.status = 'failed'`)
      .andWhere(`record.failureMode = 'in-doubt'`)
      .andWhere('record.providerTaskRef IS NOT NULL')
      .orderBy('record.updatedAt', 'ASC')
      .addOrderBy('record.id', 'ASC')
      .take(limit)
      .getMany();
    return entities.map((entity) => this.toDomain(entity));
  }

  async findStuckPending(
    connectionId: string,
    opts: { olderThan: Date; limit: number; cursor?: { updatedAt: Date; id: string } },
  ): Promise<{ items: InvoiceRecord[]; total: number }> {
    // Selection predicate (#1703): a row stuck mid-issuance, connection-scoped -
    //   status = 'pending'  AND updatedAt   <= olderThan      (never claimed / advanced), OR
    //   status = 'issuing'  AND leaseExpiresAt <= olderThan   (crashed attempt, lease lapsed).
    // Both arms are gated by `olderThan` (now - safety margin) so a legitimately
    // in-flight attempt whose lease is about to be re-claimed is never swept.
    // An `issuing` row with a NULL lease is excluded (it cannot be a lapsed claim).
    // Ordered `updatedAt ASC, id ASC` (oldest-first, deterministic tie-break),
    // capped at `opts.limit`, KEYSET-paged after `opts.cursor`. `pending` /
    // `issuing` are transient states, so the plain `(status)` index suffices - no
    // dedicated partial index (#1703).
    //
    // Precision note: the same millisecond-truncation trick as
    // `findPendingSubmission` - truncate `updatedAt` to milliseconds on BOTH the
    // keyset comparison and the ORDER BY so the Postgres `timestamp` (microsecond)
    // column resolution matches the cursor's JS `Date` (millisecond) resolution
    // and the walk cannot stall by re-selecting the cursor row forever.
    const UPDATED_AT_MS = "date_trunc('milliseconds', record.updatedAt)";
    const baseWhere = (qb: ReturnType<typeof this.repository.createQueryBuilder>) =>
      qb.where('record.connectionId = :connectionId', { connectionId }).andWhere(
        `(
          (record.status = 'pending' AND record.updatedAt <= :olderThan)
          OR (record.status = 'issuing' AND record.leaseExpiresAt IS NOT NULL AND record.leaseExpiresAt <= :olderThan)
        )`,
        { olderThan: opts.olderThan },
      );

    const pageQb = baseWhere(this.repository.createQueryBuilder('record'));
    if (opts.cursor) {
      pageQb.andWhere(`(${UPDATED_AT_MS}, record.id) > (:cursorUpdatedAt, :cursorId)`, {
        cursorUpdatedAt: opts.cursor.updatedAt,
        cursorId: opts.cursor.id,
      });
    }
    const entities = await pageQb
      .orderBy(UPDATED_AT_MS, 'ASC')
      .addOrderBy('record.id', 'ASC')
      .take(opts.limit)
      .getMany();

    // `total` is the FULL stuck count - coverage logging only, captured by the
    // sweep on page 1. Computed ONLY on page 1 (no cursor) so the O(n) count does
    // not re-run on every keyset page (#1585 perf).
    const total = opts.cursor
      ? 0
      : await baseWhere(this.repository.createQueryBuilder('record')).getCount();

    return { items: entities.map((e) => this.toDomain(e)), total };
  }

  private buildOrmEntity(input: CreateInvoiceRecordInput): InvoiceRecordOrmEntity {
    const entity = new InvoiceRecordOrmEntity();
    entity.connectionId = input.connectionId;
    entity.orderId = input.orderId;
    entity.providerType = input.providerType;
    entity.documentType = input.documentType;
    entity.status = input.status;
    entity.idempotencyKey = input.idempotencyKey;
    entity.providerInvoiceId = input.providerInvoiceId ?? null;
    entity.providerInvoiceNumber = input.providerInvoiceNumber ?? null;
    entity.regulatoryStatus = input.regulatoryStatus ?? 'not-applicable';
    entity.clearanceReference = input.clearanceReference ?? null;
    entity.paymentStatus = input.paymentStatus ?? 'unknown';
    entity.pdfUrl = input.pdfUrl ?? null;
    entity.issuedAt = input.issuedAt ?? null;
    entity.errorMessage = input.errorMessage ?? null;
    entity.failureMode = input.failureMode ?? null;
    entity.failureCode = input.failureCode ?? null;
    entity.failureReason = input.failureReason ?? null;
    // A freshly-created `pending` row holds no in-flight lease (#1200).
    entity.leaseExpiresAt = null;
    entity.hasBuyerTaxId = input.hasBuyerTaxId ?? false;
    // `?? null` rather than a falsy coalesce: `''` is the asserted-none state
    // and must survive as itself (#3188).
    entity.buyerTaxId = input.buyerTaxId ?? null;
    entity.documentContent = input.documentContent ?? null;
    entity.sourceDocument = input.sourceDocument ?? null;
    entity.issuedLineSnapshot = input.issuedLineSnapshot ?? null;
    entity.attempt = input.attempt ?? 0;
    entity.previousAttemptId = input.previousAttemptId ?? null;
    return entity;
  }

  private toDomain(entity: InvoiceRecordOrmEntity): InvoiceRecord {
    return new InvoiceRecord(
      entity.id,
      entity.connectionId,
      entity.orderId,
      entity.providerType,
      entity.documentType,
      entity.status,
      entity.providerInvoiceId,
      entity.providerInvoiceNumber,
      entity.regulatoryStatus,
      entity.clearanceReference,
      entity.idempotencyKey,
      entity.pdfUrl,
      entity.issuedAt,
      entity.errorMessage,
      entity.createdAt,
      entity.updatedAt,
      entity.failureMode,
      entity.failureCode,
      entity.failureReason,
      entity.leaseExpiresAt,
      entity.hasBuyerTaxId,
      entity.documentContent,
      entity.sourceDocument,
      entity.issuedLineSnapshot,
      entity.paymentStatus,
      entity.numberingSeriesId,
      entity.documentNumber,
      entity.allocatedSeq,
      entity.buyerTaxId,
      entity.unlinkedCatalogueLines,
      entity.warehouseReleaseOutcome,
      entity.warehouseReleaseNumber,
      entity.clearanceDetail,
      entity.sourceDocumentHash,
      entity.attempt ?? 0,
      entity.previousAttemptId ?? null,
      entity.providerTaskRef ?? null,
    );
  }
}

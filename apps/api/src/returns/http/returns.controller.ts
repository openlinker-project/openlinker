/**
 * Returns Controller
 *
 * The operator's READ surface over the return aggregate (#2334): the paged list
 * with its filter-chip counts, the per-return detail, and the one deployment
 * fact an empty list needs in order to say something true.
 *
 * Deliberately separate from `ReturnActionsController` (#2333) even though both
 * mount `returns`. They have different auth postures — the decline write is
 * `@Roles('admin', 'operator')`, these reads are not — and a single controller
 * holding both makes that decoration a per-method detail an eye can skip, which
 * is the wrong failure direction for the only return write OpenLinker performs.
 * They also inject different services, so merging would give every read request
 * a decline-service dependency it never uses. Nest composes the two into one
 * `returns` resource and one Swagger tag regardless.
 *
 * Guards are GLOBAL (`auth.module` `APP_GUARD` = `JwtAuthGuard` then
 * `RolesGuard`), so every route here is authenticated. Since #2079 the reads
 * carry `@AnyRole()` rather than nothing — the guard denies an undecorated
 * route. No `returns:*`
 * permission value is introduced (adjudicated on #2336).
 *
 * `ReturnNotFoundError` is thrown as the DOMAIN error and mapped to 404 by the
 * global `ReturnsExceptionFilter` — never as a Nest `NotFoundException`, which
 * would give one state two spellings and let a second caller of the same
 * service answer 500 for what this one explains.
 *
 * @module apps/api/src/returns/http
 */
import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  ORDER_CHANGE_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  type IOrderChangeService,
  ORDER_REFUND_SERVICE_TOKEN,
  type IOrderRecordService,
  type IOrderRefundService,
  type OrderItem,
} from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { grossUnitPrice, orderTaxIsZero, returnableOrderLines } from './return-line-price';
import {
  RETURN_CUSTODY_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  ReturnNotFoundError,
  type IReturnCustodyService,
  type IReturnsService,
  type ReturnBucketCounts,
  type ReturnLine,
  type ReturnListFilter,
  type ReturnRecord,
  type ReturnRestockTarget,
} from '@openlinker/core/returns';
import { ListReturnsQueryDto } from '../dto/list-returns-query.dto';
import { ReturnLookupMatchDto, ReturnLookupQueryDto } from '../dto/return-photo.dto';
import type {
  ReturnDeclineNoteDto,
  ReturnLineResponseDto,
  ReturnCountersDto,
  ReturnListItemResponseDto,
  ReturnRestockTargetDto,
  ReturnRestockBlockDto,
  ReturnRestockAttestationDto,
  ReturnRefundDto,
  ReturnComplaintDto,
  ReturnListSummaryDto,
} from '../dto/return-response.dto';
import {
  PaginatedReturnsResponseDto,
  ReturnIngestionAvailabilityResponseDto,
  ReturnResponseDto,
  ReturnTimelineResponseDto,
} from '../dto/return-response.dto';
import { AnyRole } from '../../auth/decorators/any-role.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';

/** Kept in step with the `default:` values `ListReturnsQueryDto` documents. */
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_PAGE_OFFSET = 0;
/** A return of goods is refunded within 14 days of the goods coming back (consumer rights). */
const REFUND_DAYS = 14;
/** Orders a free-text search reads to match a buyer; more than this is not a search worth listing. */
const SEARCH_ORDERS_LIMIT = 100;

@ApiBearerAuth()
@ApiTags('returns')
@Controller('returns')
export class ReturnsController {
  constructor(
    @Inject(RETURNS_SERVICE_TOKEN)
    private readonly returnsService: IReturnsService,
    @Inject(RETURN_CUSTODY_SERVICE_TOKEN)
    private readonly custody: IReturnCustodyService,
    @Inject(ORDER_REFUND_SERVICE_TOKEN)
    private readonly refunds: IOrderRefundService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(ORDER_CHANGE_SERVICE_TOKEN)
    private readonly orderChanges: IOrderChangeService
  ) {}

  @AnyRole()
  @Get()
  @ApiOperation({
    summary: 'List returns',
    description:
      'Paged, newest first. Filterable by source connection, attribution bucket and creation date range. ' +
      'The `counts` aggregate is computed over the same filters with `bucket` REMOVED, so the filter chips ' +
      'always describe one scope; `total` is the bucket-APPLIED count this page paginates against.',
  })
  @ApiResponse({ status: 200, type: PaginatedReturnsResponseDto })
  async listReturns(
    @Query() query: ListReturnsQueryDto
  ): Promise<PaginatedReturnsResponseDto> {
    // The ONLY place the paging defaults are spelled. `ListReturnsQueryDto`
    // documents them for Swagger but does not initialise the fields, so there
    // is no second value here to drift from.
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const offset = query.offset ?? DEFAULT_PAGE_OFFSET;

    // The scope every chip is counted over: the caller's filters WITHOUT the
    // bucket they are currently looking at.
    const scope: ReturnListFilter = {
      sourceConnectionId: query.sourceConnectionId,
      salesSpaceId: query.salesSpaceId,
      // #2640 — part of the SCOPE, so all four count reads see it. An order's
      // panel that counted against every order's returns would report numbers
      // describing a scope the operator is not looking at.
      internalOrderId: query.internalOrderId,
      createdFrom: query.createdFrom === undefined ? undefined : new Date(query.createdFrom),
      createdTo: query.createdTo === undefined ? undefined : new Date(query.createdTo),
      // #2378 value filters. `openedAt` is the SOURCE's instant — deliberately
      // not `createdAt`, which is OL's ingestion clock.
      money: query.money,
      reason: query.reason,
      openedFrom: query.openedFrom === undefined ? undefined : new Date(query.openedFrom),
      openedTo: query.openedTo === undefined ? undefined : new Date(query.openedTo),
      search: query.search,
      searchOrderIds: await this.ordersMatching(query.search),
    };

    // Two count sets, two scopes, and getting this backwards is the single
    // easiest defect in the slice — it is invisible until an operator clicks a
    // chip. The rule (`ReturnBucketCounts` / `ReturnStageCounts`): the count for
    // the dimension you are NOT looking at stays truthful.
    //
    //   bucket counts -> `bucket` removed, `stage` APPLIED
    //   stage  counts -> `stage` removed, `bucket` APPLIED
    //
    // `countReturnsByStage` additionally strips `stage` itself, so the rule
    // survives a caller that forgets it.
    //   bucket counts  -> `bucket` removed, every other filter applied
    //   stage counts   -> `stage` removed, every other filter applied
    //   segment counts -> `segment` removed, every other filter applied
    //
    // Written generically because this comment has been incomplete twice already.
    // Each count reader additionally strips its own dimension, so the rule
    // survives a caller that forgets it.
    const tab = query.tab;
    const [records, counts, stageCounts, segmentCounts, tabCounts] = await Promise.all([
      this.returnsService.listReturns(
        { ...scope, bucket: query.bucket, stage: query.stage, segment: query.segment, tab },
        limit,
        offset
      ),
      this.returnsService.countReturnsByBucket({
        ...scope,
        stage: query.stage,
        segment: query.segment,
        tab,
      }),
      this.returnsService.countReturnsByStage({
        ...scope,
        bucket: query.bucket,
        segment: query.segment,
        tab,
      }),
      this.returnsService.countReturnsBySegment({
        ...scope,
        bucket: query.bucket,
        stage: query.stage,
        tab,
      }),
      this.returnsService.countReturnsByTab({
        ...scope,
        bucket: query.bucket,
        stage: query.stage,
        segment: query.segment,
      }),
    ]);
    const summaries = await this.summarise(records);
    const withoutItemReturn = await this.returnsService.findConnectionsWithoutItemReturn(
      complaintConnections(records)
    );

    return {
      items: records.map((record) => ({
        ...this.toListItemDto(record, withoutItemReturn),
        summary: summaries.get(record.id),
      })),
      // DERIVED, never a third query. The partition is exhaustive, so the
      // bucket-applied total is already one of the counts — and deriving it is
      // what stops the pagination total and the chips drifting apart, which is
      // the same drift the single-scan aggregate exists to prevent one layer
      // down.
      // `counts` is already computed WITH `stage` applied, so this resolves the
      // total for (scope + stage + bucket) unchanged. Deliberately NOT a second
      // arm reading `stageCounts`: those have `stage` REMOVED, so picking from
      // them would report the stage-less total on a stage-filtered page.
      total: this.resolveScopedTotal(counts, query.bucket),
      limit,
      offset,
      counts,
      stageCounts,
      segmentCounts,
      tabCounts,
    };
  }

  /** The buyer's name and e-mail live on the order: its own search finds them (#4624 E7). */
  private async ordersMatching(search: string | undefined): Promise<string[] | undefined> {
    const text = search?.trim() ?? '';
    if (text === '') return undefined;
    const page = await this.orderRecords.findMany({ search: text }, { limit: SEARCH_ORDERS_LIMIT, offset: 0 });
    return page.items.map((o) => o.internalOrderId);
  }

  /**
   * One read each of lines, orders and products for the whole page (#4624 E7):
   * the row shows the first product, the amount, the buyer and the refund date.
   */
  private async summarise(records: ReturnRecord[]): Promise<Map<string, ReturnListSummaryDto>> {
    const lines = await this.returnsService.listLinesForReturns(records.map((r) => r.id));
    const orderIds = [...new Set(records.map((r) => r.internalOrderId).filter((id): id is string => id !== null))];
    const orderById = new Map(
      (orderIds.length > 0 ? await this.orderRecords.findByIds(orderIds) : []).map((o) => [o.internalOrderId, o])
    );
    const productIds = [
      ...new Set(
        records
          .map((r) => lines.get(r.id)?.[0]?.resolvedProductId ?? null)
          .filter((id): id is string => id !== null)
      ),
    ];
    const products = new Map((await this.products.getProductsByIds(productIds)).map((p) => [p.id, p]));

    return new Map(
      records.map((record): [string, ReturnListSummaryDto] => {
        const own = lines.get(record.id) ?? [];
        const order = record.internalOrderId === null ? null : orderById.get(record.internalOrderId) ?? null;
        const items = returnableOrderLines(order);
        const itemOf = (lineId: string | null): OrderItem | undefined =>
          lineId === null ? undefined : items.find((i) => i.id === lineId);
        const first = own[0];
        const firstItem = first ? itemOf(first.resolvedOrderLineId) : undefined;
        const taxZero = orderTaxIsZero(order);
        const prices = own.map((l) => {
          const unit = grossUnitPrice(itemOf(l.resolvedOrderLineId), order?.taxTreatment ?? null, taxZero);
          return unit === null ? null : unit * l.quantityAdvised;
        });
        const product = first?.resolvedProductId ? products.get(first.resolvedProductId) : undefined;
        const address = order?.orderSnapshot?.['shippingAddress'] as { firstName?: string; lastName?: string } | undefined;
        const buyer = [address?.firstName, address?.lastName].filter(Boolean).join(' ');
        const totals = order?.orderSnapshot?.['totals'] as { currency?: string } | undefined;
        const moneyMoved = own.some((l) => l.moneyState === 'refunded' || l.moneyState === 'triggered');
        const arrived = own
          .map((l) => l.receivedAt)
          .filter((d): d is Date => d !== null)
          .sort((a, b) => a.getTime() - b.getTime())[0];
        return [
          record.id,
          {
            number: record.sourceReference ?? record.externalReturnId ?? record.externalOrderId ?? record.id,
            product: first ? first.name ?? firstItem?.name ?? first.sku ?? null : null,
            more: Math.max(0, own.length - 1),
            imageUrl: product && (product.images?.length ?? 0) > 0 ? `/products/${product.id}/images/0` : null,
            amount: prices.length > 0 && prices.every((p) => p !== null)
              ? Math.round((prices as number[]).reduce((a, b) => a + b, 0) * 100) / 100
              : null,
            currency: totals?.currency ?? null,
            buyer: buyer === '' ? null : buyer,
            refundDueAt:
              record.kind !== 'complaint' && !moneyMoved && arrived
                ? new Date(arrived.getTime() + REFUND_DAYS * 86_400_000).toISOString()
                : null,
          },
        ];
      })
    );
  }

  @Roles('admin', 'operator', 'packer')
  @Get('lookup')
  @ApiOperation({
    summary: 'Find the returns a scanned parcel label names (#4624)',
    description:
      'Matches the OpenLinker return id, the source return id or reference number, a waybill in the ' +
      'stored source payload, a line SKU, or a barcode whose catalogue variant is still expected back. ' +
      'Declared before `:returnId` so the literal path is not swallowed.',
  })
  @ApiResponse({ status: 200, type: [ReturnLookupMatchDto] })
  async lookup(@Query() query: ReturnLookupQueryDto): Promise<ReturnLookupMatchDto[]> {
    return this.custody.lookupParcel(query.code);
  }

  @AnyRole()
  @Get('ingestion-availability')
  @ApiOperation({
    summary: 'Whether any connection can ingest returns',
    description:
      'Lets an empty returns list distinguish "you have no returns" from "nothing in this deployment is ' +
      'configured to fetch returns" — which look identical on screen and mean opposite things. Resolved ' +
      'from adapter MANIFESTS: no adapter is constructed, no credential resolved, no network touched. ' +
      'Fails loudly rather than reporting `configured: false`, because a registry failure is not evidence ' +
      'about the operator\'s configuration.',
  })
  @ApiResponse({ status: 200, type: ReturnIngestionAvailabilityResponseDto })
  async getIngestionAvailability(): Promise<ReturnIngestionAvailabilityResponseDto> {
    // Declared BEFORE `:returnId` on purpose: Nest matches in declaration
    // order, so a parameterised route above this one would swallow the literal
    // path and this endpoint would 404 for itself.
    const availability = await this.returnsService.getReturnIngestionAvailability();

    return {
      configured: availability.configured,
      connectionIds: availability.connectionIds,
    };
  }

  /**
   * The returns half of the ORDER-detail timeline (#2383).
   *
   * **Declared before `:returnId`** — Nest matches in declaration order, and a
   * literal segment placed after a parameter is unreachable.
   *
   * This is where the three sources meet. `ReturnsService` supplies the two the
   * returns context owns (custody acts, and the `opened` / `declined` header
   * columns); the refund entries are composed HERE, because `RefundRecord`
   * belongs to `orders` and `ReturnsModule` excludes `OrdersModule` on purpose
   * (`returns.module.ts` — it pulls in seven siblings that context has no
   * business carrying). This module already holds that edge (#2382), so
   * composing here costs no new coupling anywhere.
   */
  // NOT `@AnyRole()` (#2905 review). The entries carry a refund `amount` and
  // `currency`, and they are keyed on `internalOrderId` — which
  // `BenchWorkController.listBenchWork` hands a packer on every row, so the
  // read is walkable from the bench. Narrowed rather than stripped: the money
  // belongs on this timeline for the roles that own it, and the register
  // principle says exclude the audience, not the field.
  @Roles('admin', 'operator', 'viewer')
  @Get('events')
  @ApiOperation({
    summary: "One order's return activity, oldest first",
    description:
      'Feeds the order-detail timeline so an operator can see that a return happened, and what has ' +
      'been done about it, without leaving for /returns. Returns `[]` for an order with no returns.',
  })
  @ApiResponse({ status: 200, type: ReturnTimelineResponseDto })
  async listReturnEvents(
    @Query('internalOrderId') internalOrderId: string
  ): Promise<ReturnTimelineResponseDto> {
    const { entries: owned, returns } =
      await this.returnsService.listReturnEventsForOrder(internalOrderId);

    // Iterating the CONTEXTS, not the entries: a return that has produced no
    // entry of its own still gets its refund. That case is reachable —
    // `openedAt` is persisted as null when a source reports an unparseable
    // `createdAt` — and deriving the id set from `owned` would drop exactly it.
    const refundEntries = (
      await Promise.all(
        returns.map(async (context) => {
          const records = await this.refunds.getRefundsForReturn(context.returnId);
          return records.map((record) => ({
            id: `refund:${record.id}`,
            source: 'refund' as const,
            kind: 'refund_confirmed',
            occurredAt: record.recordedAt,
            returnId: context.returnId,
            // Taken from the context, never defaulted: a guessed `returnOrigin`
            // would claim a channel opened a return the operator authored.
            externalReturnId: context.externalReturnId,
            returnOrigin: context.returnOrigin,
            sourceConnectionName: context.sourceConnectionName,
            // `RefundRecord` carries no actor column (ADR-056). `executedBy`
            // answers WHAT moved the money, and is reported as itself rather
            // than dressed up as a person.
            actorUserId: null,
            quantity: null,
            restockState: null,
            disposition: null,
            refundExecutedBy: record.executedBy,
            amount: record.amount,
            currency: record.currency,
          }));
        })
      )
    ).flat();

    const entries = [...owned, ...refundEntries]
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
      .map((entry) => ({ ...entry, occurredAt: entry.occurredAt.toISOString() }));

    return { entries };
  }

  /**
   * The return-detail activity timeline (#2646).
   *
   * Declared before `:returnId` for the same reason its siblings are, though
   * this one is two segments deep and could not collide — the ordering is kept
   * so the file's rule stays uniform rather than a reader having to work out
   * per route whether it applies.
   *
   * NOT `@AnyRole()`, and NOT copied bare from `/returns/events`: the reasoning
   * has to travel with the decorator. These entries carry a refund `amount` and
   * `currency`, and a `packer` can obtain return ids from `GET /returns`, so the
   * route is walkable from the bench exactly as the order-scoped one is.
   * Narrowed rather than stripped — the money belongs on this timeline for the
   * roles that own it (#2905's register principle: exclude the audience, not
   * the field).
   *
   * **This does not close the wider hole**: `GET /returns/:returnId` is still
   * `@AnyRole()` and already returns `refunds[]` with amounts, so a packer
   * reaches the same money one route over. That is pre-existing and is not
   * fixed here.
   */
  @Roles('admin', 'operator', 'viewer')
  @Get(':returnId/events')
  @ApiOperation({
    summary: "One return's activity, oldest first",
    description:
      'Feeds the return-detail activity timeline. Works for an ORPHAN return (one OpenLinker could not ' +
      'attribute to an order), which is why it is keyed on the return rather than the order. Answers 404 ' +
      'for a return that does not exist — never an empty timeline, which would render a history for ' +
      'something that is not there.',
  })
  @ApiResponse({ status: 200, type: ReturnTimelineResponseDto })
  @ApiResponse({ status: 404, description: 'No such return' })
  async listReturnEventsForReturn(
    @Param('returnId') returnId: string
  ): Promise<ReturnTimelineResponseDto> {
    const { entries: owned, returns } =
      await this.returnsService.listReturnEventsForReturn(returnId);

    // Composed HERE for the reason the order-scoped read states: `RefundRecord`
    // belongs to `orders`, and `ReturnsModule` excludes `OrdersModule`. One
    // context (this read is a single return), so no fan-out.
    const context = returns[0];
    const refundEntries = (await this.refunds.getRefundsForReturn(returnId)).map((record) => ({
      id: `refund:${record.id}`,
      source: 'refund' as const,
      kind: 'refund_confirmed',
      occurredAt: record.recordedAt,
      returnId,
      // Taken from the context, never defaulted — a guessed `returnOrigin`
      // would claim a channel opened a return the operator authored.
      externalReturnId: context.externalReturnId,
      returnOrigin: context.returnOrigin,
      sourceConnectionName: context.sourceConnectionName,
      // `RefundRecord` carries no actor column (ADR-056).
      actorUserId: null,
      quantity: null,
      restockState: null,
      disposition: null,
      refundExecutedBy: record.executedBy,
      amount: record.amount,
      currency: record.currency,
    }));

    const entries = [...owned, ...refundEntries]
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
      .map((entry) => ({ ...entry, occurredAt: entry.occurredAt.toISOString() }));

    return { entries };
  }

  @AnyRole()
  @Get(':returnId')
  @ApiOperation({
    summary: 'Get one return with its lines',
    description:
      "Includes the source's own `rawStatus` verbatim — render it attributed to the source, never " +
      're-labelled into OpenLinker vocabulary — and `declineAvailability`, so the decline action can be ' +
      'disabled with a stated reason rather than silently missing.',
  })
  @ApiResponse({ status: 200, type: ReturnResponseDto })
  @ApiResponse({ status: 404, description: 'No such return' })
  async getReturn(@Param('returnId') returnId: string): Promise<ReturnResponseDto> {
    const record = await this.returnsService.getReturn(returnId);

    if (record === null) {
      throw new ReturnNotFoundError(returnId);
    }

    const declineAvailability = await this.returnsService.getDeclineAvailability(record);
    const authorizeAvailability = await this.returnsService.getAuthorizeAvailability(record);
    const commissionClaimSupported = await this.returnsService.isCommissionClaimSupported(record);
    const refundPaymentSupported = await this.returnsService.isRefundPaymentReadable(record);
    // The custody reads the detail renders, fanned out together with the
    // per-line restock targets (#3498 review — `getRestockTarget` now takes a
    // `lineId`, so it is one call per line rather than one for the whole
    // return, both because a return-level answer could not resolve a
    // per-line owner and because two lines can legitimately restock into two
    // different connections). All independent, so serialising them would add
    // round trips to a page load for no ordering guarantee.
    const [restockTargetsByLine, restockBlocks, restockAttestations, refunds] = await Promise.all([
      Promise.all(
        record.lines.map(
          async (line) => [line.id, await this.custody.getRestockTarget(line.id)] as const
        )
      ),
      this.custody.listOutstandingRestockBlocks(returnId),
      this.custody.listRestockAttestations(returnId),
      // BY RETURN, never by order: an orphan has no order id to filter by, and
      // an order carrying two returns would cross-attribute each panel with the
      // other's refunds.
      this.refunds.getRefundsForReturn(returnId),
    ]);

    // The order's currency, so the form can lock its input to a real value.
    // `null` on an orphan, which has no order — and the panel must then refuse
    // rather than accept a typed currency, because nothing downstream checks it.
    const orderRecord =
      record.internalOrderId === null
        ? null
        : await this.orderRecords.getOrderRecord(record.internalOrderId);

    return {
      ...this.toListItemDto(
        record,
        await this.returnsService.findConnectionsWithoutItemReturn(complaintConnections([record]))
      ),
      decline: await this.declineNote(record),
      lines: record.lines.map((line) => this.toLineDto(line)),
      declineAvailability,
      authorizeAvailability,
      commissionClaimSupported,
      refundPaymentSupported,
      restockTargets: Object.fromEntries(
        restockTargetsByLine.map(
          ([lineId, target]) => [lineId, ReturnsController.toRestockTargetDto(target)] as const
        )
      ),
      // Disjoint by construction — attesting flips an act out of the blocked
      // set — so a line can appear in at most one of these at a time.
      restockBlocks: restockBlocks.map(
        (block): ReturnRestockBlockDto => ({
          eventId: block.eventId,
          returnLineId: block.returnLineId,
          quantity: block.quantity,
          sku: block.sku,
          reason: block.reason,
          detail: block.detail,
          connectionId: block.connectionId,
          connectionName: block.connectionName,
          state: block.state,
        })
      ),
      refunds: refunds.map(
        (refund): ReturnRefundDto => ({
          id: refund.id,
          amount: refund.amount,
          currency: refund.currency,
          reason: refund.reason,
          note: refund.note,
          recordedAt: refund.recordedAt.toISOString(),
          executedBy: refund.executedBy,
        })
      ),
      // An order still awaiting product mapping has no denormalized currency
      // yet; the channel's own totals carry it, and refunding must not wait
      // for the mapping (#4624 E2).
      orderCurrency: orderRecord?.currency ?? orderRecord?.nativeTotals?.currency ?? null,
      restockAttestations: restockAttestations.map(
        (attestation): ReturnRestockAttestationDto => ({
          eventId: attestation.eventId,
          returnLineId: attestation.returnLineId,
          quantity: attestation.quantity,
          actorUserId: attestation.actorUserId,
          occurredAt: attestation.occurredAt.toISOString(),
          note: attestation.note,
        })
      ),
    };
  }

  /**
   * Flatten the domain union onto the wire.
   *
   * Every arm-specific field is independently nullable and `null` means *not
   * reported for this status*, never a value — the same rule the commercial
   * snapshot (#2024) holds to. A client branches on `status`, never on the
   * presence of a name.
   */
  private static toRestockTargetDto(target: ReturnRestockTarget): ReturnRestockTargetDto {
    return {
      status: target.status,
      connectionId: target.status === 'resolved' ? target.connectionId : null,
      connectionName: target.status === 'resolved' ? target.connectionName : null,
      candidateCount:
        target.status === 'ambiguous-inventory-master'
          ? target.candidateCount
          : target.status === 'ambiguous-owner'
            ? target.ownerCount
            : null,
      sourceRestocksOnReturn: target.status === 'resolved' && target.sourceRestocksOnReturn,
    };
  }

  /**
   * Which count this request's page paginates against.
   *
   * With no bucket the scope IS the whole set; with one, the partition already
   * holds that side's count.
   */
  private resolveScopedTotal(
    counts: ReturnBucketCounts,
    bucket: ReturnListFilter['bucket']
  ): number {
    if (bucket === 'orphan') return counts.orphan;
    if (bucket === 'attributed') return counts.attributed;
    return counts.total;
  }

  /**
   * The header allowlist. `rawPayload` is absent and must stay absent — see the
   * DTO module docblock.
   *
   * `bucket` comes from `record.isOrphan()`, the entity's single definition of
   * orphan; spelling `internalOrderId === null` here would be the second one.
   */
  /**
   * The refusal OpenLinker sent for this return, as recorded on its decline
   * request (#4624): reason code, reason and the message to the buyer. Only a
   * request the channel accepted counts; a refused or abandoned one sent nothing
   * the buyer saw.
   */
  private async declineNote(record: ReturnRecord): Promise<ReturnDeclineNoteDto | null> {
    if (record.declinedAt === null || record.internalOrderId === null) return null;
    const change = await this.orderChanges.findLatestByTarget(record.internalOrderId, record.id, 'return.decline');
    if (change === null || change.status !== 'confirmed' || change.payload === null) return null;
    const { reasonCode, reason, comment } = change.payload;
    if (typeof reasonCode !== 'string') return null;
    return {
      reasonCode,
      reason: typeof reason === 'string' ? reason : null,
      comment: typeof comment === 'string' && comment.trim() !== '' ? comment : null,
    };
  }

  private toListItemDto(
    record: ReturnRecord,
    withoutItemReturn: ReadonlySet<string>
  ): ReturnListItemResponseDto {
    return {
      id: record.id,
      sourceConnectionId: record.sourceConnectionId,
      externalReturnId: record.externalReturnId,
      internalOrderId: record.internalOrderId,
      externalOrderId: record.externalOrderId,
      origin: record.origin,
      bucket: record.isOrphan() ? 'orphan' : 'attributed',
      rawStatus: record.rawStatus,
      openedAt: this.toIso(record.openedAt),
      authorizedAt: this.toIso(record.authorizedAt),
      declinedAt: this.toIso(record.declinedAt),
      closedAt: this.toIso(record.closedAt),
      sourceCancelledAt: this.toIso(record.sourceCancelledSeenAt ?? null),
      kind: record.kind ?? 'return',
      complaint: toComplaintDto(record, withoutItemReturn),
      exchange: record.exchange
        ? {
            connectionId: record.exchange.connectionId,
            externalOrderId: record.exchange.externalOrderId,
            requestedAt: record.exchange.requestedAt.toISOString(),
            createdAt: record.exchange.createdAt?.toISOString() ?? null,
          }
        : null,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      counters: this.toCountersDto(record),
      // Passed through verbatim, including `null`. Defaulting to `false` here
      // would turn "this read did not report it" into "your stock is fine".
      restockBlocked: record.restockBlocked,
    };
  }

  /**
   * The counter rollup, from whichever source this read actually has (#2377).
   *
   * `ReturnRecord.counters` is `null` on the DETAIL read — that read carries
   * real `lines`, so it folds them here rather than being handed an aggregate it
   * did not need. The LIST read carries the SQL aggregate and no lines. Both
   * paths must produce the same six numbers, because both feed the same
   * `deriveReturnStage` in the browser and a stage that changed when an operator
   * opened a row would be worse than no stage at all.
   *
   * `null` is never read as zeroes: the fallback folds lines, and a return with
   * neither is genuinely zero.
   */
  private toCountersDto(record: ReturnRecord): ReturnCountersDto {
    if (record.counters !== null) {
      return record.counters;
    }

    return record.lines.reduce<ReturnCountersDto>(
      (acc, line) => {
        const writtenOff = line.custodyState === 'not_returned';
        return {
          lineCount: acc.lineCount + 1,
          notReturnedLineCount: acc.notReturnedLineCount + (writtenOff ? 1 : 0),
          quantityAdvised: acc.quantityAdvised + line.quantityAdvised,
          notReturnedQuantityAdvised:
            acc.notReturnedQuantityAdvised + (writtenOff ? line.quantityAdvised : 0),
          quantityReceived: acc.quantityReceived + line.quantityReceived,
          quantityRestocked: acc.quantityRestocked + line.quantityRestocked,
          quantityScrapped: acc.quantityScrapped + line.quantityScrapped,
        };
      },
      {
        lineCount: 0,
        notReturnedLineCount: 0,
        quantityAdvised: 0,
        notReturnedQuantityAdvised: 0,
        quantityReceived: 0,
        quantityRestocked: 0,
        quantityScrapped: 0,
      }
    );
  }

  private toLineDto(line: ReturnLine): ReturnLineResponseDto {
    return {
      id: line.id,
      lineIndex: line.lineIndex,
      externalLineId: line.externalLineId,
      resolvedOrderLineId: line.resolvedOrderLineId,
      offerId: line.offerId,
      sku: line.sku,
      name: line.name,
      reason: line.reason,
      quantityAdvised: line.quantityAdvised,
      quantityReceived: line.quantityReceived,
      quantityRestocked: line.quantityRestocked,
      quantityScrapped: line.quantityScrapped,
      custodyState: line.custodyState,
      moneyState: line.moneyState,
      disposition: line.disposition,
      receivedAt: this.toIso(line.receivedAt),
      disposedAt: this.toIso(line.disposedAt),
      note: line.note,
      sourceReasonCode: line.sourceReasonCode,
      sourceReasonLabel: line.sourceReasonLabel,
      condition: line.condition ?? null,
      setAsideReason: line.setAsideReason ?? null,
      quantitySetAside: line.quantitySetAside ?? 0,
      commissionClaimId: line.commissionClaimId ?? null,
      commissionClaimStatus: line.commissionClaimStatus ?? null,
      commissionClaimedAt: this.toIso(line.commissionClaimedAt ?? null),
    };
  }

  /** A null date stays null — never an empty string, never a substituted now. */
  private toIso(value: Date | null): string | null {
    return value === null ? null : value.toISOString();
  }
}

/** The connections whose manifest matters: only a complaint can carry the question. */
export function complaintConnections(records: readonly ReturnRecord[]): string[] {
  return records.filter((record) => record.complaint).map((record) => record.sourceConnectionId);
}

/** A complaint's state for the API (#4624 E4); null on a plain return. */
export function toComplaintDto(
  record: ReturnRecord,
  withoutItemReturn: ReadonlySet<string>
): ReturnComplaintDto | null {
  const c = record.complaint;
  if (!c) return null;
  const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());
  return {
    deadlineAt: iso(c.deadlineAt),
    deadlineEffect: c.deadlineEffect,
    customerWants: c.customerWants,
    asksItemReturn:
      record.origin === 'source_ingested' && !withoutItemReturn.has(record.sourceConnectionId),
    itemReturn: c.itemReturn,
    itemReturnAt: iso(c.itemReturnAt),
    decision: c.decision,
    decisionAt: iso(c.decisionAt),
    decisionMessage: c.decisionMessage,
  };

}

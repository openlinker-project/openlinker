/**
 * Return Writes Controller (#2376, `W2-39`)
 *
 * Every Wave-2 returns write that is not the one #2333 already shipped: the
 * three per-line custody acts, authorize, match-to-order, the operator-authored
 * record, the refund confirmation, and the credit-note proposal pair.
 *
 * A sibling of `ReturnActionsController` rather than an extension of it, for the
 * reason that file's own docblock gives for existing separately from the read
 * controller: `decline` is the one write that crosses an ADAPTER boundary and
 * asks a source for something, and keeping it in its own file keeps that
 * distinction legible. Both mount the same `returns` prefix and Nest composes
 * them into one resource.
 *
 * ## What is deliberately NOT here
 *
 * `POST /returns/:id/commission-refund/claim`. There is no service to call —
 * `W2-37` (#2379) has not landed, and SPIKE-2375 leaves the shape undecided
 * (a real Allegro write, or a deep link plus an operator attestation). Shipping
 * a 501 placeholder would advertise a capability OpenLinker does not have;
 * inventing an attestation contract here would decide, at the HTTP layer, a
 * question the spike exists to answer.
 *
 * ## Three rules every route here follows
 *
 * 1. **The actor comes from the verified token**, never the body — a
 *    body-supplied `actorUserId` would let a caller attribute their own act to
 *    someone else in the audit trail these records exist to be.
 * 2. **Domain refusals are not caught here.** `ReturnsExceptionFilter` maps all
 *    fourteen globally, so a second caller of the same service cannot answer
 *    differently. The one local catch is `DuplicateRefundRecordException`, which
 *    belongs to `orders` and which that filter therefore cannot see.
 * 3. **A blocked restock is a 2xx.** The disposition succeeded and is recorded;
 *    only the inventory-master write failed.
 * 4. **A nested route VERIFIES its nesting.** The custody service keys on the
 *    globally-unique `lineId` alone, so `:returnId` is not needed to perform the
 *    write — which is exactly why it must be checked. Left unverified, a URL
 *    naming the wrong return would succeed against a line belonging to another
 *    one, and anything correlating an audit trail on the path would record the
 *    wrong parent. `assertLineBelongsToReturn` costs one read and makes the URL
 *    true.
 *
 * @module apps/api/src/returns/http
 */
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  buildObservedRefundIdempotencyKey,
  DuplicateRefundRecordException,
  ORDER_RECORD_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  RefundAmountPrecisionException,
  RefundCeilingExceededException,
  RefundRecordContendedException,
  RefundLockUnavailableException,
  type IOrderRecordService,
  type OrderItem,
  type IOrderRefundService,
  type RefundCeilingContext,
} from '@openlinker/core/orders';
import { toRefundCeilingVerdictDto } from '../../orders/http/dto/refund-ceiling-verdict.dto';
import {
  RETURN_AUTHORIZE_SERVICE_TOKEN,
  RETURN_CORRECTION_PROPOSAL_SERVICE_TOKEN,
  RETURN_CUSTODY_SERVICE_TOKEN,
  RETURN_REFUND_LOCK_TTL_MS,
  RETURN_REFUND_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  ReturnBundleRefusedError,
  ReturnLineNotFoundError,
  ReturnNotFoundError,
  describeCorrectionDeliveryStatus,
  describeCorrectionNoMatchReason,
  type AttestStockResult,
  type BundleReturnInput,
  type ResolvableOrderLine,
  type DisposeLineResult,
  type IReturnAuthorizeService,
  type IReturnCorrectionProposalService,
  type IReturnCustodyService,
  type IReturnRefundService,
  type IReturnsService,
  type RecordReturnOrderLines,
  type ReceiveLineResult,
  type RestockBlockedDetail,
  type ReturnCorrectionProposalResult,
  type ReturnLine,
} from '@openlinker/core/returns';
import { COMPONENT_LINE_ID_SEPARATOR } from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';
import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import type { RestockBlockedResponseDto } from '../dto/return-custody.dto';
import { ReturnLineCountersDto } from '../dto/return-custody.dto';
import {
  BundleRefundHintResponseDto,
  BundleReturnPreviewQueryDto,
  BundleReturnPreviewResponseDto,
  ConfirmReturnLineOrderLineDto,
  ConfirmReturnLineOrderLineResponseDto,
  ReturnLineOrderLineSuggestionResponseDto,
  AttestReturnLineStockDto,
  AttestReturnLineStockResponseDto,
  DisposeReturnLineDto,
  DisposeReturnLineResponseDto,
  SetAsideReturnLineDto,
  AdviseExtraReturnLineDto,
  AddReturnLineDto,
  MarkReturnLineNotReturnedDto,
  MarkReturnLineNotReturnedResponseDto,
  ReceiveReturnLineDto,
  ReceiveReturnLineResponseDto,
} from '../dto/return-custody.dto';
import {
  AuthorizeReturnResponseDto,
  CommissionClaimResponseDto,
  ConfirmReturnRefundDto,
  ConfirmReturnRefundResponseDto,
  MatchReturnToOrderDto,
  MatchReturnToOrderResponseDto,
  RecordReturnDto,
  RecordReturnResponseDto,
} from '../dto/return-write.dto';
import { ReturnCorrectionProposalResponseDto } from '../dto/return-correction-proposal.dto';
import { refundAmountPrecision } from '../../orders/http/orders-errors';
import { returnableOrderLines } from './return-line-price';

interface BundleReadContext {
  record: NonNullable<Awaited<ReturnType<IReturnsService['getReturn']>>>;
  order: NonNullable<Awaited<ReturnType<IOrderRecordService['getOrderRecord']>>>;
}

@ApiBearerAuth()
@ApiTags('returns')
@Controller('returns')
export class ReturnWritesController {
  private readonly logger = new Logger(ReturnWritesController.name);

  constructor(
    @Inject(RETURNS_SERVICE_TOKEN)
    private readonly returns: IReturnsService,
    @Inject(RETURN_CUSTODY_SERVICE_TOKEN)
    private readonly custody: IReturnCustodyService,
    @Inject(RETURN_AUTHORIZE_SERVICE_TOKEN)
    private readonly authorizeService: IReturnAuthorizeService,
    @Inject(RETURN_REFUND_SERVICE_TOKEN)
    private readonly refunds: IReturnRefundService,
    @Inject(RETURN_CORRECTION_PROPOSAL_SERVICE_TOKEN)
    private readonly proposals: IReturnCorrectionProposalService,
    @Inject(ORDER_REFUND_SERVICE_TOKEN)
    private readonly orderRefunds: IOrderRefundService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService
  ) {}

  // Declared FIRST, before any `:returnId` route: `record` is a literal segment
  // on the same prefix, and the read controller already avoids this hazard by
  // declaring `ingestion-availability` ahead of `:returnId`.
  @Post('record')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Open a return in OpenLinker against an order it already knows',
    description:
      'For a source with no returns surface at all. The record is `operator_authored` with no ' +
      'external return id — OpenLinker never synthesises a source key, because the row would then ' +
      'claim a source it has not got. `sourceConnectionId` is validated, not guessed: the order ' +
      'must actually map to that channel.',
  })
  @ApiResponse({ status: 201, type: RecordReturnResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'The payload was inapplicable — `no-lines`, `invalid-quantity`, `unknown-order` or ' +
      '`order-not-on-connection`, in the response `reason`.',
  })
  @ApiResponse({
    status: 409,
    description:
      'A line names an item an OpenLinker order edit removed (`reason: line-removed-by-edit`), or ' +
      'returns more units of an order line than were sold (`reason: over-returned`).',
  })
  async record(
    @Body() dto: RecordReturnDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<RecordReturnResponseDto> {
    const order = await this.orderRecords.getOrderRecord(dto.internalOrderId);
    const record = await this.returns.recordReturn({
      internalOrderId: dto.internalOrderId,
      orderLines:
        order === null || order === undefined ? undefined : toRecordReturnOrderLines(order),
      resolvableOrderLines:
        order === null || order === undefined ? undefined : returnableOrderLines(order),
      acknowledgeOverReturn: dto.acknowledgeOverReturn,
      ...(dto.kind === 'complaint'
        ? { complaint: { customerWants: dto.customerWants ?? null } }
        : {}),
      sourceConnectionId: dto.sourceConnectionId,
      lines: dto.lines.map((line) => ({
        sku: line.sku ?? null,
        name: line.name ?? null,
        reason: line.reason,
        quantityAdvised: line.quantityAdvised,
        note: line.note ?? null,
      })),
      actorUserId: user.id,
    });

    return {
      returnId: record.id,
      internalOrderId: record.internalOrderId,
      origin: record.origin,
      openedAt: (record.openedAt ?? record.createdAt).toISOString(),
    };
  }

  @Post(':returnId/authorize')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Authorize an operator-authored return',
    description:
      'Restricted to `operator_authored` returns: OpenLinker must not pretend to decide what a ' +
      'marketplace already decided, so a source-ingested return is refused with a named reason ' +
      'rather than silently doing nothing. Crosses no adapter boundary — for a return OpenLinker ' +
      'itself authored there is no source to ask, so the row is the audit record of the act.',
  })
  @ApiResponse({ status: 201, type: AuthorizeReturnResponseDto })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({
    status: 409,
    description:
      'The return is an orphan, or it was ingested from a source (`reason: source-ingested`).',
  })
  async authorize(
    @Param('returnId') returnId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<AuthorizeReturnResponseDto> {
    const result = await this.authorizeService.authorize({ returnId, actorUserId: user.id });

    return {
      outcome: result.outcome,
      changeId: result.changeId,
      authorizedAt: result.authorizedAt ? result.authorizedAt.toISOString() : null,
    };
  }

  @Post(':returnId/match-order')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Attribute an orphan return to an order',
    description:
      'The operator way out of the orphan bucket, and it unblocks every downstream trigger by ' +
      'construction. **Attribution is monotonic — there is no unmatch**, so a client must confirm ' +
      'before calling this. The order is proved through `identifier_mappings` (an id OpenLinker ' +
      'minted while ingesting), deliberately unscoped by connection: an order ingested under a ' +
      'DIFFERENT connection is one of the documented orphan causes.',
  })
  @ApiResponse({ status: 201, type: MatchReturnToOrderResponseDto })
  @ApiResponse({ status: 400, description: 'The order id names nothing (`reason: unknown-order`)' })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({
    status: 409,
    description: 'The return is already attributed (`reason: already-attributed`)',
  })
  async matchOrder(
    @Param('returnId') returnId: string,
    @Body() dto: MatchReturnToOrderDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MatchReturnToOrderResponseDto> {
    const record = await this.returns.matchOrphanToOrder({
      returnId,
      internalOrderId: dto.internalOrderId,
      actorUserId: user.id,
    });

    return {
      returnId: record.id,
      internalOrderId: record.internalOrderId,
      matchedAt: record.matchedAt ? record.matchedAt.toISOString() : null,
    };
  }

  @Post(':returnId/lines/:lineId/receive')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Record that more units of a return line arrived',
    description:
      'Crosses no boundary and moves no stock, so it is deliberately NOT gated on attribution: a ' +
      'parcel arriving at the operator building is a fact whether or not OpenLinker can name its ' +
      'order, and refusing to record it would make the orphan bucket useless for exactly the ' +
      'returns it exists to hold.',
  })
  @ApiResponse({ status: 201, type: ReceiveReturnLineResponseDto })
  @ApiResponse({ status: 404, description: 'Return line not found' })
  @ApiResponse({
    status: 409,
    description:
      'The counters refuse the receipt. `reason` carries the actionable code — `over-receipt` when ' +
      'it would push `quantityReceived` past `quantityAdvised`, or `illegal-transition`.',
  })
  async receiveLine(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: ReceiveReturnLineDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReceiveReturnLineResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);

    const result: ReceiveLineResult = await this.custody.receiveLine(lineId, {
      quantity: dto.quantity,
      note: dto.note ?? null,
      actorUserId: user.id,
      condition: dto.condition ?? null,
    });

    return { line: this.toCountersDto(result.line), eventId: result.event.id };
  }

  @Post(':returnId/lines/:lineId/advise-extra')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Record more units of a line in the parcel than were announced (#4624)',
    description:
      'Grows the line announced count with an `advise_extra` act, so the extra units can be received ' +
      'and then restocked, set aside to send back, or held for a decision. Moves no stock by itself.',
  })
  @ApiResponse({ status: 201, type: ReceiveReturnLineResponseDto })
  @ApiResponse({ status: 404, description: 'Return line not found' })
  @ApiResponse({
    status: 409,
    description:
      '`illegal-transition`: the line is written off as never coming; `over-returned`: the order line ' +
      'would be returned more times than sold (re-send with `acknowledgeOverReturn`); `contended`.',
  })
  async adviseExtra(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: AdviseExtraReturnLineDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReceiveReturnLineResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);
    const result = await this.custody.adviseExtra(lineId, {
      quantity: dto.quantity,
      note: dto.note ?? null,
      actorUserId: user.id,
      orderLines: await this.loadReturnableOrderLines(returnId),
      acknowledgeOverReturn: dto.acknowledgeOverReturn,
    });
    return { line: this.toCountersDto(result.line), eventId: result.event.id };
  }

  @Post(':returnId/lines')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Add a product that came in the parcel to the return (#4624)',
    description:
      'Appends an operator line announced at `quantity`, recorded with a `line_added` act. ' +
      'A later re-sync from the channel never overwrites it.',
  })
  @ApiResponse({ status: 201, type: ReturnLineCountersDto })
  @ApiResponse({
    status: 400,
    description: "`unknown-order-line`: `orderLineId` is not a line of the return's order.",
  })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({
    status: 409,
    description: '`over-returned` (re-send with `acknowledgeOverReturn`) or `contended`.',
  })
  async addLine(
    @Param('returnId') returnId: string,
    @Body() dto: AddReturnLineDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReturnLineCountersDto> {
    const line = await this.custody.addLine(returnId, {
      quantity: dto.quantity,
      sku: dto.sku ?? null,
      name: dto.name ?? null,
      orderLineId: dto.orderLineId ?? null,
      note: dto.note ?? null,
      actorUserId: user.id,
      orderLines: await this.loadReturnableOrderLines(returnId),
      acknowledgeOverReturn: dto.acknowledgeOverReturn,
    });
    return this.toCountersDto(line);
  }

  @Post(':returnId/lines/:lineId/set-aside')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Park received units without disposing of them (#4624)',
    description:
      'For units going to repair, waiting for a decision, or (surplus) going back to the buyer. ' +
      'Stock does not move and the counters stay as they are, so the return keeps showing work left.',
  })
  @ApiResponse({ status: 201, type: ReceiveReturnLineResponseDto })
  @ApiResponse({ status: 404, description: 'Return line not found' })
  @ApiResponse({
    status: 409,
    description: '`over-set-aside`: more than the received, undisposed units.',
  })
  async setAsideLine(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: SetAsideReturnLineDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReceiveReturnLineResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);

    const result = await this.custody.setAsideLine(lineId, {
      quantity: dto.quantity,
      reason: dto.reason,
      relabel: dto.relabel,
      note: dto.note ?? null,
      actorUserId: user.id,
    });

    return { line: this.toCountersDto(result.line), eventId: result.event.id };
  }

  @Post(':returnId/lines/:lineId/mark-not-returned')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: "Record that this line's parcel is not coming",
    description:
      '**Always an operator act, never a timeout and never a sweep** (spec § 5.2) — a parcel that ' +
      'has not arrived is not the same fact as a parcel that is not coming, and only a human is in ' +
      'a position to assert the second. Despite the spec\'s *"Mark remainder not returned"* ' +
      'phrasing this is NOT a shortfall write: the model refuses a partially received line, ' +
      'because custody is single-valued and there is no `quantityNotReturned` counter for a ' +
      'shortfall to move into. Where units did arrive the shortfall stays visible as ' +
      '`quantityAdvised - quantityReceived`. Crosses no boundary and moves no stock, so — like ' +
      'the receipt — it is deliberately not gated on attribution.',
  })
  @ApiResponse({ status: 201, type: MarkReturnLineNotReturnedResponseDto })
  @ApiResponse({ status: 404, description: 'Return line not found' })
  @ApiResponse({
    status: 409,
    description:
      'The line refuses. `reason` carries the actionable code — `partially-received` when units ' +
      'have already arrived, `nothing-advised` when the source advised none, or ' +
      '`illegal-transition` from a terminal state.',
  })
  async markLineNotReturned(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: MarkReturnLineNotReturnedDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<MarkReturnLineNotReturnedResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);

    const result = await this.custody.markLineNotReturned(lineId, {
      note: dto.note ?? null,
      actorUserId: user.id,
    });

    return { line: this.toCountersDto(result.line), eventId: result.event.id };
  }

  @Post(':returnId/lines/:lineId/dispose')
  @Roles('admin', 'operator', 'packer')
  @ApiOperation({
    summary: 'Record what became of received units',
    description:
      '`restock` writes the inventory master; `scrap` writes the units off and changes no stock. ' +
      'A refused master write does NOT fail this call and does NOT roll the disposition back — ' +
      'the goods really were disposed of, and the act is persisted. What it does not do is move ' +
      '`quantityRestocked`: the units stay in `quantityReceived` until an operator attests, so ' +
      'nothing anywhere reports them as restocked. That case returns **2xx** with `restockBlocked`.',
  })
  @ApiResponse({ status: 201, type: DisposeReturnLineResponseDto })
  @ApiResponse({ status: 404, description: 'Return line not found' })
  @ApiResponse({
    status: 409,
    description:
      'The counters refuse the disposition (`reason: over-disposition` / `illegal-transition`), ' +
      'the return is an orphan (restock only — an orphan restocks nothing), or another custody ' +
      'write holds the line (retryable).',
  })
  async disposeLine(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: DisposeReturnLineDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<DisposeReturnLineResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);

    // The component list reaches `returns` as DATA read from the order here, never
    // from the request: a client-named composition would let a caller restock
    // stock the order never contained.
    const bundle =
      dto.disposition === 'restock'
        ? await this.loadBundleInput(returnId, lineId, dto.returnedVariantIds)
        : undefined;
    if (bundle === undefined && dto.returnedVariantIds !== undefined) {
      throw new ReturnBundleRefusedError('bad-selection', dto.returnedVariantIds);
    }

    const result: DisposeLineResult = await this.custody.disposeLine(lineId, {
      quantity: dto.quantity,
      disposition: dto.disposition,
      note: dto.note ?? null,
      actorUserId: user.id,
      ...(dto.retryBlocked === true ? { retryBlocked: true } : {}),
      ...(bundle === undefined ? {} : { bundle }),
    });

    return {
      line: this.toCountersDto(result.line),
      eventId: result.event.id,
      restockBlocked: this.toRestockBlockedDto(result.restockBlocked),
      restockBlockedComponents: (result.restockBlockedComponents ?? [])
        .map((detail) => this.toRestockBlockedDto(detail))
        .filter((dtoItem): dtoItem is RestockBlockedResponseDto => dtoItem !== null),
    };
  }

  @Get(':returnId/lines/:lineId/bundle')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'Price a (partial) return of a bundle line',
    description:
      "A read - nothing is written. For a bundle line: the components, each one's share of the set " +
      'price computed NOW from standalone prices (cost as the fallback), and the Allegro-formula ' +
      'refund HINT (paid for the set minus the full price of what the buyer keeps, minimum 0). The ' +
      "hint is never applied by default; the refund amount remains the operator's field.",
  })
  @ApiResponse({ status: 200, type: BundleReturnPreviewResponseDto })
  async previewBundleReturn(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Query() query: BundleReturnPreviewQueryDto
  ): Promise<BundleReturnPreviewResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);
    const returned = query.returnedVariantIds
      ?.split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '');
    const bundle = await this.loadBundleInput(
      returnId,
      lineId,
      returned !== undefined && returned.length > 0 ? returned : undefined
    );
    if (bundle === undefined) {
      return {
        isBundle: false,
        paidPerUnitGross: null,
        components: [],
        splitRefusal: null,
        splitRefusalVariantIds: [],
        returnedShareGross: null,
        allegroRefundHintGross: null,
      };
    }
    const quantity = query.quantity ?? 1;
    const preview = await this.custody.previewBundleReturn(bundle, quantity);
    // The core field is marketplace-neutral; the wire name stays (the web client reads it).
    const { keptAtStandaloneRefundHintGross, ...rest } = preview;
    return {
      isBundle: true,
      paidPerUnitGross: bundle.paidPerUnitGross,
      ...rest,
      allegroRefundHintGross: keptAtStandaloneRefundHintGross,
    };
  }

  @Get(':returnId/bundle-refund-hint')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'The Allegro-formula refund hint for partially returned bundles',
    description:
      "A read. Sums, over the return's partially returned bundle lines, what was paid for the set " +
      'minus the full price of what the buyer keeps (minimum 0 per line). A hint only: it is ' +
      'never applied, and OpenLinker records a refund, it does not execute one.',
  })
  @ApiResponse({ status: 200, type: BundleRefundHintResponseDto })
  async bundleRefundHint(
    @Param('returnId') returnId: string
  ): Promise<BundleRefundHintResponseDto> {
    const sets = await this.custody.listReturnedBundleComponents(returnId);
    if (sets.length === 0) {
      return {
        applicable: false,
        hintGross: null,
        paidForSetGross: null,
        keptStandaloneGross: null,
      };
    }
    let hint = 0;
    let paid = 0;
    let kept = 0;
    const context = await this.loadBundleContext(returnId);
    for (const set of sets) {
      const bundle = await this.loadBundleInput(
        returnId,
        set.returnLineId,
        set.returnedVariantIds,
        context
      );
      if (bundle === undefined) {
        return {
          applicable: true,
          hintGross: null,
          paidForSetGross: null,
          keptStandaloneGross: null,
        };
      }
      const preview = await this.custody.previewBundleReturn(bundle, set.units);
      if (preview.keptAtStandaloneRefundHintGross === null || preview.hintInputs === null) {
        return {
          applicable: true,
          hintGross: null,
          paidForSetGross: null,
          keptStandaloneGross: null,
        };
      }
      hint += preview.keptAtStandaloneRefundHintGross;
      paid += preview.hintInputs.paidForSetGross;
      kept += preview.hintInputs.keptStandaloneGross;
    }
    const round = (value: number): number => Math.round(value * 100) / 100;
    return {
      applicable: true,
      hintGross: round(hint),
      paidForSetGross: round(paid),
      keptStandaloneGross: round(kept),
    };
  }

  @Get(':returnId/lines/:lineId/order-line-suggestion')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'Suggest the order line a return line belongs to',
    description:
      'For a line whose automatic resolution stayed ambiguous (the same offer on several order ' +
      'lines, one of them in an offer-bundle discount): the candidates and one suggestion with its ' +
      'basis. A read; the operator confirms through the confirm route.',
  })
  @ApiResponse({ status: 200, type: ReturnLineOrderLineSuggestionResponseDto })
  async suggestOrderLine(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string
  ): Promise<ReturnLineOrderLineSuggestionResponseDto> {
    const orderLines = await this.loadOrderLines(returnId, lineId);
    const suggestion = await this.returns.suggestOrderLineForReturnLine(lineId, orderLines);
    return {
      candidates: suggestion.candidates.map((candidate) => ({
        id: candidate.id,
        price: candidate.price,
        quantity: candidate.quantity,
        sku: candidate.sku ?? null,
      })),
      suggestedOrderLineId: suggestion.suggestedOrderLineId,
      basis: suggestion.basis,
      alreadyResolvedOrderLineId: suggestion.alreadyResolvedOrderLineId,
    };
  }

  @Post(':returnId/lines/:lineId/confirm-order-line')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Confirm the order line a return line belongs to',
    description:
      "The operator's confirmation of a suggestion. Goes through the same fill-in-when-empty claim " +
      'as automatic resolution, so it can never overwrite an answer.',
  })
  @ApiResponse({ status: 201, type: ConfirmReturnLineOrderLineResponseDto })
  @ApiResponse({ status: 400, description: "The order line is not one of the order's lines" })
  async confirmOrderLine(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: ConfirmReturnLineOrderLineDto
  ): Promise<ConfirmReturnLineOrderLineResponseDto> {
    const orderLines = await this.loadOrderLines(returnId, lineId);
    const result = await this.returns.confirmOrderLineForReturnLine(
      lineId,
      dto.orderLineId,
      orderLines
    );
    if (!result.known) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        "The order line is not one of this order's lines",
        undefined,
        { fields: [{ path: 'orderLineId', code: 'isKnownOrderLine' }] }
      );
    }
    return { claimed: result.claimed };
  }

  @Post(':returnId/lines/:lineId/mark-stock-handled')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Attest that a refused restock was handled manually',
    description:
      'Settles every outstanding `blocked` / `in_doubt` restock act on the line, moving their units ' +
      'into `quantityRestocked` and recording who attested. **It never writes stock and never ' +
      'claims OpenLinker did** — the timeline keeps both the block and the attestation ' +
      'permanently; only the attention clears.',
  })
  @ApiResponse({ status: 201, type: AttestReturnLineStockResponseDto })
  @ApiResponse({ status: 404, description: 'Return line not found' })
  @ApiResponse({ status: 409, description: 'Nothing outstanding to attest' })
  async markStockHandled(
    @Param('returnId') returnId: string,
    @Param('lineId') lineId: string,
    @Body() dto: AttestReturnLineStockDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<AttestReturnLineStockResponseDto> {
    await this.assertLineBelongsToReturn(returnId, lineId);

    const result: AttestStockResult = await this.custody.markStockHandledManually(lineId, {
      actorUserId: user.id,
      note: dto.note ?? null,
    });

    return {
      line: this.toCountersDto(result.line),
      eventIds: result.events.map((event) => event.id),
    };
  }

  @Post(':returnId/refund')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Confirm that the buyer was refunded',
    description:
      'OpenLinker does not move money. This records that the operator did, against this return and ' +
      'its order, and moves the money rail to `triggered` — `refunded` is only ever entered on a ' +
      'source observation. Two writes happen and they are not atomic (two contexts, two ' +
      'repositories): the money state settles FIRST and durably, then the linked `RefundRecord` is ' +
      'written. If the second fails this still answers 2xx with `refundRecordWritten: false`, ' +
      'because the primary outcome succeeded — reporting a failure would send the operator to ' +
      'retry, and the retry would answer 409 `already-attempted`.',
  })
  @ApiResponse({ status: 201, type: ConfirmReturnRefundResponseDto })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({
    status: 409,
    description:
      'The return is an orphan, no line is refund-attemptable (`reason: no-lines` / ' +
      '`already-attempted` / `outstanding-in-doubt`), or a concurrent attempt holds it (retryable).',
  })
  async confirmRefund(
    @Param('returnId') returnId: string,
    @Body() dto: ConfirmReturnRefundDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConfirmReturnRefundResponseDto> {
    // B-1: one lock per ORDER around context read, ceiling check, money claim
    // AND the record write, so a second return of the same order cannot read the
    // ceiling before this one's record exists.
    const orderId = await this.resolveReturnOrderId(returnId);
    const run = (orderLockHeld: boolean): Promise<ConfirmReturnRefundResponseDto> =>
      this.confirmRefundLocked(returnId, dto, user, orderLockHeld);
    try {
      if (orderId === null) {
        return await run(false);
      }
      // The order lock spans the refund executor's outbound call, so it gets the
      // per-return lock's TTL - the one sized for that call - not the default
      // sized for a DB write.
      return await this.orderRefunds.runUnderOrderRefundLock(orderId, () => run(true), {
        lockTtlMs: RETURN_REFUND_LOCK_TTL_MS,
      });
    } catch (error) {
      if (error instanceof RefundRecordContendedException) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          code: error.code,
          message: error.message,
        });
      }
      if (error instanceof RefundLockUnavailableException) {
        throw new ServiceUnavailableException({
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          error: 'Service Unavailable',
          code: error.code,
          message: error.message,
        });
      }
      if (error instanceof RefundAmountPrecisionException) {
        throw refundAmountPrecision(error);
      }
      throw error;
    }
  }

  private async confirmRefundLocked(
    returnId: string,
    dto: ConfirmReturnRefundDto,
    user: AuthenticatedUser,
    orderLockHeld: boolean
  ): Promise<ConfirmReturnRefundResponseDto> {
    const refundCeilingContext = await this.resolveRefundCeilingContext(returnId);
    const acknowledgeAboveCeiling = dto.acknowledgeAboveCeiling === true;

    let result: Awaited<ReturnType<IReturnRefundService['triggerRefund']>>;
    try {
      result = await this.refunds.triggerRefund(returnId, {
        amount: dto.amount,
        currency: dto.currency,
        reason: dto.reason,
        note: dto.note ?? null,
        actorUserId: user.id,
        refundCeilingContext,
        acknowledgeAboveCeiling,
      });
    } catch (error) {
      if (error instanceof RefundCeilingExceededException) {
        // Refused before any money state moved (#3289).
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          code: error.code,
          message: error.message,
          ceiling: error.ceiling,
          alreadyRefunded: error.alreadyRefunded,
          requested: error.requested,
          currency: error.currency,
        });
      }
      throw error;
    }

    const base = {
      moneyState: result.moneyState,
      claimedLineIds: result.claimedLineIds,
      providerMessage: result.providerMessage,
      // Reported, not only logged: an `unknown` ceiling proceeded unchecked (#3289).
      refundCeiling: toRefundCeilingVerdictDto(result.refundCeiling),
    };

    const intent = result.refundRecordIntent;
    if (intent === null) {
      // A `denied` / `in_doubt` outcome: the attempt is recorded and there was
      // nothing to write. Not a failure, and distinct from a failed write.
      return {
        ...base,
        moneyMoved: false,
        refundRecordWritten: false,
        refundRecordId: null,
        refundRecordError: null,
      };
    }

    // Only a refund executor moves money. `operator_out_of_band` means the operator
    // refunded elsewhere (or the connection's refund relay is off) and OpenLinker
    // merely records it, so reporting `true` there would tell a client money left
    // the shop when nothing was sent (#4194).
    const moneyMoved = intent.executedBy === 'refund_executor';

    try {
      const record = await this.orderRefunds.recordRefund(
        {
          internalOrderId: intent.internalOrderId,
          amount: intent.amount,
          currency: intent.currency,
          reason: intent.reason,
          note: intent.note,
          recordedAt: intent.recordedAt,
          executedBy: intent.executedBy,
          // NOTE: `intent.providerRefundId` is deliberately NOT forwarded —
          // `CreateRefundRecordInput` has no field for it. That is a real gap, not
          // an omission here: the intent carries the value because a future
          // `RefundExecutor` capability would report one, and `orders` will need a
          // column before it can be stored. Today every shipped path is
          // `operator_out_of_band`, where it is always null, so nothing is lost.
          returnId: intent.returnId,
          // Repeated here because the money state has already settled: a record
          // write that re-refused an excess the operator just acknowledged would
          // leave a refunded line with no RefundRecord (#3289).
          acknowledgeAboveCeiling,
          // Deterministic per ATTEMPT, so one attempt cannot insert twice and
          // inflate `RefundSummary.totalAmount`. A second attempt claims different
          // lines (the first attempt's are no longer attemptable), so a legitimate
          // partial refund still gets its own key.
          // A refund the channel made carries its own id: keyed exactly as
          // the channel's refund list would key it, so observing it later
          // finds this record instead of adding a second one (#4624 E2).
          idempotencyKey:
            intent.executedBy === 'refund_executor' && intent.providerRefundId !== null
              ? buildObservedRefundIdempotencyKey(
                  intent.sourceConnectionId,
                  intent.providerRefundId
                )
              : `return:${intent.returnId}:${[...result.claimedLineIds].sort().join('+')}`,
        },
        { orderLockHeld }
      );

      return {
        ...base,
        moneyMoved,
        refundRecordWritten: true,
        refundRecordId: record.id,
        refundRecordError: null,
      };
    } catch (error) {
      // The channel's refund list was read first and already recorded this
      // refund under the same key: the record exists, which is what was asked.
      if (error instanceof DuplicateRefundRecordException) {
        return {
          ...base,
          moneyMoved,
          refundRecordWritten: true,
          refundRecordId: null,
          refundRecordError: null,
        };
      }
      // The money state has already settled durably. Reporting a 5xx here would
      // claim the refund failed when it did not — see the route description.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Refund money state settled for return ${returnId} but the linked RefundRecord write ` +
          `failed: ${message}. Capture it on the order via POST /orders/${intent.internalOrderId}/refunds.`,
        error instanceof Error ? error.stack : undefined
      );

      return {
        ...base,
        moneyMoved,
        refundRecordWritten: false,
        refundRecordId: null,
        refundRecordError: message,
      };
    }
  }

  // NOT `@AnyRole()` (#2905 review). The DTO carries `invoiceRecordId`,
  // `invoiceConnectionId`, `invoiceDocumentNumber`, `currency` and a per-line
  // `taxRate` — and it is WALKABLE, because `ReturnsController.listReturns` is
  // reachable by the same session, so a return id is one request away. #2413's
  // principle is that the bench reaches a parcel through its work and is
  // excluded from every register; a fiscal document reached by enumerating
  // returns is that trap one context over, and it caught `/orders` once already.
  @Roles('admin', 'operator', 'viewer')
  @Get(':returnId/correction-proposal')
  @ApiOperation({
    summary: 'Preview the credit-note correction proposal',
    description:
      'A **read** — it persists nothing. Matches the return disposed lines against the invoice ' +
      'issued-line snapshot and classifies each: `matched` (one candidate), `ambiguous` (several, ' +
      'ALL listed, none selected — the operator picks) or `no-match` (excluded, with its reason). ' +
      'Nothing here issues a correction, and auto-issue is not offered: invoice lines carry no ' +
      'stable reference, so a machine cannot resolve the ambiguity honestly.',
  })
  @ApiResponse({ status: 200, type: ReturnCorrectionProposalResponseDto })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({ status: 409, description: 'The return is an orphan — attribute it first' })
  async previewCorrectionProposal(
    @Param('returnId') returnId: string
  ): Promise<ReturnCorrectionProposalResponseDto> {
    return this.toProposalDto(await this.proposals.previewProposal(returnId));
  }

  @Post(':returnId/commission-claim')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'File the marketplace commission claim for a return',
    description:
      'Allegro: files a refund claim (`POST /order/refund-claims`) for every line tied to an order line and ' +
      'not claimed before. The seller gets the sales commission back; the buyer refund is a separate act. ' +
      'Per line: one refused line does not stop the others. An already-claimed line is a success.',
  })
  @ApiResponse({ status: 201, type: CommissionClaimResponseDto })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({
    status: 409,
    description: 'The return is an orphan, or a refund attempt holds it (retryable).',
  })
  async claimCommission(@Param('returnId') returnId: string): Promise<CommissionClaimResponseDto> {
    return this.refunds.claimCommissionRefunds(returnId);
  }

  @Post(':returnId/correction-proposal')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Record the credit-note correction proposal for review',
    description:
      'The same computation as the GET, additionally recorded as an ADR-044 change proposal an ' +
      'operator will confirm through the existing correction flow. **Issues nothing.** An ' +
      'identical open proposal is reused; a diverged one is replaced, so the recorded row always ' +
      'matches what is shown. The row holds no operator picks — a pick for an ambiguous line ' +
      'belongs to the confirm request, or the next call would destroy it.',
  })
  @ApiResponse({ status: 201, type: ReturnCorrectionProposalResponseDto })
  @ApiResponse({ status: 404, description: 'Return not found' })
  @ApiResponse({ status: 409, description: 'The return is an orphan — attribute it first' })
  async recordCorrectionProposal(
    @Param('returnId') returnId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ReturnCorrectionProposalResponseDto> {
    return this.toProposalDto(
      await this.proposals.buildProposal({ returnId, actorUserId: user.id })
    );
  }

  /**
   * Make the nested route's claim true.
   *
   * The custody writes key on `lineId`, which is globally unique — so this check
   * is not needed to perform them, and that is precisely why it has to exist.
   * Without it the URL asserts a parent-child relationship nothing verifies, and
   * a request naming the wrong return succeeds against another return's line.
   *
   * Raises the SAME `ReturnLineNotFoundError` a genuinely missing line raises:
   * from the caller's position "this line is not under this return" and "this
   * line does not exist" are the same fact, and distinguishing them would
   * confirm the existence of a line the URL did not correctly address.
   */
  private async assertLineBelongsToReturn(returnId: string, lineId: string): Promise<void> {
    const record = await this.returns.getReturn(returnId);
    if (record === null) {
      throw new ReturnNotFoundError(returnId);
    }
    if (!record.lines.some((line) => line.id === lineId)) {
      throw new ReturnLineNotFoundError(lineId);
    }
  }

  /**
   * The lines of the return's order, the set the over-return cap counts units
   * sold from (#4624). The same read `record` uses; `undefined` when the return
   * names no order or the order cannot be read.
   */
  private async loadReturnableOrderLines(returnId: string): Promise<OrderItem[] | undefined> {
    const record = await this.returns.getReturn(returnId);
    if (record === null || record.internalOrderId === null) return undefined;
    const order = await this.orderRecords.getOrderRecord(record.internalOrderId);
    return order === null || order === undefined ? undefined : returnableOrderLines(order);
  }

  /** The order's commercial lines, for the resolution routes. */
  private async loadOrderLines(returnId: string, lineId: string): Promise<ResolvableOrderLine[]> {
    await this.assertLineBelongsToReturn(returnId, lineId);
    const record = await this.returns.getReturn(returnId);
    if (record === null || record.internalOrderId === null) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'RETURN_NOT_ATTRIBUTED',
        'The return is not attributed to an order'
      );
    }
    const order = await this.orderRecords.getOrderRecord(record.internalOrderId);
    if (order === null) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'ORDER_NOT_FOUND',
        'The order of this return could not be read'
      );
    }
    return order.orderItems;
  }

  /**
   * The composition of a returned bundle line, read from the order's FROZEN
   * expansion (#3933). `undefined` for an ordinary line or one whose order line
   * is not resolved yet - nothing is guessed from the sku.
   */
  private async loadBundleContext(returnId: string): Promise<BundleReadContext | null> {
    const record = await this.returns.getReturn(returnId);
    if (record === null || record.internalOrderId === null) {
      return null;
    }
    const order = await this.orderRecords.getOrderRecord(record.internalOrderId);
    return order === null ? null : { record, order };
  }

  private async loadBundleInput(
    returnId: string,
    lineId: string,
    returnedVariantIds: string[] | undefined,
    // A caller looping over several lines of one return loads these once.
    context?: BundleReadContext | null
  ): Promise<BundleReturnInput | undefined> {
    const loaded = context === undefined ? await this.loadBundleContext(returnId) : context;
    if (loaded === null) {
      return undefined;
    }
    const { record, order } = loaded;
    const line = record.lines.find((candidate) => candidate.id === lineId);
    if (line === undefined || typeof line.resolvedOrderLineId !== 'string') {
      return undefined;
    }
    const refs = order.componentsOfLine(line.resolvedOrderLineId);
    if (refs.length === 0) {
      return undefined;
    }
    const definitions = order.lineExpansion?.definitions ?? [];
    const catalogue = new Map(
      definitions.flatMap((definition) =>
        definition.components.map((component) => [component.variantId, component] as const)
      )
    );
    const item = order.orderItems.find((candidate) => candidate.id === line.resolvedOrderLineId);
    const components: BundleReturnInput['components'] = [];
    for (const ref of refs) {
      const variantId = ref.componentLineId.slice(
        ref.componentLineId.indexOf(COMPONENT_LINE_ID_SEPARATOR) +
          COMPONENT_LINE_ID_SEPARATOR.length
      );
      const known = catalogue.get(variantId);
      if (known === undefined) {
        return undefined;
      }
      components.push({ productId: known.productId, variantId, perUnit: ref.perUnit });
    }
    // A net-priced order with no reported gross has no honest gross to split.
    const paid =
      item === undefined
        ? null
        : item.unitPriceGross ?? (order.taxTreatment === 'exclusive' ? null : item.price);
    return {
      paidPerUnitGross: paid,
      components,
      ...(returnedVariantIds === undefined ? {} : { returnedVariantIds }),
    };
  }

  private toCountersDto(line: ReturnLine): ReturnLineCountersDto {
    return {
      id: line.id,
      quantityAdvised: line.quantityAdvised,
      quantityReceived: line.quantityReceived,
      quantityRestocked: line.quantityRestocked,
      quantityScrapped: line.quantityScrapped,
      custodyState: line.custodyState,
      moneyState: line.moneyState,
      disposition: line.disposition,
      receivedAt: line.receivedAt ? line.receivedAt.toISOString() : null,
      disposedAt: line.disposedAt ? line.disposedAt.toISOString() : null,
      condition: line.condition ?? null,
      setAsideReason: line.setAsideReason ?? null,
      quantitySetAside: line.quantitySetAside ?? 0,
    };
  }

  private toRestockBlockedDto(
    detail: RestockBlockedDetail | null
  ): RestockBlockedResponseDto | null {
    if (detail === null) {
      return null;
    }
    return {
      eventId: detail.eventId,
      quantity: detail.quantity,
      sku: detail.sku,
      reason: detail.reason,
      detail: detail.detail,
      connectionId: detail.connectionId,
      connectionName: detail.connectionName,
      state: detail.state,
    };
  }

  private toProposalDto(
    result: ReturnCorrectionProposalResult
  ): ReturnCorrectionProposalResponseDto {
    return {
      outcome: result.outcome,
      changeId: result.changeId,
      opened: result.opened,
      proposal:
        result.proposal === null
          ? null
          : {
              returnId: result.proposal.returnId,
              internalOrderId: result.proposal.internalOrderId,
              invoiceRecordId: result.proposal.invoiceRecordId,
              invoiceConnectionId: result.proposal.invoiceConnectionId,
              invoiceDocumentNumber: result.proposal.invoiceDocumentNumber,
              currency: result.proposal.currency,
              lines: result.proposal.lines.map((line) => ({
                returnLineId: line.returnLineId,
                lineIndex: line.lineIndex,
                name: line.name,
                sku: line.sku,
                quantityDisposed: line.quantityDisposed,
                status: line.status,
                candidates: line.candidates.map((candidate) => ({ ...candidate })),
                selectedOriginalLineNumber: line.selectedOriginalLineNumber,
                newQuantity: line.newQuantity,
                noMatchReason: line.noMatchReason,
                // Resolved from the ONE core helper, never re-authored here —
                // two copies of this copy would drift on the first reword.
                noMatchExplanation:
                  line.noMatchReason === null
                    ? null
                    : describeCorrectionNoMatchReason(line.noMatchReason),
                candidatesPriceOrRateDiffer: line.candidatesPriceOrRateDiffer,
                componentCredit: line.componentCredit ?? null,
              })),
              delivery: {
                status: result.proposal.delivery.status,
                explanation: describeCorrectionDeliveryStatus(result.proposal.delivery.status),
                candidates: result.proposal.delivery.candidates.map((candidate) => ({
                  ...candidate,
                })),
              },
            },
    };
  }

  /** The return's order id, or `null` (unknown return / orphan; the service refuses those). */
  private async resolveReturnOrderId(returnId: string): Promise<string | null> {
    try {
      const record = await this.returns.getReturn(returnId);
      return record?.internalOrderId ?? null;
    } catch (error) {
      throw this.ceilingUnavailable(returnId, error);
    }
  }

  private ceilingUnavailable(returnId: string, error: unknown): ServiceUnavailableException {
    this.logger.warn(
      `Could not resolve the refund ceiling context for return ${returnId}: ` +
        `${error instanceof Error ? error.message : String(error)}`
    );
    return new ServiceUnavailableException({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      error: 'Service Unavailable',
      code: 'refund_ceiling_unavailable',
      message:
        'The refund ceiling could not be checked right now, so no refund was recorded. Retry in a moment.',
    });
  }

  /**
   * The order's total and prior refunds for the ceiling check (#3289), resolved
   * here because `returns` takes no module edge to `orders`. A READ FAILURE
   * refuses (503 `refund_ceiling_unavailable`, B-2) before any money moves; a
   * genuinely unknown ceiling (missing total or currency) is the service's
   * `unknown` verdict and still proceeds.
   */
  private async resolveRefundCeilingContext(
    returnId: string
  ): Promise<RefundCeilingContext | null> {
    try {
      const record = await this.returns.getReturn(returnId);
      const orderId = record?.internalOrderId ?? null;
      if (orderId === null) {
        return null;
      }
      const [order, summaries] = await Promise.all([
        this.orderRecords.getOrderRecord(orderId),
        this.orderRefunds.getRefundSummariesForOrders([orderId]),
      ]);
      return {
        order:
          order === null
            ? null
            : {
                // The channel's totals stand in while the order awaits mapping,
                // so its ceiling is checked rather than skipped (#4624 E2).
                totalAmount: order.totalAmount ?? order.nativeTotals?.amount ?? null,
                currency: order.currency ?? order.nativeTotals?.currency ?? null,
                taxTreatment: order.taxTreatment,
                totalTaxTreatment: order.totalTaxTreatment,
              },
        alreadyRefunded: summaries.get(orderId) ?? null,
      };
    } catch (error) {
      throw this.ceilingUnavailable(returnId, error);
    }
  }
}

/**
 * E-14: which channel lines an OpenLinker edit zeroed. `orderSnapshot` is the
 * effective view (edits applied, zeroed lines dropped) and `channelSnapshot`
 * the channel's own, so the id difference is exactly the zeroed lines.
 */
function toRecordReturnOrderLines(order: {
  orderSnapshot: Record<string, unknown>;
  channelSnapshot: Record<string, unknown>;
}): RecordReturnOrderLines {
  const read = (
    snapshot: Record<string, unknown>
  ): Array<{
    id: string;
    sku: string | null;
    name: string | null;
  }> => {
    const items: unknown = snapshot.items;
    if (!Array.isArray(items)) return [];
    const out: Array<{ id: string; sku: string | null; name: string | null }> = [];
    for (const raw of items) {
      if (typeof raw !== 'object' || raw === null) continue;
      const item = raw as Record<string, unknown>;
      if (typeof item.id !== 'string') continue;
      out.push({
        id: item.id,
        sku: typeof item.sku === 'string' ? item.sku : null,
        name: typeof item.name === 'string' ? item.name : null,
      });
    }
    return out;
  };
  const live = read(order.orderSnapshot);
  const liveIds = new Set(live.map((item) => item.id));
  return {
    removedByEdit: read(order.channelSnapshot).filter((item) => !liveIds.has(item.id)),
    live,
  };
}

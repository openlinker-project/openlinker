/**
 * Fulfillment Work Controller (#2406, `W3a-19`, DESIGN §5.2, REVIEW C10)
 *
 * The operator worklist: filtered reads that carry `supportedActions` with the
 * resource, and one token-guarded action endpoint.
 *
 * ## Auth
 *
 * `JwtAuthGuard` is applied GLOBALLY, so per the house convention this file
 * *"never declares a redundant `@UseGuards(JwtAuthGuard)`"* (the invoicing /
 * refunds controllers state the same rule). Every route below is guarded;
 * `@Roles` narrows further. The LIST stays open to `viewer`, because the
 * order-detail page's fulfilment panel reads it and a viewer may see an
 * order. The single-task detail and its shipments are admin + operator only
 * since #3096: the task detail page is a supervisor's screen, and a route a
 * role can read but whose page it is refused would be a contract that says
 * one thing and a UI that says another.
 *
 * ## One action route, not a route per action
 *
 * The optimistic token must not be re-implementable per route, or one route
 * eventually ships without it — the #1487 choke-point rule. `:action` is
 * validated against `OPERATOR_INVOCABLE_ACTIONS`, the same constant the read
 * model filters `supportedActions` with, so the actions offered and the actions
 * accepted are one list with two readers and cannot drift.
 *
 * @module apps/api/src/fulfillment/http
 */
import {
  ConflictException,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Body,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  EmptyFulfillmentWorkAssignmentUpdateError,
  ExclusiveAssignmentRequiresPackerError,
  FulfillmentHoldAlreadyReleasedError,
  FulfillmentHoldLimitExceededError,
  FulfillmentHoldNotFoundError,
  FulfillmentWorkActionNotLegalError,
  FulfillmentWorkNotFoundError,
  FulfillmentWorkVersionConflictError,
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  FulfillmentWorkStatusValues,
  isOperatorInvocableAction,
  isTerminalFulfillmentWorkStatus,
  type FulfillmentWorkStatus,
  MissingFulfillmentWorkActionFieldError,
  type FulfillmentWorkConflictCode,
  OPERATOR_INVOCABLE_ACTIONS,
  UnsupportedFulfillmentWorkActionError,
  type FulfillmentWorkPageView,
  type FulfillmentWorkView,
  type IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import { LOCATION_SERVICE_TOKEN, type ILocationService } from '@openlinker/core/inventory';
import { ORDER_RECORD_SERVICE_TOKEN, type IOrderRecordService, type OrderRecord } from '@openlinker/core/orders';
import { isUnmatchedProductId } from '@openlinker/core/identifier-mapping';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';
import { SHIPMENT_QUERY_SERVICE_TOKEN, type IShipmentQueryService } from '@openlinker/core/shipping';

// Value imports (not `import type`): the @CurrentUser() param type feeds
// decorator metadata, so erasing it breaks the emitted signature.
import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { productImageProxyPath } from '../../products/http/product-image-path';
import {
  FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN,
  type IFulfillmentParcelClosureNotifier,
} from '../application/interfaces/fulfillment-parcel-closure-notifier.service.interface';
import {
  readCarrierName,
  readMaskedBuyerName,
  readOrderReferenceOrNull,
} from '../application/fulfillment-work-order-facts';
import { ApplyFulfillmentWorkActionDto } from './dto/apply-fulfillment-work-action.dto';
import {
  FulfillmentWorkActionNotLegalResponseDto,
  FulfillmentWorkConflictResponseDto,
  FulfillmentWorkPageResponseDto,
  FulfillmentWorkResponseDto,
} from './dto/fulfillment-work-response.dto';
import { FulfillmentWorkShipmentResponseDto } from './dto/fulfillment-work-shipment-response.dto';
import { ListFulfillmentWorksQueryDto } from './dto/list-fulfillment-works-query.dto';
import { UpdateFulfillmentWorkAssignmentDto } from './dto/update-fulfillment-work-assignment.dto';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { PackerSalesSpacesService } from '../../users/packer-sales-spaces.service';

/**
 * The page's human-readable facts, resolved once (#3426).
 *
 * Maps, never arrays: a miss is `undefined` and reads as `null`, so nothing
 * positionally zips a batched result against the ids it was asked for.
 */
interface WorklistFacts {
  readonly orderById: Map<string, OrderRecord>;
  readonly locationNameById: Map<string, string>;
  readonly lineFactsByVariantId: Map<string, LineFacts>;
}

/**
 * What a line renders about its product (#3426, widened by #3096): the name,
 * the codes an operator checks a shelf against, the picture and the variant's
 * own attributes. Collapsed from the variant and product reads `loadFacts`
 * already makes, so nothing downstream can reach a field this response has not
 * allowlisted.
 */
interface LineFacts {
  readonly productName: string | null;
  readonly sku: string | null;
  readonly ean: string | null;
  readonly imageUrl: string | null;
  readonly attributes: Record<string, string> | null;
}

/**
 * Every status that still has work in it — the board's default view (#3096).
 * The complement of the domain's own terminal set rather than a second list,
 * so a status added to the vocabulary is active unless the domain says it is
 * an ending.
 */
const ACTIVE_FULFILLMENT_WORK_STATUSES: readonly FulfillmentWorkStatus[] =
  FulfillmentWorkStatusValues.filter((status) => !isTerminalFulfillmentWorkStatus(status));

@ApiBearerAuth()
@ApiTags('fulfillment')
@Controller('fulfillment/works')
export class FulfillmentWorkController {
  private readonly logger = new Logger(FulfillmentWorkController.name);

  constructor(
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(LOCATION_SERVICE_TOKEN)
    private readonly locations: ILocationService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipments: IShipmentQueryService,
    @Inject(FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN)
    private readonly parcelClosureNotifier: IFulfillmentParcelClosureNotifier,
    private readonly packerSalesSpaces: PackerSalesSpacesService
  ) {}

  @Get()
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'List fulfilment tasks',
    description:
      'Filtered, bounded page. Each row carries the actions that are legal on it right now and ' +
      'the optimistic token required to act on them.',
  })
  @ApiResponse({ status: 200, type: FulfillmentWorkPageResponseDto })
  async list(
    @Query() query: ListFulfillmentWorksQueryDto
  ): Promise<FulfillmentWorkPageResponseDto> {
    const page = await this.worklist.list({
      status: this.resolveStatusFilter(query),
      requestStatus: query.requestStatus,
      locationId: query.locationId,
      orderId: query.orderId,
      ...(query.salesSpaceId !== undefined && {
        orderSource: {
          connectionIds: await this.packerSalesSpaces.sourcesOf([query.salesSpaceId]),
        },
      }),
      limit: query.limit,
      offset: query.offset,
    });
    return await this.toPageDto(page);
  }

  /**
   * The `status` filter, with the `active` alias folded in (#3096).
   *
   * `active=true` is "every status that still has work in it" — the board's
   * default, because a supervisor staffing the floor has nothing to do with a
   * closed or cancelled parcel. It is an alias the SERVER resolves rather than
   * a status list the browser sends: the frontend may not mirror this
   * vocabulary (`check-no-supported-actions-mirror.mjs`), and a list it sent
   * would be a mirror. Combined with an explicit `status`, the two intersect.
   */
  private resolveStatusFilter(
    query: ListFulfillmentWorksQueryDto
  ): FulfillmentWorkStatus[] | undefined {
    if (query.active !== true) return query.status;
    if (query.status === undefined) return [...ACTIVE_FULFILLMENT_WORK_STATUSES];
    return query.status.filter((status) => ACTIVE_FULFILLMENT_WORK_STATUSES.includes(status));
  }

  /**
   * Every human-readable fact this board renders, resolved for a WHOLE PAGE in
   * a constant number of batched reads (#3425 / #3426) — never one per row.
   *
   * Four queries, whatever the page size, and the count is pinned by a spec
   * (`resolves a page of N works in a CONSTANT number of reads`) rather than
   * left as an intention. The #2083 `getEarliestOrderDateByConnection` /
   * #1713 `getLatestInvoicesForOrders` rule: one query per concern across all
   * the page's ids.
   *
   * Three of the four run concurrently; products must follow variants, because
   * `ProductVariant` carries no name of its own — the name is on `Product`, so
   * the variant read is what supplies the product ids (the same two-step the
   * bench's `describeLines` takes).
   *
   * Every lookup is a `Map` keyed off the result, and an absent id reads as
   * `null`. Nothing here positionally zips a result array against its input.
   */
  private async loadFacts(works: readonly FulfillmentWorkView[]): Promise<WorklistFacts> {
    const orderIds = [...new Set(works.map((w) => w.orderId))];
    const locationIds = [
      ...new Set(works.map((w) => w.locationId).filter((id): id is string => id !== null)),
    ];
    const variantIds = [
      ...new Set(works.flatMap((w) => w.lines.map((line) => line.productVariantId))),
    ];

    const [orders, locations, variants] = await Promise.all([
      orderIds.length === 0 ? Promise.resolve([]) : this.orders.findByIds(orderIds),
      locationIds.length === 0
        ? Promise.resolve([])
        : this.locations.getLocationsByIds(locationIds),
      variantIds.length === 0 ? Promise.resolve([]) : this.products.getVariantsByIds(variantIds),
    ]);

    const productIds = [...new Set(variants.map((variant) => variant.productId))];
    const products =
      productIds.length === 0 ? [] : await this.products.getProductsByIds(productIds);

    const productById = new Map(products.map((product) => [product.id, product]));
    return {
      orderById: new Map(orders.map((order) => [order.internalOrderId, order])),
      locationNameById: new Map(locations.map((location) => [location.id, location.name])),
      // Collapsed to the facts a line renders, so nothing downstream can reach
      // a variant or a product field this response has not allowlisted. No
      // extra read: the variants and products are the ones loaded above.
      lineFactsByVariantId: new Map(
        variants.map((variant): [string, LineFacts] => {
          const product = productById.get(variant.productId);
          // Read defensively: a catalogue row synced before a column existed
          // can carry no value at all, and one malformed variant must not
          // fail the whole page.
          const attributes =
            variant.attributes && Object.keys(variant.attributes).length > 0
              ? { ...variant.attributes }
              : null;
          return [
            variant.id,
            {
              productName: product?.name ?? null,
              sku: variant.sku ?? null,
              ean: variant.ean ?? null,
              imageUrl: productImageProxyPath(product),
              attributes,
            },
          ];
        })
      ),
    };
  }

  @Get(':workId')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Get one fulfilment task' })
  @ApiResponse({ status: 200, type: FulfillmentWorkResponseDto })
  @ApiResponse({ status: 404, description: 'No such fulfilment task' })
  async get(@Param('workId') workId: string): Promise<FulfillmentWorkResponseDto> {
    try {
      const work = await this.worklist.get(workId);
      return this.toDto(work, await this.loadFacts([work]));
    } catch (error) {
      throw this.toHttp(error);
    }
  }

  /**
   * The shipment(s) dispatched for one fulfilment task (#3292).
   *
   * A SIBLING route rather than a field folded onto `GET :workId` — a work
   * has zero, one, or (append-only across a cancel + re-issue) several
   * shipments, and the main projection is a single-object DTO carried by the
   * worklist read too, where an array field would be dead weight on every
   * row. `IShipmentQueryService.findByFulfillmentWorkIds` is called with a
   * single-element array rather than a bespoke single-id method — that read
   * is already batched by design, and a second signature for the N=1 case
   * would be a second thing to keep in sync with it.
   *
   * `'outbound'` is the only direction a work's own parcel can be: #2373
   * gives the same `shipments` table a `'return'` row for an inbound label,
   * which this route must never surface as if it were this task's own
   * dispatch.
   *
   * Newest first, so a re-issued shipment (cancel + re-issue, §Shipment
   * domain entity docblock) reads as the CURRENT attempt rather than the
   * first one.
   */
  @Get(':workId/shipments')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({
    summary: 'List the shipments dispatched for one fulfilment task',
    description:
      'Outbound only. Empty when nothing has been dispatched yet — that is a normal state, not ' +
      'an error.',
  })
  @ApiResponse({ status: 200, type: [FulfillmentWorkShipmentResponseDto] })
  @ApiResponse({ status: 404, description: 'No such fulfilment task' })
  async listShipments(
    @Param('workId') workId: string
  ): Promise<FulfillmentWorkShipmentResponseDto[]> {
    // A 404 on the task itself is a real answer here too — an operator
    // pasting a stale work id should learn the task is gone, not read an
    // empty shipment list as "nothing dispatched yet".
    try {
      await this.worklist.get(workId);
    } catch (error) {
      throw this.toHttp(error);
    }

    const byWork = await this.shipments.findByFulfillmentWorkIds([workId], 'outbound');
    const shipments = byWork.get(workId) ?? [];

    return [...shipments]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((shipment) => ({
        id: shipment.id,
        status: shipment.status,
        carrier: shipment.carrier,
        trackingNumber: shipment.trackingNumber,
        hasLabel: shipment.labelPdfRef !== null,
        createdAt: shipment.createdAt,
        dispatchedAt: shipment.dispatchedAt,
        deliveredAt: shipment.deliveredAt,
      }));
  }

  @Post(':workId/actions/:action')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: 'Apply an action to a fulfilment task',
    description:
      'Requires the optimistic token read with the task. A stale token answers 409 carrying the ' +
      'refreshed supportedActions — never a silent overwrite.',
  })
  @ApiResponse({ status: 201, type: FulfillmentWorkResponseDto })
  @ApiResponse({ status: 400, description: 'Not an operator-invocable action, or a missing field' })
  @ApiResponse({ status: 404, description: 'No such fulfilment task or hold' })
  @ApiResponse({
    status: 409,
    description:
      'Stale token (code=version_conflict, retryable) or the action is no longer legal ' +
      '(code=action_not_legal, not retryable). Both carry the refreshed supportedActions.',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(FulfillmentWorkConflictResponseDto) },
        { $ref: getSchemaPath(FulfillmentWorkActionNotLegalResponseDto) },
      ],
    },
  })
  @ApiExtraModels(FulfillmentWorkConflictResponseDto, FulfillmentWorkActionNotLegalResponseDto)
  async applyAction(
    @Param('workId') workId: string,
    @Param('action') action: string,
    @Body() body: ApplyFulfillmentWorkActionDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<FulfillmentWorkResponseDto> {
    // Validated against the SAME constant the read model filters with, so a
    // client can never be offered an action this route would reject.
    if (!isOperatorInvocableAction(action)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'FULFILLMENT_ACTION_UNSUPPORTED',
        `'${action}' is not an operator-invocable fulfilment action; ` +
          `invocable: ${OPERATOR_INVOCABLE_ACTIONS.join(', ')}`,
        { action, supported: OPERATOR_INVOCABLE_ACTIONS.join(', ') }
      );
    }

    try {
      const work = await this.worklist.applyAction({
        workId,
        action,
        expectedVersion: body.expectedVersion,
        holdReason: body.holdReason,
        cancellationReason: body.cancellationReason,
        holdId: body.holdId,
        note: body.note ?? null,
        releaseNote: body.releaseNote ?? null,
        // Threaded, never dropped: `placeHold` / `releaseHold` persist this as
        // `placedByUserId` / `releasedByUserId`. Leaving it undefined would
        // write a null actor on every hold taken through the operator UI —
        // the audit column exists precisely to answer "who suspended this".
        actorUserId: user.id,
      });
      // #3525: the desktop worklist's manual close is the SECOND path that
      // closes a parcel — the bench's automatic close is the other, in
      // `BenchParcelService.verifyUnit`. Best-effort and after the action has
      // already committed, so a notify failure never turns a successful
      // close into a failed response.
      let current = work;
      if (action === 'close' && (await this.notifyParcelClosed(work))) {
        // The notify claims and/or releases the work's dispatch-relay slot,
        // and each of those bumps `version`, so the close's own view now
        // carries a stale token: an operator acting on it next would be
        // refused as a version conflict. Re-read, as the bench's close does.
        current = await this.worklist.get(work.id);
      }
      return this.toDto(current, await this.loadFacts([current]));
    } catch (error) {
      throw this.toHttp(error);
    }
  }

  /**
   * Record that this work's parcel closed and forward the resulting relay
   * intent (#3525). Never throws — see
   * `IFulfillmentParcelClosureNotifier.notifyParcelClosed`'s own contract.
   *
   * `assignedConnectionId` carries no precondition in `deriveSupportedActions`
   * for `close` (unlike `submit` / `request_cancellation`), so a work object
   * COULD legally reach `in_progress` with no holder and still be closeable.
   * A progress event needs a reporting connection, so that state is logged
   * and skipped rather than notified against a connection that does not
   * exist.
   */
  private async notifyParcelClosed(work: FulfillmentWorkView): Promise<boolean> {
    if (work.assignedConnectionId === null) {
      this.logger.warn(
        `Fulfilment work ${work.id} closed with no assigned connection; nothing to notify`
      );
      return false;
    }
    await this.parcelClosureNotifier.notifyParcelClosed({
      workId: work.id,
      connectionId: work.assignedConnectionId,
      // The instant THIS write applied — `transitionStatus` bumps it via
      // TypeORM's `@UpdateDateColumn` injection (#2071's database-stamped
      // rule), and `work` was re-read after the write by `applyAction`'s own
      // `this.get(...)`, so it carries the close's own instant rather than a
      // stale one.
      closedAt: work.updatedAt,
    });
    return true;
  }

  @Patch(':workId/assignment')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: "A supervisor's staffing decision for one parcel",
    description:
      "Pre-assign, reassign or clear a packer, and/or set whether other packers may still " +
      'work it. ADR-074 places this outside the authority-matrix LEGALITY `applyAction`\'s ' +
      "actions enforce — which system may act — but that says nothing about a lost-update " +
      'guard, which is an orthogonal concern: an OPTIONAL `expectedVersion` protects a ' +
      "caller's own read from being silently overwritten by a peer's write it never saw. " +
      'A mismatch answers 409 with the current version and a refreshed action set, the same ' +
      'shape every other guarded action on this surface already answers with.',
  })
  @ApiResponse({ status: 200, type: FulfillmentWorkResponseDto })
  @ApiResponse({ status: 400, description: 'Neither field was supplied' })
  @ApiResponse({ status: 404, description: 'No such fulfilment task' })
  @ApiResponse({
    status: 409,
    description: 'expectedVersion was supplied and somebody else moved the work first',
  })
  async updateAssignment(
    @Param('workId') workId: string,
    @Body() body: UpdateFulfillmentWorkAssignmentDto
  ): Promise<FulfillmentWorkResponseDto> {
    try {
      if (typeof body.assignedToUserId === 'string') {
        await this.assertMayPack(body.assignedToUserId, workId);
      }
      const work = await this.worklist.updateAssignment({
        workId,
        assignedToUserId: body.assignedToUserId,
        selfServeEligible: body.selfServeEligible,
        expectedVersion: body.expectedVersion,
      });
      return this.toDto(work, await this.loadFacts([work]));
    } catch (error) {
      throw this.toHttp(error);
    }
  }

  /** A parcel handed to a packer who cannot open it would wait for nobody (#4667). */
  private async assertMayPack(userId: string, workId: string): Promise<void> {
    const sources = await this.packerSalesSpaces.allowedSources(userId);
    if (sources === null) return;
    const { orderId } = await this.worklist.get(workId);
    const [order] = await this.orders.findByIds([orderId]);
    if (order !== undefined && sources.includes(order.sourceConnectionId)) return;
    throw codedHttpError(
      HttpStatus.CONFLICT,
      'FULFILLMENT_PACKER_OTHER_SALES_SPACE',
      'This packer may not pack for the sales space of this order',
      { workId }
    );
  }

  /**
   * Map every domain error this surface can reach.
   *
   * Anything unmapped becomes a 500, so the three hold errors are listed
   * explicitly — all of them are reachable from `hold` / `release_hold`, and the
   * port stresses that not-found and already-released are *different facts*.
   */
  private toHttp(error: unknown): Error {
    if (error instanceof FulfillmentWorkVersionConflictError) {
      // The refreshed action set rides in the body: the client re-renders its
      // controls and retries without a second GET.
      //
      // `code` is the DISCRIMINATOR. Both refusals below are 409 and both carry
      // a refreshed action set, but only this one is retryable — so a client
      // must not be left inferring which it got from whether `currentVersion`
      // happens to be present.
      return new ConflictException({
        code: 'version_conflict' satisfies FulfillmentWorkConflictCode,
        message: error.message,
        workId: error.workId,
        expectedVersion: error.expectedVersion,
        currentVersion: error.currentVersion,
        supportedActions: [...error.supportedActions],
      });
    }
    if (error instanceof FulfillmentWorkActionNotLegalError) {
      // Same status, different fact: the token was current, the state refused.
      // Re-sending the identical request fails identically, so a client must
      // surface it rather than retry.
      return new ConflictException({
        code: 'action_not_legal' satisfies FulfillmentWorkConflictCode,
        message: error.message,
        workId: error.workId,
        action: error.action,
        supportedActions: [...error.supportedActions],
      });
    }
    // Both are 400 — a malformed request, not a state conflict — but they are
    // different facts: an action this surface does not execute, versus an
    // action it does execute called without a field it needs.
    if (error instanceof UnsupportedFulfillmentWorkActionError) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'FULFILLMENT_ACTION_UNSUPPORTED',
        error.message,
        {
          action: error.action,
          supported: error.invocableActions.join(', '),
        }
      );
    }
    if (error instanceof MissingFulfillmentWorkActionFieldError) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'FULFILLMENT_ACTION_FIELD_MISSING',
        error.message,
        {
          action: error.action,
          field: error.field,
        }
      );
    }
    if (error instanceof EmptyFulfillmentWorkAssignmentUpdateError) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'FULFILLMENT_ASSIGNMENT_UPDATE_EMPTY',
        error.message,
        { workId: error.workId }
      );
    }
    if (error instanceof FulfillmentWorkNotFoundError) {
      return codedHttpError(HttpStatus.NOT_FOUND, 'FULFILLMENT_WORK_NOT_FOUND', error.message, {
        workId: error.workId,
      });
    }
    if (error instanceof FulfillmentHoldNotFoundError) {
      return codedHttpError(HttpStatus.NOT_FOUND, 'FULFILLMENT_HOLD_NOT_FOUND', error.message, {
        holdId: error.holdId,
      });
    }
    if (error instanceof FulfillmentHoldLimitExceededError) {
      return codedHttpError(HttpStatus.CONFLICT, 'FULFILLMENT_HOLD_LIMIT_REACHED', error.message, {
        workId: error.workId,
        activeHolds: error.activeHolds,
        limit: error.limit,
      });
    }
    if (error instanceof FulfillmentHoldAlreadyReleasedError) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'FULFILLMENT_HOLD_ALREADY_RELEASED',
        error.message,
        {
          holdId: error.holdId,
          releasedAt: error.releasedAt.toISOString(),
        }
      );
    }
    // 409 rather than 400 (ADR-074, #3360): the request is well formed and
    // the work object exists — its STATE refuses, because a parcel with no
    // assigned packer has nobody to be exclusive to. Assigning it and
    // re-sending succeeds, which is what separates this from the 400s above.
    if (error instanceof ExclusiveAssignmentRequiresPackerError) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'FULFILLMENT_EXCLUSIVE_NEEDS_PACKER',
        error.message,
        { workId: error.workId }
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }

  private async toPageDto(page: FulfillmentWorkPageView): Promise<FulfillmentWorkPageResponseDto> {
    // ONE resolution for the whole page, then a pure map per row.
    const facts = await this.loadFacts(page.works);
    return {
      works: page.works.map((work) => this.toDto(work, facts)),
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  }

  private toDto(view: FulfillmentWorkView, facts: WorklistFacts): FulfillmentWorkResponseDto {
    const order: OrderRecord | undefined = facts.orderById.get(view.orderId);
    // Field-by-field, never a spread — see the DTO module docblock.
    return {
      id: view.id,
      orderId: view.orderId,
      // #3426 — the source's own reference. `null`, not the internal id: see
      // `readOrderReferenceOrNull` for why this board declines that fallback.
      orderReference: readOrderReferenceOrNull(order),
      sourceConnectionId: order?.sourceConnectionId ?? null,
      locationId: view.locationId,
      locationName:
        view.locationId === null ? null : (facts.locationNameById.get(view.locationId) ?? null),
      deliveryMethod: view.deliveryMethod,
      assignedConnectionId: view.assignedConnectionId,
      assignedToUserId: view.assignedToUserId,
      unassignedSince: view.unassignedSince,
      selfServeEligible: view.selfServeEligible,
      status: view.status,
      requestStatus: view.requestStatus,
      assignmentAttempt: view.assignmentAttempt,
      cancellationReason: view.cancellationReason,
      externalWorkId: view.externalWorkId,
      acceptedAt: view.acceptedAt,
      cancelledAt: view.cancelledAt,
      expeditedAt: view.expeditedAt,
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
      // #3425 (epic #3401) — a deliberate, MASKED reversal of ADR-062's
      // buyer-PII exclusion on this board. The full name is never resolved
      // here — readMaskedBuyerName masks internally and this file never
      // sees the unmasked value.
      buyerNameMasked: readMaskedBuyerName(order),
      dispatchByAt: order?.dispatchByAt?.toISOString() ?? null,
      carrierName: readCarrierName(order),
      // #3096 (G02-3) — what the bench has done to the box, and whether the
      // channel has been told. Four instants an operator otherwise had to ask
      // the database for.
      parcelClosedAt: view.parcelClosedAt,
      packedByUserId: view.packedByUserId,
      completedAt: view.completedAt,
      channelNotifiedAt: view.channelNotifiedAt,
      lines: view.lines.map((line) => {
        const lineFacts = facts.lineFactsByVariantId.get(line.productVariantId);
        // A line with no catalogue behind it (#4280) has only what the
        // marketplace sent; its own name and SKU are real facts, not a label.
        const unmatchedItem = isUnmatchedProductId(line.productVariantId)
          ? order?.physicalItems.find((item) => item.id === line.orderLineId)
          : undefined;
        return {
          id: line.id,
          orderLineId: line.orderLineId,
          productVariantId: line.productVariantId,
          // #3426 — the parent product's name. `null`, never a placeholder that
          // reads like a name: a variant absent from the catalogue is a fact an
          // operator can act on, and a fabricated label is not. The same rule
          // holds for the four #3096 facts beside it.
          productName: lineFacts?.productName ?? unmatchedItem?.name ?? null,
          sku: lineFacts?.sku ?? unmatchedItem?.sku ?? null,
          ean: lineFacts?.ean ?? null,
          imageUrl: lineFacts?.imageUrl ?? null,
          attributes: lineFacts?.attributes ?? null,
          totalQuantity: line.totalQuantity,
          fulfilledQuantity: line.fulfilledQuantity,
          cancelledQuantity: line.cancelledQuantity,
        };
      }),
      activeHolds: view.activeHolds.map((hold) => ({
        id: hold.id,
        reason: hold.reason,
        note: hold.note,
        placedAt: hold.placedAt,
      })),
      supportedActions: [...view.supportedActions],
      version: view.version,
    };
  }
}

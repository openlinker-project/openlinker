/**
 * Return Exchange Service (#4624 E5)
 *
 * Creates the replacement order through the named shop's ordinary order create
 * (`OrderProcessorManager`), addressed to the buyer of the original order and
 * marked paid: the returned goods pay for it. A replacement dearer than what
 * came back, or one whose returned value is unknown, is never created as paid.
 *
 * The claim is taken before the create and given back only when the shop
 * plugin's retry classifier calls the failure deterministic. Anything else
 * (a timeout, a 5xx, an ambiguous write) may still have made the order, so the
 * claim stays and the exchange is in doubt until the operator resolves it.
 *
 * @module libs/core/src/returns/application/services
 * @implements {IReturnExchangeService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  OrderSnapshotUnavailableError,
  orderFromReadySnapshot,
  type Order,
  type OrderCreate,
  type OrderItem,
  type OrderProcessorManagerPort,
  type OrderRef,
} from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import {
  RETRY_CLASSIFIER_REGISTRY_TOKEN,
  type IRetryClassifierRegistry,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';
import type { ReturnRecord } from '../../domain/entities/return-record.entity';
import {
  ReturnExchangeRefusedError,
  type ReturnExchangeRefusedReason,
} from '../../domain/exceptions/return-exchange-refused.error';
import { ReturnNotFoundError } from '../../domain/exceptions/return-not-found.error';
import { ReturnRepositoryPort } from '../../domain/ports/return-repository.port';
import { blocksRefundAttempt } from '../../domain/types/return-line.types';
import { RETURN_REPOSITORY_TOKEN } from '../../returns.tokens';
import type {
  CreateReturnExchangeInput,
  IReturnExchangeService,
  ResolveReturnExchangeInput,
  ReturnExchangeOrderReader,
  ReturnExchangeResult,
} from './return-exchange.service.interface';

const ORDER_PROCESSOR_MANAGER = 'OrderProcessorManager';

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * How long after the claim the shop's create may still be running. "Not
 * created" is refused inside it: releasing a claim under a running create lets
 * that create finish onto a free row, or a second exchange start beside it.
 * Ten minutes is the longest an order create may hold its lock (the clamp on
 * `OL_ORDER_CREATE_LOCK_TTL_MS`), so a create still running after it is stuck,
 * not slow. The web app's doubt notice reads the same number.
 */
export const EXCHANGE_CREATE_SETTLE_MS = 10 * 60_000;

@Injectable()
export class ReturnExchangeService implements IReturnExchangeService {
  private readonly logger = new Logger(ReturnExchangeService.name);

  constructor(
    @Inject(RETURN_REPOSITORY_TOKEN) private readonly repository: ReturnRepositoryPort,
    @Inject(PRODUCTS_SERVICE_TOKEN) private readonly products: IProductsService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN) private readonly integrations: IIntegrationsService,
    @Inject(RETRY_CLASSIFIER_REGISTRY_TOKEN)
    private readonly retryClassifiers: IRetryClassifierRegistry
  ) {}

  async createExchange(
    input: CreateReturnExchangeInput,
    orders: ReturnExchangeOrderReader
  ): Promise<ReturnExchangeResult> {
    const { returnId } = input;
    const refuse = (reason: ReturnExchangeRefusedReason): never => {
      throw new ReturnExchangeRefusedError(returnId, reason);
    };
    const record = await this.load(returnId);
    if (record.exchange !== null) return refuse('already-exchanged');
    // An exchange pays the buyer in goods: never on top of money already sent
    // or possibly sent, and never for a return that is closed.
    if (record.lines.some((l) => blocksRefundAttempt(l.moneyState)))
      return refuse('already-refunded');
    if (record.declinedAt !== null) return refuse('declined');
    if (record.sourceCancelledSeenAt !== null) return refuse('cancelled');
    if (record.internalOrderId === null) return refuse('not-attributed');
    const orderRecord = await orders.getOrderRecord(record.internalOrderId);
    if (orderRecord === null) return refuse('order-unavailable');
    let order: Order;
    try {
      order = orderFromReadySnapshot(orderRecord, { requireBuyer: false });
    } catch (error) {
      if (error instanceof OrderSnapshotUnavailableError) return refuse('order-unavailable');
      throw error;
    }

    const items = await this.priceItems(input.items);
    if (items === null) return refuse('product-without-price');
    const value = round2(items.reduce((sum, i) => sum + i.price * i.quantity, 0));
    const returnedValue = this.returnedValue(record, order);
    // Fail closed: an unknown value would let a replacement of any price go out as paid.
    if (returnedValue === null) return refuse('returned-value-unknown');
    const topUp = Math.max(0, round2(value - returnedValue));
    if (topUp > 0 && input.acknowledgeTopUp !== true) return refuse('replacement-dearer');

    let adapter: OrderProcessorManagerPort;
    try {
      adapter = await this.integrations.getCapabilityAdapter<OrderProcessorManagerPort>(
        input.connectionId,
        ORDER_PROCESSOR_MANAGER
      );
    } catch {
      return refuse('shop-cannot-create-orders');
    }
    if (!(await this.repository.claimExchange(returnId, input.connectionId)))
      return refuse('already-exchanged');

    const currency = order.totals.currency;
    const create: OrderCreate = {
      // Per RETURN, not per order: an order with two returns gets two
      // exchanges, and a shop that recovers an order by its number (PrestaShop
      // does) must not hand the second the first's order. Deterministic, so a
      // retry of the same exchange still finds its own order.
      orderNumber: `${order.orderNumber ?? order.id}-W${returnId.slice(-4).toUpperCase()}`,
      // An order still owed money is pending: a shop picks its order state from the status, not the payment flag.
      status: topUp > 0 ? 'pending' : 'processing',
      items,
      ...(order.customerId ? { customerId: order.customerId } : {}),
      totals: {
        subtotal: value,
        tax: 0,
        shipping: 0,
        total: value,
        currency,
        taxTreatment: 'inclusive',
      },
      ...(order.shippingAddress ? { shippingAddress: order.shippingAddress } : {}),
      ...(order.billingAddress ? { billingAddress: order.billingAddress } : {}),
      ...(order.shipping ? { shipping: order.shipping } : {}),
      ...(order.pickupPoint ? { pickupPoint: order.pickupPoint } : {}),
      source: { connectionId: orderRecord.sourceConnectionId, eventId: `exchange:${returnId}` },
      paymentStatus: topUp > 0 ? 'awaiting' : 'paid',
      metadata: {
        exchangeForReturnId: returnId,
        exchangeForOrderId: order.id,
        ...(topUp > 0 ? { buyerTopUp: topUp } : {}),
      },
    };
    let ref: OrderRef;
    try {
      ref = await adapter.createOrder(create);
    } catch (error) {
      const providerMessage = error instanceof Error ? error.message : String(error);
      // The shop plugin's own classifier is what says "deterministic": only then
      // is it known that no order was made, so only then may a retry try again.
      if (this.retryClassifiers.isNonRetryable(error)) {
        await this.repository.releaseExchange(returnId);
        throw new ReturnExchangeRefusedError(returnId, 'shop-refused', providerMessage);
      }
      this.logger.error(
        `Exchange for return ${returnId}: the replacement order may exist in ${input.connectionId} - ${providerMessage}`
      );
      throw new ReturnExchangeRefusedError(returnId, 'shop-in-doubt', providerMessage);
    }
    let recorded: boolean;
    try {
      recorded = await this.repository.recordExchangeCreated(returnId, ref.orderId);
    } catch (error) {
      // The order exists; giving the claim back would let a retry create a second one.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Exchange for return ${returnId}: order ${ref.orderId} was created but not recorded - ${message}`
      );
      throw new ReturnExchangeRefusedError(returnId, 'record-failed', null, ref.orderId);
    }
    if (!recorded) {
      // The claim was let go while the create ran: the order exists, OpenLinker holds no claim for it.
      this.logger.error(
        `Exchange for return ${returnId}: order ${ref.orderId} was created after its claim was released`
      );
      throw new ReturnExchangeRefusedError(returnId, 'record-failed', null, ref.orderId);
    }
    return {
      connectionId: input.connectionId,
      externalOrderId: ref.orderId,
      value,
      currency,
      topUp,
    };
  }

  async resolveInDoubt(input: ResolveReturnExchangeInput): Promise<ReturnRecord> {
    const { returnId } = input;
    const externalOrderId = input.externalOrderId?.trim() ?? null;
    const notCreated = input.notCreated === true;
    // Exactly one answer: an order number, or "it was not created".
    if ((externalOrderId !== null) === notCreated || externalOrderId === '') {
      throw new ReturnExchangeRefusedError(returnId, 'resolve-invalid');
    }
    const record = await this.load(returnId);
    if (record.exchange === null || record.exchange.externalOrderId !== null) {
      throw new ReturnExchangeRefusedError(returnId, 'not-in-doubt');
    }
    // A claim this young may still have its create running; the operator can
    // record an order they found, but not yet say there is none.
    if (notCreated && Date.now() - record.exchange.requestedAt.getTime() < EXCHANGE_CREATE_SETTLE_MS) {
      throw new ReturnExchangeRefusedError(returnId, 'exchange-in-progress');
    }
    // Both writes are guarded on "not yet created", so a concurrent resolve is
    // caught by the re-read below rather than overwriting the first answer.
    if (externalOrderId !== null)
      await this.repository.recordExchangeCreated(returnId, externalOrderId);
    else await this.repository.releaseExchange(returnId);
    const after = await this.load(returnId);
    const applied =
      externalOrderId !== null
        ? after.exchange?.externalOrderId === externalOrderId
        : after.exchange === null;
    if (!applied) throw new ReturnExchangeRefusedError(returnId, 'not-in-doubt');
    this.logger.log(
      externalOrderId !== null
        ? `Exchange for return ${returnId}: operator recorded order ${externalOrderId}`
        : `Exchange for return ${returnId}: operator found no order, claim released`
    );
    return after;
  }

  private async load(returnId: string): Promise<ReturnRecord> {
    const record = await this.repository.findById(returnId);
    if (record === null) throw new ReturnNotFoundError(returnId);
    return record;
  }

  /** The replacement lines at catalogue prices; `null` when one has no price. */
  private async priceItems(
    wanted: CreateReturnExchangeInput['items']
  ): Promise<OrderItem[] | null> {
    const variants = await this.products.getVariantsByIds(wanted.map((i) => i.variantId));
    const parents = new Map(
      (await this.products.getProductsByIds([...new Set(variants.map((v) => v.productId))])).map(
        (p) => [p.id, p]
      )
    );
    const items: OrderItem[] = [];
    for (const [index, item] of wanted.entries()) {
      const variant = variants.find((v) => v.id === item.variantId);
      const product = variant ? parents.get(variant.productId) : undefined;
      const price = variant?.price ?? product?.price ?? null;
      if (!variant || price === null) return null;
      items.push({
        id: `exchange-${index + 1}`,
        productId: variant.productId,
        variantId: variant.id,
        quantity: item.quantity,
        price,
        unitPriceGross: price,
        ...(variant.sku ? { sku: variant.sku } : {}),
        ...(product?.name ? { name: product.name } : {}),
      });
    }
    return items;
  }

  /**
   * What came back, at the prices the buyer paid. `null` when a returned line
   * is not tied to an order line: its worth is unknown, and a partial sum would
   * understate it.
   */
  private returnedValue(record: ReturnRecord, order: Order): number | null {
    const lines = record.lines.filter((l) => l.quantityAdvised > 0);
    if (lines.length === 0) return null;
    let sum = 0;
    for (const line of lines) {
      const item = (order.items ?? []).find((i) => i.id === line.resolvedOrderLineId);
      if (line.resolvedOrderLineId === null || item === undefined) return null;
      sum += (item.unitPriceGross ?? item.price) * line.quantityAdvised;
    }
    return sum;
  }
}

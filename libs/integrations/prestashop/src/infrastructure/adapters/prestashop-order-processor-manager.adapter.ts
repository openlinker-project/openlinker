/**
 * PrestaShop Order Processor Manager Adapter
 *
 * Implements OrderProcessorManagerPort for PrestaShop WebService API. Handles
 * order creation in PrestaShop by mapping unified Order schema to PrestaShop
 * format and using IdentifierMappingService to resolve external IDs.
 *
 * Idempotency contract (#909): create-or-skip and the external↔internal order
 * mapping write are owned by `OrderSyncService` under a per-(order, destination)
 * lock — this adapter creates unconditionally and returns the destination-native
 * external order id. PS-side duplicate-key recovery (recover the existing order
 * id by reference) is retained as defense-in-depth.
 *
 * Stock effect (`OrderCreateStockEffect`): PrestaShop lowers stock as
 * `validateOrder` creates the order, except in `PS_OS_CANCELED` / `PS_OS_ERROR`
 * - a fact about the created order, answered for it by
 * `PrestashopOrderStockEffectResolver`.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters
 * @implements {OrderProcessorManagerPort}
 * @implements {OrderCreateStockEffect}
 */
import type { OrderProcessorManagerPort, OrderCreate, OrderRef } from '@openlinker/core/orders';
import type {
  DestinationOptionsReader,
  OrderFulfillmentUpdater,
  OrderStatus,
  MappingOption,
  OrderStatusWriteback,
  OrderLifecycleEvent,
  OrderWritebackResult,
  OrderWritebackWarning,
} from '@openlinker/core/orders';
import type {
  FulfillmentStatusReader,
  FulfillmentStatusSnapshot,
  OrderCreateStockEffect,
} from '@openlinker/core/orders';
import {
  extractTrackingFromCarriers,
  extractTrackingFromOrder,
  mapToFulfillmentStatusSnapshot,
} from '../mappers/prestashop-fulfillment-status.mapper';
import type { IdentifierMappingPort, Connection } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE, readPaymentWritebackConfig } from '@openlinker/core/identifier-mapping';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import type { IPrestashopWebserviceClient } from '../http/prestashop-webservice.client.interface';
import type {
  IPrestashopOpenLinkerModuleClient,
  ImportOrderLinePrice,
} from '../http/prestashop-openlinker-module.client.interface';
import type {
  IPrestashopOrderMapper,
  PrestashopOrder,
  PrestashopOrderCarrier,
} from '../mappers/prestashop.mapper.interface';
import type {
  PrestashopCarrier,
  PrestashopOrderState,
} from '../../domain/types/prestashop-options.types';
import { PRESTASHOP_PAYMENT_MODULES } from '../../domain/types/prestashop-payment-module.types';
import {
  PrestashopResourceNotFoundException,
  PrestashopApiException,
  PrestashopProvisioningException,
  PrestashopTaxRateUnknownException,
  PrestashopCurrencyUnknownException,
} from '@openlinker/integrations-prestashop';
import { Logger, formatBodyForLog } from '@openlinker/shared/logging';
import type { PrestashopCustomerProvisioner } from '../provisioners/prestashop-customer-provisioner';
import type { PrestashopAddressProvisioner } from '../provisioners/prestashop-address-provisioner';
import type { PrestashopCurrencyResolver } from '../provisioners/prestashop-currency-resolver';
import type { PrestashopTaxRateResolver } from '../provisioners/prestashop-tax-rate.resolver';
import type { PrestashopTaxRateUnknown } from '../provisioners/prestashop-tax-rate.types';
import { allocateByLargestRemainder } from '@openlinker/shared/money';
import { isTruthyStateFlag } from '../mappers/prestashop-order-state-semantics';
import {
  externalProductIdOfLine,
  toPrestashopProductAttributeId,
} from '../mappers/prestashop-variant-id';
import { parsePrestashopShopId } from './product-publisher/prestashop-variant-group.policy';
import { derivePrestashopOrderReference } from '../mappers/prestashop-order-reference';
import type { CustomerProjectionRepositoryPort } from '@openlinker/core/customers';
import type { PrestashopConnectionConfig } from '../../domain/types/prestashop-config.types';
import {
  PrestashopOlCarrierMissingException,
  PrestashopOlModuleException,
} from '../../domain/exceptions/prestashop-ol-module.exception';
import { PrestashopAmbiguousWriteException } from '../../domain/exceptions/prestashop-ambiguous-write.exception';
import { PrestashopOrderStateUnresolvedException } from '../../domain/exceptions/prestashop-order-state-unresolved.exception';
import {
  PrestashopOrderStateCatalog,
  type PrestashopOrderStateSnapshot,
} from '../provisioners/prestashop-order-state.catalog';
import { PrestashopOrderStockEffectResolver } from '../provisioners/prestashop-order-stock-effect.resolver';
import { hashEmail } from '@openlinker/shared/config';

/**
 * Whether a caught `importOrder` failure is AMBIGUOUS — a network-level
 * failure (`PrestashopOpenLinkerModuleClient.signedPost` stamps `status: 0`
 * with a `'network: ...'` reason) or a `5xx`-shaped module response — either
 * of which may mean PrestaShop already committed the order despite the
 * client-side failure (#3469 IMPORTANT-1 review). A deterministic 4xx-shaped
 * refusal (bad signature, invalid body, payment module unavailable, …) is
 * NOT ambiguous — PrestaShop's own answer says nothing was created, so no
 * recovery lookup is warranted and the original error should propagate
 * unchanged.
 */
function isAmbiguousModuleFailure(error: unknown): error is PrestashopOlModuleException {
  if (!(error instanceof PrestashopOlModuleException)) {
    return false;
  }
  return error.status === 0 || error.status >= 500;
}

/**
 * Subset of PS `/api/carriers` row fields used by `discoverDynamicCarrierId`.
 * Only `id`, `active`, `deleted` are inspected; the rest of the row (name,
 * delay, etc.) is ignored.
 */
interface PrestashopCarrierRow {
  id: string | number;
  active?: string | number;
  deleted?: string | number;
}

/**
 * Active-window length for a pinned `specific_prices` row's `to` field — a
 * crash fail-safe so an un-deleted pin self-expires rather than lingering. A
 * full day is generous against shop-timezone skew (the order is created seconds
 * after the pin) while still bounding any orphan's active life (#895).
 */
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** PrestaShop module technical names are lowercase `[a-z0-9_]` identifiers. */
const PAYMENT_MODULE_NAME_PATTERN = /^[a-z0-9_]{1,64}$/;

interface ResolvedPayment {
  label: string;
  /** Set only when the mapped value names a payment module (#3988). */
  module?: string;
}

/**
 * The `payment_method` label sent when no payment mapping applies (#3474). It
 * matches the payment module the OL endpoint actually delegates to
 * (`ps_checkpayment`) and is what OpenLinker has always recorded, so an
 * unmapped order is byte-identical to before.
 */
export const DEFAULT_PAYMENT_METHOD_LABEL = 'Check payment';

/**
 * Labels for the neutral payment methods (#3294). Only the three methods the
 * source positively identified have one; `unknown` deliberately has none so it
 * falls through to {@link DEFAULT_PAYMENT_METHOD_LABEL} unchanged.
 */
export const PAYMENT_METHOD_LABELS: Readonly<Record<string, string>> = {
  cash_on_delivery: 'Cash on delivery',
  bank_transfer: 'Bank transfer',
  online: 'Online payment',
};

/**
 * PrestaShop Order Processor Manager Adapter
 *
 * Handles order creation in PrestaShop via WebService API.
 */
export class PrestashopOrderProcessorManagerAdapter
  implements
    OrderProcessorManagerPort,
    DestinationOptionsReader,
    OrderFulfillmentUpdater,
    OrderStatusWriteback,
    FulfillmentStatusReader,
    OrderCreateStockEffect
{
  private readonly logger = new Logger(PrestashopOrderProcessorManagerAdapter.name);

  private readonly stockEffect: PrestashopOrderStockEffectResolver;

  /**
   * The order this instance last created (or recovered) and its PrestaShop
   * product ids - what {@link lowersStockOnOrderCreate} answers about. Per
   * instance because core asks the very adapter it created the order with,
   * and a fresh adapter is built per resolution (see `orderStates` below).
   */
  private lastCreatedOrder: { orderId: string; productIds: string[] } | null = null;

  /** The answer for {@link lastCreatedOrder}, read once. */
  private lastCreatedOrderLowersStock: Promise<boolean> | null = null;

  /**
   * Per-instance cache of the shop's own `order_states` rows (#2607), used in
   * both directions: reading what an order's `current_state` means (#834) and
   * choosing which state to write for a neutral status. No default-install id
   * is assumed in either direction.
   *
   * Lifetime contract (verified against
   * `libs/core/src/integrations/application/services/integrations.service.ts`):
   * `IntegrationsService.getCapabilityAdapter` constructs a fresh adapter
   * via the factory resolver on every call - no instance cache. The
   * branch-1 sync service (#834) resolves this adapter once per page and
   * reuses it for every record in the page, so this cache amortises one
   * `order_states` WS call across the whole page and is discarded when
   * the sync invocation returns. If a future refactor of
   * `getCapabilityAdapter` introduces adapter-instance caching across
   * ticks, revisit this cache - operator-added PS states would persist
   * stale here.
   */
  private readonly orderStates: PrestashopOrderStateCatalog;

  constructor(
    private readonly httpClient: IPrestashopWebserviceClient,
    private readonly identifierMapping: IdentifierMappingPort,
    private readonly orderMapper: IPrestashopOrderMapper,
    private readonly connection: Connection,
    private readonly customerProvisioner: PrestashopCustomerProvisioner,
    private readonly addressProvisioner: PrestashopAddressProvisioner,
    private readonly currencyResolver: PrestashopCurrencyResolver,
    private readonly customerProjectionRepository: CustomerProjectionRepositoryPort,
    // OL PrestaShop module client for HMAC-signed sidecar writes (#516).
    private readonly openlinkerModuleClient: IPrestashopOpenLinkerModuleClient,
    // Resolves the destination product's tax rate so buyer-paid gross line
    // prices can be pinned net via `specific_prices` (#895 / ADR-014).
    private readonly taxRateResolver: PrestashopTaxRateResolver,
    private readonly mappingConfigService?: IMappingConfigService
  ) {
    this.orderStates = new PrestashopOrderStateCatalog(httpClient, connection.id);
    this.stockEffect = new PrestashopOrderStockEffectResolver(httpClient, connection.id);
  }

  /**
   * `OrderCreateStockEffect`: whether the order this adapter just created
   * lowered PrestaShop's stock. Answered for that order, from the state
   * PrestaShop actually created it in, because the shop has no setting that
   * decides it (`PS_STOCK_MANAGEMENT` does not gate the decrement).
   *
   * `false` when this instance created no order - core also asks after a
   * skipped create (the order already existed from an earlier run), and this
   * instance has no record of that order, so its holds stay until dispatch
   * rather than being consumed on a guess.
   */
  async lowersStockOnOrderCreate(): Promise<boolean> {
    const created = this.lastCreatedOrder;
    if (created === null) {
      return false;
    }
    this.lastCreatedOrderLowersStock ??= this.stockEffect.lowersStock(
      created.orderId,
      created.productIds
    );
    return this.lastCreatedOrderLowersStock;
  }

  async createOrder(order: OrderCreate): Promise<OrderRef> {
    // Cleared first so a create that fails part-way can never leave an earlier
    // order's answer standing.
    this.lastCreatedOrder = null;
    this.lastCreatedOrderLowersStock = null;

    this.logger.log(
      `Creating PrestaShop order: orderNumber=${order.orderNumber || 'N/A'}, ` +
        `status=${order.status}, items=${order.items.length}, total=${order.totals.total} ${order.totals.currency}`
    );

    // #3474 — this used to log the WHOLE order via JSON.stringify(order),
    // which includes buyer name, street address, phone and tax id, and did
    // so unconditionally (OL_STORE_PII governs what OpenLinker PERSISTS, not
    // what an adapter may log). Log a redacted projection instead — ids,
    // counts and totals are enough to diagnose a create without ever writing
    // a name, address, phone or tax id to the log.
    this.logger.debug(
      `order (redacted): customerId=${order.customerId ?? '<none>'} ` +
        `items=${order.items.length} productIds=${JSON.stringify(order.items.map((i) => i.productId))} ` +
        `hasShippingAddress=${Boolean(order.shippingAddress)} hasBillingAddress=${Boolean(order.billingAddress)} ` +
        `totals=${JSON.stringify(order.totals)}`
    );

    // Step 0: Refuse an order that carries no currency, before ANY PrestaShop
    // write (#2139).
    //
    // This used to read `order.totals.currency || 'EUR'`, while the snapshot
    // path defaults the field to `''` (`order-from-ready-snapshot.ts`) - so an
    // order that carried no currency asked the shop for EUR, and on a shop
    // where EUR is active that resolved to a real-but-wrong id without ever
    // reaching the resolver's own guards. The line amounts pinned downstream
    // are the buyer-paid source numerals (#895 / ADR-014), so the order would
    // be booked with the right numbers under the wrong denomination.
    //
    // The check is pure - it reads only fields this method already holds on
    // entry - so it sits ahead of guest-customer provisioning (Step 2) and
    // address provisioning (Step 3). Both create real PrestaShop rows, and a
    // refusal must not leave any behind. The resolver-side refusal cannot be
    // hoisted the same way: it needs the shop read, so it stays at Step 4.
    //
    // `?? ''` before `.trim()` is defensive against untyped snapshot JSON;
    // `OrderTotals.currency` is a required `string` and the real-world value
    // is `''`, not `undefined`.
    const currencyCode = (order.totals.currency ?? '').trim();
    if (currencyCode === '') {
      throw new PrestashopCurrencyUnknownException(
        `Order ${order.orderNumber || '(no reference)'}: no currency - the source ` +
          `order carries no ISO 4217 code, so its PrestaShop currency cannot be ` +
          `resolved. No order was created.`,
        undefined,
        this.connection.id
      );
    }

    // Cart-scoped `specific_prices` rows created to pin line prices (#895).
    // Declared outside the try so the success path and the catch can both
    // best-effort clean them up. They're transient (the price is materialised
    // into `order_detail` at POST /orders); cart-scoped so they never affect
    // another cart, and carry a short `to`-expiry as a crash fail-safe.
    const pinnedPriceIds: Array<string | number> = [];

    try {
      // Step 1: Resolve each line to the shop's product and combination. It
      // reads only OpenLinker's own mappings, so it runs before the customer
      // and address steps, which create shop rows a refused line would leave
      // behind.
      const { externalProductIds, externalVariantIds } = await this.resolveLineIds(order);
      this.logger.debug(
        `Resolved ${externalProductIds.size} product IDs and ${externalVariantIds.size} variant IDs`
      );

      // Step 2: Resolve or provision customer in PrestaShop
      let externalCustomerId: string | number;
      if (order.customerId) {
        const externalIds = await this.identifierMapping.getExternalIds(
          CORE_ENTITY_TYPE.Customer,
          order.customerId
        );
        const prestashopCustomerId = externalIds.find(
          (e: { connectionId: string }) => e.connectionId === this.connection.id
        );

        if (prestashopCustomerId) {
          // Mapping exists, use it
          externalCustomerId = prestashopCustomerId.externalId;
          this.logger.debug(`Resolved customer ID: ${order.customerId} → ${externalCustomerId}`);
        } else {
          // Mapping missing - provision guest customer
          this.logger.debug(
            `Customer mapping not found for ${order.customerId}, provisioning guest customer in PrestaShop`
          );

          // Get customer email from projection
          const customerProjection = await this.customerProjectionRepository.findById(
            order.customerId
          );
          if (!customerProjection || !customerProjection.normalizedEmail) {
            throw new PrestashopApiException(
              `Cannot provision customer: customer projection not found or email missing for ${order.customerId}`,
              undefined,
              undefined
            );
          }

          // Extract name from order addresses if available
          const firstName =
            order.shippingAddress?.firstName || order.billingAddress?.firstName || null;
          const lastName =
            order.shippingAddress?.lastName || order.billingAddress?.lastName || null;

          // Normalize email and compute hash for lock key
          const normalizedEmail = customerProjection.normalizedEmail;
          const emailHash = hashEmail(normalizedEmail);

          // Get connection config (already validated by factory)
          const connectionConfig = this.connection.config as unknown as PrestashopConnectionConfig;

          // Provision guest customer
          const provisionedCustomerId = await this.customerProvisioner.resolveOrCreateGuestCustomer(
            order.customerId,
            normalizedEmail,
            emailHash,
            firstName,
            lastName,
            this.connection.id,
            this.httpClient,
            connectionConfig,
            this.identifierMapping
          );

          externalCustomerId = provisionedCustomerId;
          this.logger.log(
            `Provisioned guest customer in PrestaShop: ${order.customerId} → ${externalCustomerId}`
          );
        }
      } else {
        // PrestaShop requires a customer ID. Customer should be resolved upstream by identity resolver.
        throw new PrestashopApiException(
          'Customer ID is required for PrestaShop order creation. ' +
            'Ensure customer identity is resolved before order creation.',
          undefined,
          undefined
        );
      }


      // Step 3: Resolve or provision addresses in PrestaShop
      let externalShippingAddressId: string | number | undefined;
      let externalBillingAddressId: string | number | undefined;

      // Get connection config (already validated by factory)
      const connectionConfig = this.connection.config as unknown as PrestashopConnectionConfig;

      if (order.shippingAddress && order.customerId) {
        externalShippingAddressId = await this.addressProvisioner.resolveOrCreateAddress(
          order.customerId,
          String(externalCustomerId),
          order.shippingAddress,
          'shipping',
          this.connection.id,
          this.httpClient,
          connectionConfig,
          this.customerProjectionRepository,
          // Locker code goes onto the *shipping* address; the billing address
          // (if any) stays the buyer's home and shouldn't carry pickup-point info.
          order.pickupPoint
        );
        this.logger.debug(`Resolved shipping address ID: ${externalShippingAddressId}`);
      }

      if (order.billingAddress && order.customerId) {
        externalBillingAddressId = await this.addressProvisioner.resolveOrCreateAddress(
          order.customerId,
          String(externalCustomerId),
          order.billingAddress,
          'billing',
          this.connection.id,
          this.httpClient,
          connectionConfig,
          this.customerProjectionRepository
        );
        this.logger.debug(`Resolved billing address ID: ${externalBillingAddressId}`);
      }

      // Step 4: Resolve the currency ID. `currencyCode` is non-empty by the
      // Step 0 guard above; an ISO the shop does not carry, or a row with an
      // unusable id, is refused by the resolver itself (#2139).
      const externalCurrencyId = await this.currencyResolver.resolveCurrencyId(
        currencyCode,
        this.connection.id,
        this.httpClient
      );
      this.logger.debug(`Resolved currency ID: ${currencyCode} → ${externalCurrencyId}`);

      // Step 5: Get language ID from connection config
      const config = this.connection.config as unknown as PrestashopConnectionConfig;
      // Support both preferredLanguageId (new) and langId (deprecated, backward compatibility)
      const configLangId: number | undefined = config.preferredLanguageId ?? config.langId;
      const externalLangId: number = configLangId ?? 1; // Default to 1 if not specified
      this.logger.debug(`Using language ID: ${externalLangId} (from connection config)`);

      // Step 5b: Discover the OL Dynamic carrier id up front (#516). It's
      // used for two things in the new flow: (1) as the runtime fallback in
      // the resolution chain when neither mapping nor defaultCarrierId
      // resolves (R5 / IMP-1), and (2) to decide whether to write the
      // sidecar row before POST /orders. Discovery throws
      // PrestashopOlCarrierMissingException if the OL module isn't installed
      // — operator-actionable, aborts the sync cleanly before any PS write.
      const olDynamicCarrierId = await this.discoverDynamicCarrierId();

      // Step 5c: Resolve carrier id for #455 — carrier mapping at the destination.
      const externalCarrierId = await this.resolveExternalCarrierId(
        order,
        config,
        olDynamicCarrierId
      );

      // Step 5d: derive the PrestaShop-safe order reference (#3473) — at most
      // `PRESTASHOP_ORDER_REFERENCE_MAX_LENGTH` characters, so what is SENT to
      // `importorder` and what the recovery lookup below SEARCHES BY can never
      // disagree. A 36-character Allegro checkoutFormId sent verbatim is
      // stored truncated by `ps_orders.reference` (VARCHAR(9), non-strict
      // MySQL), so an exact lookup on the full value never matched it.
      const referenceKey = order.orderNumber
        ? derivePrestashopOrderReference(order.orderNumber)
        : undefined;

      // Without an orderNumber the reference recovery below is unavailable AND
      // validateOrder mints its own random reference. Source orders always carry
      // an orderNumber (e.g. Allegro checkoutFormId), so this is a
      // should-not-happen guard — warn so the drift is detectable. The
      // OrderSyncService lock + source-id mapping remain the primary idempotency.
      if (!order.orderNumber) {
        this.logger.warn(
          `createOrder invoked without order.orderNumber (connection=${this.connection.id}) ` +
            `— reference-based duplicate recovery is unavailable; relying on OrderSyncService ` +
            `lock + source-id mapping for idempotency.`
        );
      }

      // PS-side duplicate recovery (defense-in-depth, retained per #909): the
      // adapter creates unconditionally — idempotency proper (skip-if-exists +
      // the external↔internal mapping write) is owned by OrderSyncService under
      // a per-(order, destination) lock. This reference lookup only recovers the
      // existing order on a retry whose earlier attempt's response was lost
      // after PrestaShop already committed it.
      //
      // Runs BEFORE cart, sidecar and pin creation (#3473) — moved here from
      // just ahead of the import call, where every retry that found nothing
      // (because the earlier attempt's exact-reference lookup missed a
      // truncated match) had already created — and abandoned — a fresh cart,
      // sidecar row and set of `specific_prices` pins on its way to
      // discovering the reuse candidate too late to avoid them.
      const preexistingOrder = referenceKey
        ? await this.findExistingOrderByReference(referenceKey)
        : null;

      let externalOrderId: string;
      let resolvedReference: string;

      if (preexistingOrder) {
        externalOrderId = String(preexistingOrder.id);
        resolvedReference = preexistingOrder.reference || referenceKey || externalOrderId;
        this.logger.log(
          `Reusing existing PrestaShop order by reference=${referenceKey}: externalOrderId=${externalOrderId}`
        );
      } else {
        // Step 6: Create cart in PrestaShop (required for order creation).
        // The carrier MUST be set on the cart, not just the order body — PS
        // resolves the order's id_carrier from the cart at POST /orders time
        // and ignores the order body's field (#503).
        this.logger.debug(`Creating cart in PrestaShop for order creation`);
        const prestashopCartData = this.orderMapper.mapCartCreate(
          order,
          externalCustomerId,
          externalProductIds,
          externalVariantIds,
          externalShippingAddressId,
          externalBillingAddressId,
          externalCurrencyId,
          externalLangId,
          externalCarrierId
        );

        let externalCartId: string | number;
        try {
          const createdCart = await this.httpClient.createResource<{ id: string | number }>(
            'carts',
            prestashopCartData
          );
          externalCartId = createdCart.id;
          this.logger.debug(`PrestaShop cart created successfully: cartId=${externalCartId}`);
        } catch (cartError) {
          const errorMessage = cartError instanceof Error ? cartError.message : String(cartError);
          this.logger.error(`Failed to create cart in PrestaShop: ${errorMessage}`);
          // The cause keeps the status so the retry classifier can defer a
          // throttled or unavailable shop (#3984). A cart is a pre-order
          // artefact (a repeat leaves at most an orphan cart, and order
          // duplication is guarded by the reference lookup), so the client's
          // "ambiguous write" marker is deliberately dropped here: it would
          // otherwise veto the deferral for a write that is safe to repeat. The
          // response body is left out on purpose too: classification needs only
          // the status and Retry-After, and the body (already logged by the
          // client) is shop-controlled text we do not copy onto a second error.
          throw new PrestashopProvisioningException(
            `Failed to create cart in PrestaShop: ${errorMessage}`,
            undefined,
            undefined,
            undefined,
            undefined,
            cartError instanceof PrestashopApiException
              ? new PrestashopApiException(
                  cartError.message,
                  cartError.statusCode,
                  undefined,
                  cartError.connectionId,
                  cartError.retryAfterSeconds
                )
              : undefined
          );
        }

        // Step 6.5: Sidecar write for the OL Dynamic carrier path (#516).
        // When the resolved carrier matches the OL Dynamic carrier id, write
        // the buyer-paid amount into the module's sidecar table BEFORE
        // POST /orders so PS can read the authoritative value via
        // getOrderShippingCostExternal() at order-total time. Static PS
        // carriers don't need this — PS computes shipping from their own
        // range tables. Throws PrestashopOlModuleException on non-2xx
        // (NOT best-effort; abort before order create rather than ship at
        // zero).
        if (externalCarrierId === olDynamicCarrierId) {
          const idCart = Number.parseInt(String(externalCartId), 10);
          // Free-text debug label — not load-bearing. We don't know the source
          // platform type from OrderSourceRef (only `connectionId` + `eventId`),
          // so the label leans on whichever neutral identifier is available.
          const sourceLabel = order.source
            ? `connection:${order.source.connectionId}` +
              (order.source.eventId ? `:event:${order.source.eventId}` : '') +
              (order.orderNumber ? `:order:${order.orderNumber}` : '')
            : order.orderNumber
              ? `order:${order.orderNumber}`
              : undefined;
          // The OL Dynamic carrier carries no tax group, so PrestaShop adds no
          // tax to this amount: it must be what the buyer PAID for shipping.
          // A net-priced source (WooCommerce, PrestaShop) states that in
          // `shippingGross`; writing its net `shipping` here booked the order
          // short by the shipping VAT (ADR-077 audit).
          const buyerPaidShipping =
            order.totals.shippingGross ??
            (order.totals.taxTreatment === 'exclusive' ? null : order.totals.shipping);
          if (buyerPaidShipping === null) {
            throw new PrestashopTaxRateUnknownException(
              `Cannot create PrestaShop order: the source reports shipping without tax and no ` +
                `tax-included shipping amount, so the price the buyer paid for shipping is ` +
                `unknown. No order was created.`,
              undefined,
              this.connection.id
            );
          }
          await this.openlinkerModuleClient.writeCartShipping({
            idCart,
            amountTaxExcl: buyerPaidShipping,
            amountTaxIncl: buyerPaidShipping,
            source: sourceLabel,
          });
          this.logger.debug(
            `OL sidecar written: idCart=${idCart} amountTaxIncl=${buyerPaidShipping} ` +
              `source=${sourceLabel ?? '<none>'}`
          );
        }

        // Step 6.6: Resolve every line's buyer-paid (source-authoritative) net
        // unit price, to be pinned as cart-scoped `specific_prices` before the
        // order is created (#895 / ADR-014). PS prices the order's
        // `order_detail` from the cart; without
        // this it would use the catalog price and land the order in
        // `Payment error`. Per the createOrder invariant, a line we cannot pin
        // MUST fail (throw) rather than silently mis-price — `pinLinePrices`
        // records created ids into `pinnedPriceIds` as it goes, so the outer
        // catch cleans up any partial pins before the error propagates.
        const linePins = await this.resolveLinePins(order, externalProductIds, externalVariantIds);

        // A module that advertises `line_prices` pins the whole set inside the
        // order-import request below, which is two fewer Webservice calls per
        // line - sixteen of twenty-seven on an eight-line order (#2597). The
        // capability is learned from a previous import response, so the first
        // order after a restart still takes this path.
        const moduleWritesLinePins =
          linePins.length > 0 && this.openlinkerModuleClient.supportsLinePrices();
        if (linePins.length > 0 && !moduleWritesLinePins) {
          await this.postLinePins(
            linePins,
            externalCartId,
            externalCustomerId,
            externalCurrencyId,
            pinnedPriceIds
          );
        }

        // Step 7+8: Create the order through PrestaShop's canonical flow —
        // PaymentModule::validateOrder via the OL module's `importorder` endpoint
        // (ADR-016 / #905), NOT the raw WS POST /orders, which bypasses
        // validateOrder and silently drops the carrier + recomputes shipping
        // (root of #503/#467/#513/#898). The cart (carrier + delivery address),
        // the OL sidecar (#516), and the cart-scoped specific_prices (#895) are
        // already in place; the module sets the cart's delivery_option then calls
        // validateOrder with $dont_touch_amount so OL's total is authoritative.
        const stateId = await this.resolveStateId(order.status);
        await this.warnIfUnpaidOrderBooksAsSettled(order, stateId);

        // Reconciliation sanity-check (ADR-016): `amountPaid` is sent with
        // `$dont_touch_amount=true`, so PS records it verbatim as `total_paid_real`
        // while `total_paid` is recomputed from the cart (pinned lines + sidecar
        // shipping). If the two diverge, validateOrder re-raises the exact
        // "X paid instead of Y" Payment-error banner #898 set out to kill. We
        // can't see the PS-side cart total without a round-trip, but we CAN catch
        // the common cause — an order-level discount/adjustment not represented in
        // `subtotal + shipping` — from OrderCreate's own totals. Warn (not throw):
        // this is observability, the int-spec is the hard gate.
        const expectedCartTotal = order.totals.subtotal + order.totals.shipping;
        if (Math.abs(expectedCartTotal - order.totals.total) > 0.01) {
          this.logger.warn(
            `Order total reconciliation drift for orderNumber=${order.orderNumber ?? 'N/A'}: ` +
              `subtotal(${order.totals.subtotal}) + shipping(${order.totals.shipping}) = ${expectedCartTotal} ` +
              `≠ total(${order.totals.total}). validateOrder may flag a payment mismatch — ` +
              `an order-level discount/adjustment is likely not reflected in the rebuilt cart.`
          );
        }

        // Resolved BEFORE the try: it never throws, and a lookup failure must
        // not be mistaken for an import failure by the ambiguous-write handling.
        const payment = await this.resolvePayment(order);

        this.logger.debug(`Submitting order import (validateOrder) request to PrestaShop`);
        try {
          const imported = await this.openlinkerModuleClient.importOrder({
            idCart: Number.parseInt(String(externalCartId), 10),
            idOrderState: stateId,
            amountPaid: order.totals.total,
            // The order's display label (`orders.payment`). The operator's
            // payment mapping (#3474) decides it; `DEFAULT_PAYMENT_METHOD_LABEL`
            // is what the WS path recorded.
            paymentMethod: payment.label,
            // The mapped payment MODULE (#3988), so `orders.module` is it and
            // not the endpoint's `ps_checkpayment` default. An older OL module
            // ignores the field and keeps the default module.
            ...(payment.module ? { paymentModule: payment.module } : {}),
            orderReference: referenceKey ?? '',
            ...(moduleWritesLinePins ? { linePrices: linePins } : {}),
          });
          externalOrderId = String(imported.idOrder);
          resolvedReference = imported.reference;
          this.logger.log(
            `PrestaShop order created via validateOrder: externalOrderId=${externalOrderId} ` +
              `reference=${resolvedReference} alreadyExisted=${imported.alreadyExisted}`
          );
        } catch (createError) {
          const msg = createError instanceof Error ? createError.message : String(createError);
          this.logger.error(
            `Failed to create order via OL module importOrder: ${formatBodyForLog(msg)}`
          );

          // #3469 IMPORTANT-1 review — importOrder is a non-idempotent write
          // with no internal retry (PrestashopOpenLinkerModuleClient.signedPost
          // makes exactly one attempt). An AMBIGUOUS failure (network, or a
          // 5xx-shaped module response) may mean PrestaShop already
          // committed the order — the same condition #3473's recovery
          // lookup exists to resolve, just discovered a moment later than
          // the pre-cart-creation check. Try it again, once, before giving
          // up: this call's own importOrder may be the one that actually
          // created the order, not merely a retry of an earlier attempt.
          if (isAmbiguousModuleFailure(createError) && referenceKey) {
            const recovered = await this.findExistingOrderByReference(referenceKey);
            if (recovered) {
              this.logger.log(
                `Recovered PrestaShop order after an ambiguous importOrder failure: ` +
                  `reference=${referenceKey} externalOrderId=${recovered.id}`
              );
              externalOrderId = String(recovered.id);
              resolvedReference = recovered.reference || referenceKey || externalOrderId;
              // Deliberately does NOT throw — falls through past this
              // try/catch to the post-creation cleanup + return below,
              // exactly as the pre-existing `if (preexistingOrder)` branch
              // does.
            } else {
              // Recovery failed too — raised non-retryable (not the bare
              // createError) so a job-level retry does not re-send the same
              // importOrder call: it already tried to recover once here, and
              // a blind repeat can only either duplicate the order (if it DID
              // commit and the lookup missed it — e.g. a transient read
              // failure) or fail identically (if it genuinely never
              // committed). Either way this needs an operator, not another
              // attempt.
              throw new PrestashopAmbiguousWriteException(
                msg,
                'POST',
                'importorder',
                createError instanceof PrestashopOlModuleException ? createError.status : undefined
              );
            }
          } else {
            throw createError;
          }
        }
      }

      // Order created; PS computed shipping totals via the resolved carrier
      // — no reconcile needed post-#516. The OL Dynamic carrier path wrote
      // its sidecar row at Step 6.5; static carriers price from PS's own
      // zone tables. The external↔internal order mapping is persisted by
      // OrderSyncService under the per-(order, destination) lock (#909).

      // The line prices are now materialised into `order_detail`; the pin rows
      // have served their purpose. Best-effort cleanup (never throws).
      await this.cleanupPinnedPrices(pinnedPriceIds);

      this.lastCreatedOrder = {
        orderId: externalOrderId,
        productIds: [...externalProductIds.values()].map(String),
      };

      // Step 9: Return the destination-native external order id (#909).
      return {
        orderId: externalOrderId,
        orderNumber: resolvedReference || order.orderNumber || externalOrderId,
      };
    } catch (error) {
      // Best-effort cleanup on the failure path too — the short `to`-expiry
      // bounds the harm of any pin row we can't delete here.
      await this.cleanupPinnedPrices(pinnedPriceIds);
      if (
        error instanceof PrestashopResourceNotFoundException ||
        error instanceof PrestashopApiException ||
        error instanceof PrestashopProvisioningException ||
        // Re-thrown unchanged so the operator-facing message reaches
        // `syncStatus[].error` verbatim: the wrapping below would prepend 35
        // characters and push the product identity out of every truncated
        // surface that renders it (#2052 — see `taxRateUnknownError`).
        error instanceof PrestashopTaxRateUnknownException ||
        // Same reason as in `updateFulfillment`: the classifier keys on the
        // class, so wrapping it would cost the refusal its terminal handling.
        error instanceof PrestashopOrderStateUnresolvedException ||
        // Same contract for the currency refusal (#2139). What it buys today is
        // the operator-facing message: wrapping prepends 35 characters and
        // pushes the currency identity out of the truncated surfaces. It also
        // preserves the class the retry classifier keys on - which the shipped
        // caller chain does not currently consult, since `OrderSyncService`
        // reduces a per-destination create rejection to its message under
        // `Promise.allSettled` and `OrderIngestionService` records it without
        // rethrowing, so the job succeeds and is never retried. Preserved for
        // correctness, and for the day the failure does reach the retry path.
        error instanceof PrestashopCurrencyUnknownException
      ) {
        throw error;
      }

      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to create PrestaShop order: ${errorMessage}`, error);
      throw new PrestashopApiException(
        `Failed to create PrestaShop order: ${errorMessage}`,
        undefined,
        undefined,
        undefined,
        undefined,
        error
      );
    }
  }

  /**
   * Resolve each order line to the shop's product and combination (#4773).
   *
   * A product the shop holds in its own catalogue has the `Product` /
   * `ProductVariant` mappings its catalogue sync wrote, and that answer comes
   * first, so such a product resolves exactly as before. A product OpenLinker
   * published to the shop has neither: its only record is the `ShopProduct`
   * mapping the publish wrote for the variant. It names the shop product, and
   * for a variant published as a combination also the combination
   * (`{productId}:{combinationId}`, #4728). That record is keyed on the variant,
   * so a line with no variant cannot use it: the base product of a product with
   * a choice is not the item the buyer ordered.
   *
   * A published variant's shop product is stored under the variant id, because
   * two variants of one product can be two shop products
   * (see {@link externalProductIdOfLine}).
   */
  private async resolveLineIds(order: OrderCreate): Promise<{
    externalProductIds: Map<string, string | number>;
    externalVariantIds: Map<string, string | number>;
  }> {
    const externalProductIds = new Map<string, string | number>();
    const externalVariantIds = new Map<string, string | number>();

    for (const item of order.items) {
      const catalogueProductId = await this.findExternalId(
        CORE_ENTITY_TYPE.Product,
        item.productId
      );
      if (catalogueProductId !== undefined) {
        externalProductIds.set(item.productId, catalogueProductId);
        if (item.variantId) {
          const catalogueVariantId = await this.findExternalId(
            CORE_ENTITY_TYPE.ProductVariant,
            item.variantId
          );
          if (catalogueVariantId === undefined) {
            // #3472 — a genuinely missing mapping used to fall through silently
            // and `toPrestashopProductAttributeId(undefined)` collapsed it to 0
            // ("no combination"), so a size-M order for a product WITH
            // combinations was created against the base/default combination:
            // the wrong item, the wrong stock decrement, possibly the wrong
            // price, with no error raised. `0` is legitimate only for the
            // synthetic simple-product marker (#923, `product:<n>`), which
            // always HAS a mapping — this branch is reached only when no
            // mapping exists at all, so it is always the error case.
            throw new PrestashopApiException(
              `Variant not found in PrestaShop: ${item.variantId} (no external ID mapping ` +
                `for connection ${this.connection.id}) — refusing to create the order against ` +
                `the base product instead of the requested combination.`,
              undefined,
              undefined
            );
          }
          externalVariantIds.set(item.variantId, catalogueVariantId);
        }
        continue;
      }

      const published = item.variantId
        ? parsePrestashopShopId(
            await this.findExternalId(CORE_ENTITY_TYPE.ShopProduct, item.variantId)
          )
        : null;
      if (item.variantId === undefined || published === null) {
        throw new PrestashopApiException(
          `Product not found in PrestaShop: ${item.productId} (no external ID mapping for connection ${this.connection.id})`,
          undefined,
          undefined
        );
      }
      externalProductIds.set(item.variantId, published.productId);
      if (published.combinationId !== undefined) {
        externalVariantIds.set(item.variantId, published.combinationId);
      }
    }

    return { externalProductIds, externalVariantIds };
  }

  /** This connection's external id for an OpenLinker id, if it has one. */
  private async findExternalId(
    entityType: string,
    internalId: string
  ): Promise<string | undefined> {
    const externalIds = await this.identifierMapping.getExternalIds(entityType, internalId);
    return externalIds.find((e: { connectionId: string }) => e.connectionId === this.connection.id)
      ?.externalId;
  }

  /**
   * Pin each order line to its buyer-paid (source-authoritative) price via a
   * cart-scoped `specific_prices` row, so PrestaShop values the order's
   * `order_detail` at the marketplace price instead of the catalog price
   * (#895 / ADR-014).
   *
   * `specific_prices.price` is tax-EXCLUDED. When the source reports GROSS
   * prices (`taxTreatment` `inclusive`, or unset — the marketplace default) the
   * gross is converted to net using the destination product's own tax rate, so
   * PS re-grosses it back to the buyer-paid amount. A rate the resolver cannot
   * determine throws (#2052) — see {@link taxRateUnknownError}; pinning
   * `net = gross` in that case lets PS add its own VAT on top and creates an
   * order costing more than the buyer paid. When the source reports NET
   * (`exclusive`) the price is pinned as-is and no rate is read at all. The
   * buyer-paid product subtotal is apportioned across lines with a
   * largest-remainder allocation so the pinned lines sum exactly to the
   * authoritative total under rounding.
   *
   * This resolves the net unit price of every line and returns it. Who writes
   * it depends on the shop's module: a build that advertises `line_prices`
   * takes the whole set inside the order-import request it already receives
   * (#2597), and only an older one needs the two Webservice calls per line that
   * {@link postLinePins} makes. Per the createOrder invariant (ADR-014), a line
   * whose price cannot be resolved throws either way — a silently-unpinned line
   * would be priced from the catalog and land the order in `Payment error`,
   * which is the bug this fixes.
   */
  private async resolveLinePins(
    order: OrderCreate,
    externalProductIds: Map<string, string | number>,
    externalVariantIds: Map<string, string | number>
  ): Promise<ImportOrderLinePrice[]> {
    if (order.items.length === 0) {
      return [];
    }

    const pins: ImportOrderLinePrice[] = [];

    // `exclusive` → already net; everything else (`inclusive`/unset) → gross,
    // convert to net. Marketplace orders are gross, so unset defaults to gross.
    // A future NET source that omits `taxTreatment` would be mis-converted —
    // tracked as the deferred `tax?`/treatment hardening in ADR-014.
    const convertGrossToNet = order.totals.taxTreatment !== 'exclusive';
    const deliveryCountryIso = order.shippingAddress?.country;

    // Apportion the gross product subtotal across lines (minor units) so the
    // pinned lines sum exactly to the authoritative total. NOTE: the pinned
    // price is per-UNIT, so for a multi-quantity line a 1-cent line residual
    // becomes sub-cent per unit and PS may round it away when it re-grosses
    // unit × qty — the order total can still differ by a per-line rounding cent
    // (asserted within tolerance by the int-spec, not bit-exact).
    const subtotalMinor = Math.round(order.totals.subtotal * 100);
    const weightsMinor = order.items.map((item) => Math.round(item.price * item.quantity * 100));
    const lineGrossMinor = allocateByLargestRemainder(subtotalMinor, weightsMinor);

    // PrestaShop prices a cart by (product, combination), so two order lines
    // sharing that key (a free gift of a product the buyer also paid for) are
    // ONE cart row and can carry only ONE pin. They are merged here into one
    // group whose unit price is the quantity-weighted mean: group gross / group
    // quantity. When that does not divide exactly in minor units, the six-decimal
    // net unit price carries the remainder (error under qty * 5e-7), which PS
    // rounds away when it re-grosses unit * quantity at the currency precision.
    interface PinGroup {
      productId: string | number;
      variantId: number;
      quantity: number;
      grossMinor: number;
      sku?: string;
    }
    const groups = new Map<string, PinGroup>();
    for (let index = 0; index < order.items.length; index++) {
      const item = order.items[index];
      if (item.quantity <= 0) {
        continue;
      }
      const externalProductId = externalProductIdOfLine(item, externalProductIds);
      if (externalProductId === undefined) {
        continue; // resolution already guaranteed this in Step 1
      }
      // Coerce the per-connection external variant id to a numeric PrestaShop
      // `id_product_attribute`. Simple products map to a synthetic-variant
      // marker (`product:<n>`), which PS 400-rejects as a non-numeric
      // `id_product_attribute` — collapse it (and any unmapped variant) to 0,
      // matching the order/cart mapper (#923).
      const externalVariantId = Number(
        toPrestashopProductAttributeId(
          item.variantId ? externalVariantIds.get(item.variantId) : undefined
        )
      );
      const key = `${String(externalProductId)}:${externalVariantId}`;
      const existing = groups.get(key);
      if (existing === undefined) {
        groups.set(key, {
          productId: externalProductId,
          variantId: externalVariantId,
          quantity: item.quantity,
          grossMinor: lineGrossMinor[index],
          ...(item.sku !== undefined ? { sku: item.sku } : {}),
        });
      } else {
        existing.quantity += item.quantity;
        existing.grossMinor += lineGrossMinor[index];
      }
    }

    for (const group of groups.values()) {
      const externalProductId = group.productId;
      const externalVariantId = group.variantId;
      const grossUnit = group.grossMinor / 100 / group.quantity;
      let rate = 0;
      if (convertGrossToNet) {
        const resolution = await this.taxRateResolver.resolveProductTaxRate(
          externalProductId,
          deliveryCountryIso,
          this.connection.id,
          this.httpClient
        );
        if (resolution.kind === 'unknown') {
          // Fail loudly (createOrder invariant, ADR-014 / #2052). Pinning
          // `net = gross` here is what made PrestaShop add its own VAT on top
          // and create an order costing more than the buyer paid — a wrong
          // order is worse than no order, and no order was created yet.
          throw this.taxRateUnknownError(
            resolution,
            order.totals.currency,
            grossUnit,
            externalProductId,
            group.sku
          );
        }
        rate = resolution.rate;
      }
      const netUnit = grossUnit / (1 + rate);

      pins.push({
        idProduct: Number(externalProductId),
        idProductAttribute: Number(externalVariantId),
        // Six decimals, the same precision the Webservice path pinned with, so
        // the module and the fallback price a line identically.
        price: netUnit.toFixed(6),
      });
      this.logger.debug(
        `Resolved line price: product=${externalProductId} variant=${externalVariantId} ` +
          `grossUnit=${grossUnit.toFixed(4)} rate=${rate} netUnit=${netUnit.toFixed(6)}`
      );
    }

    return pins;
  }

  /**
   * Write the resolved pins as cart-scoped `specific_prices` over the
   * Webservice — the fallback for a shop whose module predates #2597, and two
   * requests per line.
   *
   * Records created ids into `createdIds` so the caller can delete them.
   */
  private async postLinePins(
    pins: ImportOrderLinePrice[],
    externalCartId: string | number,
    externalCustomerId: string | number,
    externalCurrencyId: number | undefined,
    createdIds: Array<string | number>
  ): Promise<void> {
    const toExpiry = this.formatPsDateTime(new Date(Date.now() + ONE_DAY_MS));

    for (const pin of pins) {
      try {
        const createdPrice = await this.httpClient.createResource<{ id: string | number }>(
          'specific_prices',
          {
            // Stringified because that is the shape this resource has always
            // been sent, and the Webservice XML is untyped either way.
            id_product: String(pin.idProduct),
            id_product_attribute: pin.idProductAttribute,
            id_shop: 0,
            id_shop_group: 0,
            id_cart: externalCartId,
            id_currency: externalCurrencyId ?? 0,
            id_country: 0,
            id_group: 0,
            id_customer: externalCustomerId,
            from_quantity: 1,
            price: pin.price,
            reduction: '0',
            reduction_type: 'amount',
            reduction_tax: '0',
            // Not the zero date: a strict MySQL stores it as NULL, and
            // PrestaShop's lookup (`from = zero OR now >= from`) then never
            // matches the row, so the pin is silently ignored and the line is
            // priced from the catalogue. Same value as the module's PIN_FROM.
            from: '2000-01-01 00:00:01',
            to: toExpiry,
          }
        );
        if (createdPrice?.id !== undefined) {
          createdIds.push(createdPrice.id);
        }
      } catch (error) {
        // Fail loudly (createOrder invariant, ADR-014): do NOT let the order be
        // created at the catalog price. Throw so the caller's catch cleans up
        // any pins created so far; this is NOT retried automatically (#3474)
        // — `OrderSyncService.syncOrder` isolates a per-destination
        // `createOrder` failure and reports the sync job as succeeded, so the
        // operator must use the destination Retry action.
        // Surface the upstream PrestaShop body (the real validation reason lives
        // in `responseBody`, not `message`) — capped via `formatBodyForLog` (#923).
        const detail =
          error instanceof PrestashopApiException && error.responseBody
            ? `${error.message} — ${formatBodyForLog(error.responseBody)}`
            : error instanceof Error
              ? error.message
              : String(error);
        throw new PrestashopApiException(
          `Failed to pin source-authoritative price for product ${pin.idProduct}: ${detail}`,
          undefined,
          undefined
        );
      }
    }
  }

  /**
   * Build the exception a caller gets when the destination tax rate is unknown
   * and the buyer-paid gross must be converted to net (#2052).
   *
   * **The message is interface copy, not a log line.** `OrderSyncService`
   * stores `exception.message` verbatim in `syncStatus[].error`, and the
   * frontend renders that string in three places with no translation layer:
   *
   * | Surface | Budget |
   * |---|---|
   * | orders list, Status sub-line (`.orders-status-reason`) | CSS-clipped at 220 px, ~40 characters; full text only in `title=` |
   * | order detail, failed-destination banner | 160 characters |
   * | order detail, Activity timeline | none |
   *
   * The tightest of the three is the *triage* surface, so the product identity
   * leads the sentence — an operator scanning the list has to know WHICH
   * product before knowing what is wrong with it. The product NAME is
   * deliberately left out in favour of the SKU and the PrestaShop product
   * number: those are the two identifiers that lead to the right record in the
   * shop's admin, and a name can eat the whole visible budget on its own.
   * (The 60-character truncation in the jobs list is NOT one of these budgets:
   * a per-destination create failure never reaches a sync job — see
   * `OrderSyncService.syncOrder`, which re-throws only
   * `OrderCreateContendedException`.)
   *
   * The exception CLASS carries the retry decision (see
   * `PrestashopRetryClassifierAdapter`): a `configuration` unknown will not fix
   * itself, so it raises the non-retryable
   * `PrestashopTaxRateUnknownException`; a `transport` unknown is a failed call
   * to PrestaShop and stays a retryable `PrestashopApiException`, carrying the
   * status code the resolver saw so it still classifies downstream.
   */
  private taxRateUnknownError(
    resolution: PrestashopTaxRateUnknown,
    currency: string,
    grossUnit: number,
    externalProductId: string | number,
    sku: string | undefined
  ): Error {
    const productLabel = sku
      ? `PrestaShop product #${externalProductId} (${sku})`
      : `PrestaShop product #${externalProductId}`;

    if (resolution.reason === 'transport') {
      // #3474 — this used to claim "the sync job retries on its own", which
      // is false: `OrderSyncService.syncOrder` isolates a per-destination
      // `createOrder` failure under `Promise.allSettled` and reports the
      // overall sync job as succeeded, so nothing here re-invokes
      // `createOrder` automatically. An operator reading the old message
      // waited for a retry that was never going to happen.
      return new PrestashopApiException(
        `${productLabel}: tax rate could not be read - ${resolution.evidence}. ` +
          `No order was created. This is not retried automatically — use the destination ` +
          `Retry action on the order once the read succeeds.`,
        resolution.statusCode,
        undefined,
        this.connection.id
      );
    }

    return new PrestashopTaxRateUnknownException(
      `${productLabel}: tax rate unknown - ${resolution.evidence}. Refusing to pin ` +
        `${currency} ${grossUnit.toFixed(2)} gross as net; no order was created. ` +
        `Fix the tax configuration in PrestaShop, then retry.`,
      externalProductId,
      this.connection.id
    );
  }

  /**
   * Best-effort deletion of the cart-scoped `specific_prices` rows created by
   * {@link pinLinePrices}. Never throws — the rows are cart-scoped (harmless to
   * other carts) and carry a short `to`-expiry, so a failed delete degrades to
   * a short-lived orphan, not a correctness problem.
   */
  private async cleanupPinnedPrices(ids: Array<string | number>): Promise<void> {
    for (const id of ids) {
      try {
        await this.httpClient.deleteResource('specific_prices', id);
      } catch (error) {
        this.logger.warn(
          `Failed to delete pinned specific_price ${id} (will self-expire): ` +
            `${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  /** Format a `Date` as PrestaShop's `YYYY-MM-DD HH:MM:SS` (UTC). */
  private formatPsDateTime(date: Date): string {
    const pad = (n: number): string => String(n).padStart(2, '0');
    return (
      `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
      `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
    );
  }

  /**
   * Update an already-created PrestaShop order's status + tracking (#858,
   * capability `OrderFulfillmentUpdater`). Drives the destination half of the
   * #837 mark-sent orchestration; `externalOrderId` is the PS order id,
   * resolved upstream from the order's `syncStatus`.
   *
   * **Idempotent desired-state projector, not a state machine.** It projects the
   * supplied status onto the order; it does NOT enforce PS lifecycle ordering —
   * monotonicity/legality is the domain's concern (see #861/#827). Safe to
   * re-apply: the state transition is skipped when already in the target state,
   * and the tracking write is skipped when unchanged.
   *
   * **Ordering — tracking first, state last.** The single irreversible
   * side-effect is the buyer email, fired by `POST /order_histories` +
   * `sendmail=1` (the PS-intended primitive; never a `current_state`
   * full-replace, which skips side-effects). Tracking is written on the
   * `order_carriers` association *before* the transition so the "shipped" email
   * renders the tracking link, and so any failure before the email leaves a
   * clean, forward-recoverable state (no tracking-less email ever sent).
   *
   * **Non-atomic + forward-recoverable.** The two WS writes aren't transactional
   * (PS has no cross-request transaction). On partial failure we throw (surfaces
   * as a per-destination failure in the orchestration) and do NOT compensate —
   * the partial state is benign and converges on idempotent re-invocation. The
   * convergence guarantee (re-drive until reflected) belongs to the notify-state
   * layer (#861), not this adapter.
   */
  async updateFulfillment(input: {
    externalOrderId: string;
    status: OrderStatus;
    trackingNumber?: string;
  }): Promise<void> {
    await this.applyFulfillment(input);
  }

  /**
   * `updateFulfillment`, reporting what the order still lacks (#4448): the
   * relay passes it to the operator, while the port signature stays `void`.
   */
  private async applyFulfillment(input: {
    externalOrderId: string;
    status: OrderStatus;
    trackingNumber?: string;
  }): Promise<OrderWritebackWarning | undefined> {
    const { externalOrderId, status, trackingNumber } = input;
    let warning: OrderWritebackWarning | undefined;
    try {
      const order = await this.httpClient.getResource<PrestashopOrder>('orders', externalOrderId);
      const targetStateId = await this.resolveStateId(status);

      // B. Tracking FIRST (when supplied) — so the state-email below renders the
      //    tracking link, and a failure here aborts before the irreversible email.
      if (trackingNumber) {
        warning = await this.writeTracking(externalOrderId, trackingNumber);
      }

      // A. State transition LAST — the single irreversible side-effect.
      await this.applyOrderStateTransition(
        externalOrderId,
        Number(order.current_state),
        targetStateId,
        status
      );
      return warning;
    } catch (error) {
      if (
        error instanceof PrestashopResourceNotFoundException ||
        error instanceof PrestashopApiException ||
        // The shop has no state for the requested status (#2607). Wrapping it
        // made the retry classifier see a generic API failure and spend the
        // whole retry ladder on a refusal only an operator can clear.
        error instanceof PrestashopOrderStateUnresolvedException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to update PrestaShop order ${externalOrderId} fulfillment: ${message}`,
        error
      );
      throw new PrestashopApiException(
        `Failed to update PrestaShop order ${externalOrderId} fulfillment: ${message}`,
        undefined,
        undefined,
        this.connection.id
      );
    }
  }

  /**
   * `OrderStatusWriteback` (#1158 / ADR-027): the single event-as-data writeback
   * the lifecycle relay dispatches through. Delegates to the same internals as
   * `updateFulfillment` (state transition + tracking + state-email), mapping each
   * neutral lifecycle event onto PrestaShop's order state. `OrderFulfillmentUpdater`
   * is retained for OL-driven order provisioning, outside the relay path.
   *
   * The outcome is reported via `OrderWritebackResult` (never thrown): a
   * `cancelled` event against an order PrestaShop has already shipped/delivered is
   * `rejected` — the shop is authoritative for its own live state, so we surface
   * the conflict rather than force a regressive transition.
   */
  async write(event: OrderLifecycleEvent): Promise<OrderWritebackResult> {
    try {
      switch (event.type) {
        case 'dispatched': {
          const warning = await this.applyFulfillment({
            externalOrderId: event.externalOrderId,
            status: 'shipped',
            trackingNumber: event.trackingNumber,
          });
          return warning ? { outcome: 'applied', warning } : { outcome: 'applied' };
        }

        // The cancel reason stays in OpenLinker (#3540): an `order_histories` row
        // records a state change and carries no reason field, so `event.reason`
        // is deliberately not sent.
        case 'cancelled': {
          // Refuse if the shop already shipped/delivered. One read here; the
          // cancel carries no tracking, so we reuse the fetched state for the
          // transition instead of re-reading via updateFulfillment.
          const order = await this.httpClient.getResource<PrestashopOrder>(
            'orders',
            event.externalOrderId
          );
          const currentStateId = Number(order.current_state);
          // Compared by what the shop's current state MEANS, not against one id
          // (#2607). A shop may well carry several states that ship - "Handed to
          // courier" beside "Shipped" - and an id equality check would refuse the
          // cancel on only one of them and happily cancel a parcel already gone.
          const states = await this.orderStates.load();
          const currentStatus = states.statusOf(order.current_state);
          const cancelledStateId = await this.resolveStateId('cancelled');
          if (currentStatus === 'shipped' || currentStatus === 'delivered') {
            this.logger.warn(
              `PrestaShop order ${event.externalOrderId} already in state ${currentStateId} ` +
                `(shipped/delivered) — refusing cancel writeback (connection: ${this.connection.id})`
            );
            return { outcome: 'rejected', detail: 'order already shipped' };
          }

          await this.applyOrderStateTransition(
            event.externalOrderId,
            currentStateId,
            cancelledStateId,
            'cancelled'
          );
          return { outcome: 'applied' };
        }

        case 'delivered': {
          // `OrderStatusValues` already carries `'delivered'` natively (the
          // very status `cancelled` above reads to refuse a regressive
          // transition), so the shop CAN express it — through the same
          // operator-configured `order_state_mappings` every other status
          // uses. An unresolvable mapping surfaces via the SAME
          // `PrestashopOrderStateUnresolvedException` path `dispatched`
          // already takes, which the outer catch reports as `rejected` — an
          // operator-actionable configuration gap, never `unsupported`,
          // because the shop's own vocabulary already has a slot for this.
          await this.updateFulfillment({
            externalOrderId: event.externalOrderId,
            status: 'delivered',
          });
          return { outcome: 'applied' };
        }

        case 'in-progress': {
          // The neutral "work accepted / picking" fact maps to PrestaShop's
          // native `processing` status — the same reasoning as `delivered`
          // above.
          await this.updateFulfillment({
            externalOrderId: event.externalOrderId,
            status: 'processing',
          });
          return { outcome: 'applied' };
        }

        case 'paid':
          return await this.writePaid(event.externalOrderId);

        default: {
          // Unreachable in-tree: the binding is the compile break when an
          // `OrderLifecycleEvent` member is added without an arm here (#2286).
          // It returns rather than throwing so a caller compiled against a
          // widened union gets a surfaced no-op, not a `rejected` from the
          // enclosing catch (ADR-055 forward-compat).
          const unhandled: never = event;
          return {
            outcome: 'unsupported',
            detail: `unsupported order lifecycle event: ${JSON.stringify(unhandled)}`,
          };
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `OrderStatusWriteback '${event.type}' failed for PrestaShop order ` +
          `${event.externalOrderId}: ${detail} (connection: ${this.connection.id})`,
        error
      );
      return { outcome: 'rejected', detail };
    }
  }

  /**
   * Apply a PrestaShop order-state transition via `order_histories` (+ the
   * `sendmail=1` customer email). Idempotent — skips when the order is already in
   * the target state, so a re-notify never fires a duplicate state email. Shared
   * by `updateFulfillment` (dispatch / provisioning) and the `OrderStatusWriteback`
   * cancel path so the latter doesn't re-fetch the order it already read.
   */
  /**
   * The `paid` arm (#3963): move an order the shop holds as unpaid into a
   * state flagged as paid. That is the configured `paymentWriteback.paidStateId`
   * when the operator chose one, otherwise the shop's first active state that
   * means "processing, paid" ("Payment accepted" on a default install).
   *
   * Never moves an order backwards: one already shipped, delivered, cancelled
   * or refunded is refused, so a late payment cannot reopen a finished order.
   * One already in a paid state is reported as applied, because the shop
   * already shows what OpenLinker would have written.
   *
   * A transport failure (no answer, 5xx) is reported as `transient` so the
   * writeback job retries it instead of giving up; any other failure is a real
   * refusal.
   */
  private async writePaid(externalOrderId: string): Promise<OrderWritebackResult> {
    try {
      const order = await this.httpClient.getResource<PrestashopOrder>('orders', externalOrderId);
      const states = await this.orderStates.load();
      const currentStatus = states.statusOf(order.current_state);
      if (
        currentStatus === 'shipped' ||
        currentStatus === 'delivered' ||
        currentStatus === 'cancelled' ||
        currentStatus === 'refunded'
      ) {
        return { outcome: 'rejected', detail: `order is already ${currentStatus} in the shop` };
      }
      if (states.paymentStatusOf(order.current_state) === 'paid') {
        return { outcome: 'applied', detail: 'already paid in the shop' };
      }

      const configured = readPaymentWritebackConfig(this.connection.config).paidStateId;
      let targetStateId: number | null;
      if (configured !== null) {
        const state = states.find(configured);
        if (state === null || states.paymentStatusOf(configured) !== 'paid') {
          return {
            outcome: 'rejected',
            detail: `the paid order state ${configured} chosen in OpenLinker does not exist in the shop or is not marked as paid`,
          };
        }
        targetStateId = Number(state.id);
      } else {
        targetStateId = this.defaultPaidStateId(states);
      }
      if (targetStateId === null) {
        return { outcome: 'rejected', detail: 'the shop has no order state marked as paid' };
      }

      await this.applyOrderStateTransition(
        externalOrderId,
        Number(order.current_state),
        targetStateId,
        'processing'
      );
      return { outcome: 'applied' };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const transient =
        error instanceof PrestashopApiException &&
        (error.statusCode === undefined || error.statusCode >= 500);
      this.logger.warn(
        `OrderStatusWriteback 'paid' failed for PrestaShop order ${externalOrderId}: ${detail} ` +
          `(connection: ${this.connection.id})`
      );
      return { outcome: 'rejected', detail, ...(transient ? { transient: true } : {}) };
    }
  }

  /** The first active state that reads as "processing, paid" - "Payment accepted" on a default install. */
  private defaultPaidStateId(states: PrestashopOrderStateSnapshot): number | null {
    for (const state of states.active()) {
      if (
        states.statusOf(state.id) === 'processing' &&
        states.paymentStatusOf(state.id) === 'paid'
      ) {
        const id = Number(state.id);
        if (Number.isFinite(id) && id > 0) return id;
      }
    }
    return null;
  }

  private async applyOrderStateTransition(
    externalOrderId: string,
    currentStateId: number,
    targetStateId: number,
    status: OrderStatus
  ): Promise<void> {
    if (currentStateId !== targetStateId) {
      await this.httpClient.createResource(
        'order_histories',
        { id_order: externalOrderId, id_order_state: targetStateId },
        { sendEmail: true }
      );
      this.logger.log(
        `PrestaShop order ${externalOrderId} → state ${targetStateId} (status='${status}') ` +
          `via order_histories+sendmail (connection: ${this.connection.id})`
      );
    } else {
      this.logger.debug(
        `PrestaShop order ${externalOrderId} already in state ${targetStateId} — ` +
          `skipping order_histories (connection: ${this.connection.id})`
      );
    }
  }

  /**
   * Branch-1 (#834) `FulfillmentStatusReader` implementation. Reads the PS
   * order, looks up the matching `order_state` row via a per-instance lazy
   * cache (one WS list call per adapter instance), reads the order's
   * `order_carriers` for tracking fallback, and delegates to the pure
   * mapper.
   *
   * Returns `{ status: null, ... }` when PS hasn't reached a shipping-
   * related state (the projection-only "skip this record this pass"
   * signal). Returns `{ status: 'delivered' | 'dispatched' | 'cancelled', ... }`
   * once PS has acted, with tracking number and (for delivered) the
   * `date_upd` timestamp threaded through.
   */
  async getFulfillmentStatus(input: {
    externalOrderId: string;
  }): Promise<FulfillmentStatusSnapshot> {
    const { externalOrderId } = input;
    try {
      const order = await this.httpClient.getResource<PrestashopOrder>('orders', externalOrderId);
      const stateId = order.current_state !== undefined ? String(order.current_state) : null;
      const state = stateId !== null ? await this.lookupOrderState(stateId) : null;
      // Lazy carriers fetch: most PS configurations populate `shipping_number`
      // directly on the order when the operator prints the label, so the
      // carriers WS call is unnecessary for the majority of records. Skip
      // it whenever we already have a value — halves PS API pressure at
      // scale without changing observable behaviour.
      const trackingFromOrder = extractTrackingFromOrder(order);
      const trackingNumber =
        trackingFromOrder ??
        extractTrackingFromCarriers(
          await this.httpClient.listResources<PrestashopOrderCarrier>('order_carriers', {
            custom: { id_order: externalOrderId },
          })
        );
      return mapToFulfillmentStatusSnapshot(order, state, trackingNumber);
    } catch (error) {
      if (error instanceof PrestashopResourceNotFoundException) {
        // Order was deleted PS-side after OL mirrored it. Treat as
        // "OMP hasn't acted" — the sync service skips, the row stays
        // visible in /orders, and operator action surfaces the missing
        // order through the dispatch-notify failure path (#871) if any
        // branch-2/3 sibling exists.
        this.logger.warn(
          `PrestaShop order ${externalOrderId} not found during fulfillment-status read (connection: ${this.connection.id})`
        );
        return { status: null, trackingNumber: null, deliveredAt: null };
      }
      throw error;
    }
  }

  /**
   * Look up an `order_state` row by id. Returns `null` for unknown ids
   * (orphaned `current_state` - treat as "not yet acted" per the mapper's
   * `state === null` branch).
   */
  private async lookupOrderState(stateId: string): Promise<PrestashopOrderState | null> {
    const states = await this.orderStates.load();
    return states.find(stateId);
  }

  /**
   * Set `tracking_number` on the order's **current** `order_carriers` row — the
   * highest `id_order_carrier` (PrestaShop's notion of the active carrier;
   * re-ships append new rows, `Order::getIdOrderCarrier` reads `DESC`). The WS
   * PUT is full-replace, so we read-then-write the whole row. Idempotent: skips
   * when the value is already set.
   *
   * If no `order_carriers` row exists (anomalous — PS auto-creates one for any
   * carried order), we warn and skip rather than fabricate a PS-managed row;
   * the state transition still applies and the anomaly surfaces in logs.
   */
  private async writeTracking(
    externalOrderId: string,
    trackingNumber: string
  ): Promise<OrderWritebackWarning | undefined> {
    const rows = await this.httpClient.listResources<PrestashopOrderCarrier>('order_carriers', {
      custom: { id_order: externalOrderId },
    });
    if (rows.length === 0) {
      this.logger.warn(
        `PrestaShop order ${externalOrderId} has no order_carriers row — cannot attach ` +
          `tracking '${trackingNumber}' (connection: ${this.connection.id})`
      );
      return 'tracking-not-recorded';
    }
    // PS's "current" carrier is the highest id_order_carrier; WS list ordering is
    // unspecified, so pick max-id explicitly rather than trusting rows[0].
    const row = rows.reduce((latest, r) => (Number(r.id) > Number(latest.id) ? r : latest));
    const warning = (await this.isOpenLinkerDynamicCarrier(row.id_carrier)) ? 'carrier-not-mapped' : undefined;

    if (String(row.tracking_number ?? '') === trackingNumber) {
      this.logger.debug(
        `PrestaShop order ${externalOrderId} tracking already '${trackingNumber}' — ` +
          `skipping order_carriers write (connection: ${this.connection.id})`
      );
      return warning;
    }
    await this.httpClient.updateResource('order_carriers', row.id, {
      ...row,
      tracking_number: trackingNumber,
    });
    return warning;
  }

  /**
   * Whether the order was created under the OL Dynamic carrier, i.e. its source
   * delivery method had no carrier mapping (#4448). The number is then shown
   * under "OpenLinker Dynamic" with no tracking link, which the operator fixes by
   * mapping the method. Best-effort: an unreadable carrier list reports nothing.
   */
  private async isOpenLinkerDynamicCarrier(idCarrier: string | number): Promise<boolean> {
    try {
      const rows = await this.httpClient.listResources<PrestashopCarrierRow>(
        'carriers',
        { custom: { external_module_name: 'openlinker' } },
        100,
        0
      );
      return rows.some((r) => Number(r.id) === Number(idCarrier));
    } catch (error) {
      // Logged so an unreadable carrier list is not mistaken for a mapped carrier.
      this.logger.warn(
        `Could not read the OpenLinker Dynamic carrier to check carrier ${idCarrier}; ` +
          `no carrier-not-mapped warning reported (connection: ${this.connection.id}): ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return false;
    }
  }

  /**
   * Discover the PrestaShop `id_carrier` of the OpenLinker Dynamic carrier
   * row installed by the OL PS module (#515 / PR #524).
   *
   * Filters on `external_module_name=openlinker` via PS WS `filter[…]=[…]`
   * (handled by the http client's `custom` option). We deliberately do NOT
   * filter `active`/`deleted` server-side — PrestaShop has a documented bug
   * (forge issue #28424) where `filter[active]` returns inverted results;
   * the safer fix is to fetch the (small, single-digit) result set keyed by
   * `external_module_name` and post-filter `active=1, deleted=0` in TS.
   *
   * Throws PrestashopOlCarrierMissingException if no live row exists —
   * surfaces operator-actionable installation/activation issues fast and
   * aborts the sync before any PS-side write. Logs a warning if multiple
   * live rows exist (operator likely cloned the carrier in BO) and uses
   * the first; this is a benign-but-noisy state that the operator should
   * resolve.
   */
  private async discoverDynamicCarrierId(): Promise<number> {
    const rows = await this.httpClient.listResources<PrestashopCarrierRow>(
      'carriers',
      { custom: { external_module_name: 'openlinker' } },
      100,
      0
    );
    const live = rows.filter((r) => Number(r.active) === 1 && Number(r.deleted) === 0);

    if (live.length === 0) {
      throw new PrestashopOlCarrierMissingException(this.connection.id);
    }

    if (live.length > 1) {
      this.logger.warn(
        `Multiple live OL Dynamic carrier rows on connection ${this.connection.id} ` +
          `(count=${live.length}, ids=[${live.map((r) => String(r.id)).join(',')}]). ` +
          `Using first; operator should remove duplicates in PS Back Office.`
      );
    }

    // PS WS is a trust boundary — `id` is typed `string | number` but the wire
    // payload is operator-controlled (PS BO edits) and could in theory deliver
    // garbage that coerces to NaN or a non-positive integer. Treat that as
    // "module not installed" rather than letting NaN propagate into the cart
    // mapper as `id_carrier=NaN` and reproduce #503 through a different door.
    const id = Number(live[0].id);
    if (!Number.isFinite(id) || id <= 0) {
      this.logger.warn(
        `OL Dynamic carrier row on connection ${this.connection.id} has invalid id=${String(live[0].id)} ` +
          `(must be a positive integer). Treating as missing; aborting order create.`
      );
      throw new PrestashopOlCarrierMissingException(this.connection.id);
    }

    this.logger.debug(
      `Resolved OL Dynamic carrier on connection ${this.connection.id}: id_carrier=${id}`
    );
    return id;
  }

  /**
   * Best-effort lookup of an existing PrestaShop order by its `reference`
   * (the derived, PrestaShop-safe order reference — #3473, see
   * `derivePrestashopOrderReference`). Returns the first match, or null when
   * none / on error. Dedup net on the validateOrder create path (ADR-016 /
   * #905): a job retry that rebuilds the cart gets a new `id_cart`, so the
   * endpoint's cart-keyed idempotency can't see the prior order — this
   * reference check is what recovers it instead. Real idempotency (skip-if-
   * exists + the external↔internal mapping write) is owned by
   * `OrderSyncService`'s per-(order, destination) lock (#906) and its
   * update-or-create mapping check (#909); this lookup is defense-in-depth,
   * called from `createOrder` BEFORE cart/sidecar/pin creation (#3473) so a
   * successful recovery leaves no abandoned rows behind. Never throws: a
   * lookup failure falls through to create.
   */
  private async findExistingOrderByReference(reference: string): Promise<PrestashopOrder | null> {
    try {
      const rows = await this.httpClient.listResources<PrestashopOrder>(
        'orders',
        { custom: { reference } },
        1,
        0
      );
      return rows.length > 0 ? rows[0] : null;
    } catch (err) {
      this.logger.warn(
        `Order reference lookup failed for reference=${reference}: ` +
          `${err instanceof Error ? err.message : String(err)}`
      );
      return null;
    }
  }

  /**
   * The `payment_method` label to send with the order import (#3474).
   *
   * Resolution chain:
   *   1. `MappingConfigService.resolvePaymentMapping(sourceConnectionId, sourcePaymentMethod)`
   *   2. the label of the neutral `order.paymentMethod` (#3294), when the source identified one
   *   3. {@link DEFAULT_PAYMENT_METHOD_LABEL}
   *
   * The mapping is source-scoped (the Payments tab stores its rows under the
   * source connection), so both the source connection and the source's own
   * payment type must be present; either missing is the ordinary "nothing to
   * map" case, not a fault.
   *
   * Never throws. A payment label is not worth an order: a failed or unusable
   * lookup logs and falls back, so the order is still created exactly as it was
   * before the mapping was honoured. Logs carry ids and the source payment type
   * only - no buyer data.
   */
  private async resolvePayment(order: OrderCreate): Promise<ResolvedPayment> {
    const mapped = await this.resolvePaymentMethodLabel(order);
    if (!PAYMENT_MODULE_NAME_PATTERN.test(mapped)) {
      return { label: mapped };
    }
    // A module-shaped mapped value (what the Payments tab offers) names the
    // module; the label is its readable curated name. Anything else is a
    // free-text label from an older mapping and stays a label only.
    const curated = PRESTASHOP_PAYMENT_MODULES.find((m) => m.value === mapped);
    const label = curated ? curated.label.replace(/\s*\([a-z0-9_]+\)$/, '') : mapped;
    return { label, module: mapped };
  }

  private async resolvePaymentMethodLabel(order: OrderCreate): Promise<string> {
    const sourceConnectionId = order.source?.connectionId;
    const sourcePaymentMethod = order.sourcePaymentMethod;
    const neutralLabel =
      (order.paymentMethod && PAYMENT_METHOD_LABELS[order.paymentMethod]) ||
      DEFAULT_PAYMENT_METHOD_LABEL;

    if (!this.mappingConfigService || !sourceConnectionId || !sourcePaymentMethod) {
      return neutralLabel;
    }

    let mapped: string | null;
    try {
      mapped = await this.mappingConfigService.resolvePaymentMapping(
        sourceConnectionId,
        sourcePaymentMethod
      );
    } catch (err) {
      this.logger.warn(
        `Payment mapping lookup failed for sourcePaymentMethod=${sourcePaymentMethod} ` +
          `(sourceConnectionId=${sourceConnectionId}, destinationConnectionId=${this.connection.id}); ` +
          `using "${neutralLabel}": ${err instanceof Error ? err.message : String(err)}`
      );
      return neutralLabel;
    }

    const label = mapped?.trim();
    if (!label) {
      return neutralLabel;
    }
    this.logger.debug(
      `Resolved payment mapping: sourcePaymentMethod=${sourcePaymentMethod} → "${label}" ` +
        `(sourceConnectionId=${sourceConnectionId}, destinationConnectionId=${this.connection.id})`
    );
    return label;
  }

  /**
   * Resolve the PrestaShop `id_carrier` to use when creating an order (#455 / #516).
   *
   * Resolution chain:
   *   1. `MappingConfigService.resolveCarrierMapping(sourceConnectionId, methodId)`
   *   2. `connection.config.defaultCarrierId`
   *   3. `olDynamicCarrierId` — runtime fallback so unmapped methods still
   *      get a working carrier without an operator config write. The OL
   *      Dynamic carrier writes the buyer-paid amount via the sidecar at
   *      Step 6.5.
   *
   * No throw path — `discoverDynamicCarrierId` already threw upstream if
   * the OL module isn't installed, so this method always returns a
   * positive integer.
   */
  private async resolveExternalCarrierId(
    order: OrderCreate,
    config: PrestashopConnectionConfig,
    olDynamicCarrierId: number
  ): Promise<number> {
    const sourceConnectionId = order.source?.connectionId;
    const methodId = order.shipping?.methodId;
    const methodName = order.shipping?.methodName;

    if (this.mappingConfigService && sourceConnectionId && methodId) {
      const mapped = await this.mappingConfigService.resolveCarrierMapping(
        sourceConnectionId,
        methodId
      );
      if (mapped) {
        const parsed = Number.parseInt(mapped, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          this.logger.debug(
            `Resolved carrier mapping: methodId=${methodId} → id_carrier=${parsed} ` +
              `(sourceConnectionId=${sourceConnectionId}, destinationConnectionId=${this.connection.id})`
          );
          return parsed;
        }
        this.logger.warn(
          `Carrier mapping resolved to non-positive integer "${mapped}" — ignoring. ` +
            `methodId=${methodId} sourceConnectionId=${sourceConnectionId}`
        );
      }
    }

    if (config.defaultCarrierId !== undefined) {
      // Defend against operator-misconfigured defaults (0, negative, NaN).
      // Without this guard the mapper writes id_carrier=0 to the cart and
      // we reproduce the #503 failure mode through a different door — `??`
      // doesn't fall back on 0, only null/undefined.
      if (Number.isFinite(config.defaultCarrierId) && config.defaultCarrierId > 0) {
        this.logger.warn(
          `No carrier mapping for methodId=${methodId ?? '<none>'} (methodName=${methodName ?? '<none>'}, ` +
            `sourceConnectionId=${sourceConnectionId ?? '<none>'}, destinationConnectionId=${this.connection.id}). ` +
            `Falling back to connection.config.defaultCarrierId=${config.defaultCarrierId}.`
        );
        return config.defaultCarrierId;
      }
      this.logger.warn(
        `Connection config has invalid defaultCarrierId=${String(config.defaultCarrierId)} (must be a positive integer) ` +
          `for connection ${this.connection.id} — ignoring; falling back to OL Dynamic carrier id_carrier=${olDynamicCarrierId}.`
      );
    }

    this.logger.warn(
      `No carrier mapping for methodId=${methodId ?? '<none>'} (methodName=${methodName ?? '<none>'}, ` +
        `sourceConnectionId=${sourceConnectionId ?? '<none>'}, destinationConnectionId=${this.connection.id}) ` +
        `and no defaultCarrierId on connection config. Falling back to OL Dynamic carrier id_carrier=${olDynamicCarrierId}.`
    );
    return olDynamicCarrierId;
  }

  /**
   * Resolve the PrestaShop `id_order_state` for an OL `OrderStatus` (#862).
   *
   * Resolution chain (mirrors `resolveExternalCarrierId`):
   *   1. `MappingConfigService.resolveOrderStateMapping(this.connection.id, status)`
   *      — operator override for THIS destination connection.
   *   2. the shop's own order-state catalogue, matched on what each state
   *      MEANS (#2607) - so a vanilla shop needs no config and a shop with
   *      custom states is no longer written a default-install id.
   *
   * Destination-scoped: the override belongs to this PrestaShop connection's
   * customised state catalogue (`this.connection.id`), NOT the source — unlike
   * the source-scoped carrier/status mappings. Consumed by both `createOrder`
   * (initial state on import) and `updateFulfillment` (the `sendmail` transition
   * whose wrong-id blast radius motivated this).
   */
  private async resolveStateId(status: OrderStatus): Promise<number> {
    if (this.mappingConfigService) {
      const mapped = await this.mappingConfigService.resolveOrderStateMapping(
        this.connection.id,
        status
      );
      if (mapped !== null) {
        const parsed = Number.parseInt(mapped, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          this.logger.debug(
            `Resolved order-state mapping: status='${status}' → id_order_state=${parsed} ` +
              `(destinationConnectionId=${this.connection.id})`
          );
          return parsed;
        }
        this.logger.warn(
          `Order-state mapping resolved to non-positive "${mapped}" for status='${status}' ` +
            `(connection ${this.connection.id}) — ignoring; falling back to the shop's own ` +
            `state catalogue (#2607, the default-install map was removed).`
        );
      }
    }
    const states = await this.orderStates.load();
    const derived = states.stateIdFor(status);
    if (derived === null) {
      // Refusing beats writing a guessed id. A state write moves a real order
      // and can send the buyer an email, so the wrong state is worse than a
      // failed job the operator can see and fix (#2607).
      throw new PrestashopOrderStateUnresolvedException(status, this.connection.id);
    }
    this.logger.debug(
      `Derived order state from the shop's catalogue: status='${status}' -> ` +
        `id_order_state=${derived} (connection=${this.connection.id})`
    );
    return derived;
  }

  /**
   * Warn when the source says the buyer has not paid yet but the state the
   * order is about to be imported into makes PrestaShop book it as settled
   * (#2600 review).
   *
   * `amount_paid` cannot express "nothing has arrived". PrestaShop starts
   * `total_paid_real` at 0 and raises it only from `addOrderPayment`, which
   * `PaymentModule::validateOrder` calls only for a `logable` state. So on a
   * non-logable state the figure is already 0 whatever OpenLinker sends, and on
   * a logable state an amount that differs from the cart total makes
   * validateOrder discard the requested state and use "Payment error" instead.
   * Sending 0 therefore never records an unpaid order correctly; it only turns
   * a correct state into a wrong one.
   *
   * What actually decides the outcome is the state, and the state is the
   * operator's to choose - it comes from their own order-state mapping, or from
   * the shop's catalogue when they have not mapped it. OpenLinker will not
   * silently move an order somewhere else than asked, so it reports the
   * mismatch instead of hiding it.
   */
  private async warnIfUnpaidOrderBooksAsSettled(
    order: OrderCreate,
    stateId: number
  ): Promise<void> {
    if (order.paymentStatus !== 'cod' && order.paymentStatus !== 'awaiting') {
      return;
    }
    let state: PrestashopOrderState | null;
    try {
      state = await this.lookupOrderState(String(stateId));
    } catch {
      // The catalogue read is already logged where it fails, and an
      // observability warning must never be the thing that fails an import.
      return;
    }
    if (state === null || !isTruthyStateFlag(state.logable)) {
      return;
    }
    this.logger.warn(
      `Order will be booked as settled although the source reports it unpaid: ` +
        `paymentStatus='${order.paymentStatus}' orderNumber=${order.orderNumber ?? 'N/A'} ` +
        `id_order_state=${stateId} value=${order.totals.total}. That state counts as a real ` +
        `sale in PrestaShop, so the shop records the full value as received. Map this status to ` +
        `a state that does not count as a sale (for example "Awaiting cash on delivery ` +
        `validation") on this connection to record it as outstanding ` +
        `(connection: ${this.connection.id}).`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // DestinationOptionsReader (#472 / #473)
  //
  // Live PS WS list endpoints powering the carrier-mapping UI dropdowns. Each
  // method maps the raw PS row to the neutral `MappingOption` shape; `value`
  // is the stable identifier persisted by mapping config (id_reference for
  // carriers, id for order_states, name for modules), `label` is the human
  // string the operator picks from.
  // ─────────────────────────────────────────────────────────────────────────

  async listCarriers(): Promise<MappingOption[]> {
    const rows = await this.httpClient.listResources<PrestashopCarrier>(
      'carriers',
      { custom: { active: '1', deleted: '0' } },
      1000,
      0
    );
    return rows.map((row) => {
      const option: MappingOption = {
        value: String(row.id_reference),
        label: this.flattenLanguageField(row.name),
      };
      // OpenLinker Dynamic carrier (#515 / #516 / #517): the PS module
      // installs the carrier with `external_module_name='openlinker'`.
      // Mark the option so the FE can decorate the dropdown — runtime
      // routing already happens in the order-processor adapter, this is
      // presentation-only.
      if (row.external_module_name === 'openlinker') {
        option.kind = 'dynamic';
      }
      return option;
    });
  }

  /**
   * Every order state the shop has, each carrying the neutral status OpenLinker
   * derives for it (#2607).
   *
   * `derivedValue` is what makes this list actionable rather than decorative.
   * A state with none is a state OpenLinker cannot read, so an order sitting in
   * it reads `pending` and a status write will never target it - which is
   * precisely the row an operator needs to map by hand. Reading through the
   * catalogue also guarantees the list agrees with what the write path does,
   * instead of describing it from a second copy of the rules.
   */
  async listOrderStatuses(): Promise<MappingOption[]> {
    const states = await this.orderStates.load();
    // `active`, not `all`: the catalogue reads soft-deleted states too so an
    // order sitting in one can still be understood (#2627 review), but a state
    // the merchant retired must not be offered as something to map TO -
    // `stateIdFor` will never target it.
    return states.active().map((row) => {
      const option: MappingOption = {
        value: String(row.id),
        label: this.flattenLanguageField(row.name),
      };
      const derived = states.statusOf(row.id);
      if (derived !== null) {
        option.derivedValue = derived;
      }
      return option;
    });
  }

  // PS Webservice keys are not granted access to `/api/modules` by default
  // (see #483) — the dropdown reads from a curated list of common modules
  // composed with an optional per-connection `paymentModuleOverrides`.
  // Saved mappings still resolve by exact-string match at order-create time,
  // so the curated list constrains adding new mappings only.
  listPaymentMethods(): Promise<MappingOption[]> {
    const config = this.connection.config as unknown as PrestashopConnectionConfig;
    const overrides = config.paymentModuleOverrides ?? [];
    if (overrides.length === 0) {
      return Promise.resolve([...PRESTASHOP_PAYMENT_MODULES]);
    }
    const seen = new Set(PRESTASHOP_PAYMENT_MODULES.map((m) => m.value));
    const extra: MappingOption[] = [];
    for (const name of overrides) {
      if (seen.has(name)) continue;
      seen.add(name);
      extra.push({ value: name, label: name });
    }
    return Promise.resolve([...PRESTASHOP_PAYMENT_MODULES, ...extra]);
  }

  /**
   * PS WS multi-language fields can come back as either a flat string (when
   * the install has `id_lang=1` configured as the default response language)
   * or as `{ language: [{ '@attributes': { id: '1' }, '#text': 'Carrier name' }] }`
   * (when JSON is requested without a language pin). Defensively unwrap.
   */
  private flattenLanguageField(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      const langArray = (value as { language?: unknown }).language;
      if (Array.isArray(langArray) && langArray.length > 0) {
        const first = langArray[0] as { '#text'?: unknown; value?: unknown };
        if (typeof first['#text'] === 'string') return first['#text'];
        if (typeof first.value === 'string') return first.value;
      }
    }
    return '';
  }
}

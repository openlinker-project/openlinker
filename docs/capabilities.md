# Capability & Sub-capability Reference

The canonical, code-synced inventory of every capability port, its base
contract, and its composable sub-capabilities. This is the developer-facing
counterpart to the integration showcase in the [README](../README.md); for the
*why* of the capability-ports + sub-capabilities design see
[ADR-002](./architecture/adrs/002-capability-ports-with-sub-capabilities.md)
and the [Architecture Overview](./architecture-overview.md).

**How to read this:** core depends on **capability ports** (business roles).
The base port carries only the method *every* adapter of that role must
implement; optional behaviour is split into **sub-capabilities** — independent
interfaces in `domain/ports/capabilities/`, each with a co-located
`is{Capability}(adapter)` type-guard. Call sites narrow with the guard before
invoking, and degrade gracefully when an adapter doesn't implement it.

> **Source of truth.** Every name below is generated from
> `libs/core/src/**/domain/ports/**`. When you add a port or sub-capability,
> update this file in the same PR. If a table here disagrees with the code, the
> code wins — fix the doc.

---

## Capability ports

| Port | Context | Registry capability | What it does | Base method(s) |
|---|---|---|---|---|
| `ProductMasterPort` | products | `ProductMaster` | Source of truth for the product catalog — read/write products, variants, and categories. | `getProduct` · `getProducts` · `createProduct` · `updateProduct` · `deleteProduct` · `getProductVariants` · `upsertProductVariant` · `getProductCategories` · `assignCategories` · `searchProducts` · `listExternalIds` · `getCategories?` |
| `InventoryMasterPort` | inventory | `InventoryMaster` | Source of truth for stock levels; carries a **deprecated** reservation surface (`reserveInventory` / `releaseInventory` — ADR-061, deprecated in place, removal deferred to a contract-major cycle). | `getInventory` · `listInventory` · `adjustInventory` · `reserveInventory` · `releaseInventory` · `getAvailableQuantity` |
| `OrderSourcePort` | orders | `OrderSource` | Cursor-based, read-only ingestion of orders from any source (marketplace journal or shop watermark). | `listOrderFeed` · `getOrder` |
| `OrderProcessorManagerPort` | orders | `OrderProcessorManager` | Create orders on a destination shop. | `createOrder` |
| `OfferManagerPort` | listings | `OfferManager` | Manage marketplace offers/listings; base contract is the inventory-driven quantity update. | `updateOfferQuantity` |
| `ShopProductManagerPort` | listings | `ProductPublisher` | Publish a product as a native listing on a shop (the shop-publish flow), and declare the description grammar the shop accepts ([ADR-046](./architecture/adrs/046-adapter-declared-description-format.md)). | `publishProduct` · `getDescriptionFormat` |
| `ShippingProviderManagerPort` | shipping | `ShippingProviderManager` *(open-world — see note)* | Generate shipping labels, read tracking, and list supported shipping methods. | `generateLabel` · `getTracking` · `getSupportedMethods` |
| `InvoicingPort` | invoicing | `Invoicing` | Issue fiscal documents, fetch them, upsert a customer, and report supported document types. | `issueInvoice` · `getInvoice` · `upsertCustomer` · `getSupportedDocumentTypes` |
| `FiscalizationPort` | fiscalization | `Fiscalization` | Hand a completed sale to a provider that performs or brokers its fiscal registration (never OL itself). | `registerTransaction` |
| `FulfillmentExecutorPort` | fulfillment | `FulfillmentExecutor` | Hold a piece of routed fulfilment work: accept or reject it, and accept or refuse a cancellation ([ADR-054](./architecture/adrs/054-fulfillment-work-unit-of-assignment.md)). Implemented by the OpenLinker OMS (`libs/oms`) and by Amazon Multi-Channel Fulfillment (Amazon packs and ships the work from its own warehouses). | `requestFulfillment` · `requestCancellation` |
| `FulfillmentRouterPort` | fulfillment | *(none: A2 is `config-only`)* | Decide which location and holder sources each order line: `evaluate` is a non-committing dry run, `route` commits. Not resolved through the registry: a host-bound `FulfillmentRouterResolverPort` answers per connection, and the only implementation is the OpenLinker OMS router (`libs/oms`). Not the `mappings` `FulfillmentRouting*` family, which answers which carrier dispatches. | `evaluate` · `route` |
| *(no port yet — Wave 3a)* | fulfillment-authority | `ReturnsAuthority` | Decide the disposition of returned goods — A5 of the [ADR-052](./architecture/adrs/052-independently-assignable-fulfillment-authorities.md) authority matrix. Resolved from a connection's capability declarations plus its `Connection.config` claim, not by narrowing a dispatched adapter, so it carries no `*Port` yet. | — |
| *(no port yet)* | inventory | `AvailabilityAuthority` | Decide how much of each product is sellable - A1 of the same matrix. The dispatched adapter is a later wave ([ADR-061](./architecture/adrs/061-advisory-reservations-and-availability-authority.md) decision 2); today `IAvailabilityService` computes available-to-promise itself. | - |
| `ContentPublisherPort` | content | *(internal — not registry-resolved)* | Publish a content field (e.g. a product description) to a channel or the master. | `publish` |

**Open-world capability vocabulary (#576).** The closed, well-known set is
`CoreCapabilityValues`, reproduced in full in the fenced table below — one list,
not a second restatement that can drift from it. `Fiscalization` (#1908) and
`ReturnsAuthority` (#2351) join the closed set rather than the open-world escape
because the connection DTOs validate `enabledCapabilities` against it with a
strict `@IsIn`, so a name kept out of the array is a name an operator cannot
write. Adapters
may register **additional**
capability strings at runtime without a core change — `ShippingProviderManager`
is the live example (declared in the InPost / DPD / Allegro manifests, resolved
through the registry, but intentionally *not* a member of the closed set). The
runtime gate validates a connection's request against the adapter's
`supportedCapabilities`, not against the closed union.

<!-- core-capabilities:start -->

<!-- Mirrored by scripts/check-core-capability-mirror.mjs against
     libs/core/src/integrations/domain/types/adapter.types.ts and the two
     frontend mirrors. Edit the core array first; this table follows it. -->

| Capability | What it does |
|---|---|
| `ProductMaster` | Source of truth for the product catalog. |
| `InventoryMaster` | Source of truth for stock levels. |
| `OrderProcessorManager` | Create orders on a destination shop. |
| `OrderSource` | Cursor-based, read-only ingestion of orders. |
| `OfferManager` | Manage marketplace offers and listings. |
| `ProductPublisher` | Publish a product as a native shop listing. |
| `CategoryProvisioner` | Mirror or create a destination category tree. |
| `Invoicing` | Issue fiscal documents through a provider. |
| `Fiscalization` | Hand a completed sale to a provider that registers it fiscally. |
| `ReturnsAuthority` | Decide the disposition of goods a customer sends back (A5, ADR-052). |
| `AvailabilityAuthority` | Decide how much of each product is sellable (A1, ADR-052). |
| `FulfillmentExecutor` | Hold a piece of fulfilment work and act on it (A3, ADR-052). |

<!-- core-capabilities:end -->

> **Which integration implements what** is each adapter's own declaration: its
> `supportedCapabilities` manifest (`libs/integrations/<p>/src/<p>-plugin.ts`) is
> the source of truth, and the capability-level showcase across all integrations
> lives in the [root README](../README.md#capabilities). This file stays the
> platform-neutral *vocabulary* — the ports and sub-capabilities themselves.

---

## Sub-capabilities

Each is an independent interface + co-located `is{Capability}` guard. Adapters
declare what they support via `implements <BasePort>, <SubCapability>, …`.

### `OfferManagerPort` (listings) - 26

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `OfferLister` | Page through the seller's existing offers. | `listOffers` | `isOfferLister` |
| `OfferReader` | Fetch a single offer by external id. | `getOffer` | `isOfferReader` |
| `OfferEventReader` | Read the marketplace's incremental offer-event journal. | `listOfferEvents` | `isOfferEventReader` |
| `OfferCreator` | Create a new offer / listing. | `createOffer` | `isOfferCreator` |
| `OfferFieldUpdater` | Partially update offer fields (e.g. description text). Optionally declares the description grammar the marketplace accepts ([ADR-046](./architecture/adrs/046-adapter-declared-description-format.md)) - optional because a marketplace adapter may ship no field-update capability at all, so a destination that declares nothing resolves to a conservative shared subset. | `updateOfferFields`, `getDescriptionFormat?` | `isOfferFieldUpdater` |
| `OfferStatusReader` | Read an offer's live publication status. | `getOfferStatus` | `isOfferStatusReader` |
| `OfferStockRestorer` | Restore offer stock after a cancellation. | `restoreStockOnCancellation` | `isOfferStockRestorer` |
| `OfferQuantityBatchUpdater` | Bulk-update quantities for many offers in one call. | `updateOfferQuantitiesBatch` | `isOfferQuantityBatchUpdater` |
| `PendingQuantityAckReconciler` | Reconcile outstanding asynchronously-acknowledged quantity writes against a destination's authoritative status (#2621) - a destination that acknowledges a quantity write synchronously simply doesn't implement this. | `reconcilePendingQuantityAcks` | `isPendingQuantityAckReconciler` |
| `OfferSmartClassificationReader` | Fetch the marketplace's smart/auto classification for an offer. | `getOfferSmartClassification` | `isOfferSmartClassificationReader` |
| `CategoryBrowser` | Browse the marketplace category tree. | `fetchCategories` | `isCategoryBrowser` |
| `CategoryBarcodeMatcher` | Auto-detect a category from a product barcode. | `matchCategoryByBarcode` | `isCategoryBarcodeMatcher` |
| `CategoryParametersReader` | Read the parameter schema a category requires. | `fetchCategoryParameters` | `isCategoryParametersReader` |
| `EanCategoryMatcher` | Resolve categories for a batch of products by EAN. | `resolveCategoriesForBatchByEan` | `isEanCategoryMatcher` |
| `EanCategoryMatcherStreaming` | Resolve categories for a batch of products by EAN, yielding each variant's outcome as it lands instead of one map at the end. Incremental sibling of `EanCategoryMatcher`; an adapter that ships only the batch method keeps working. | `streamCategoriesForBatchByEan` | `isEanCategoryMatcherStreaming` |
| `CatalogProductReader` | Look up marketplace catalog products by barcode / id. | `findProductsByBarcode` · `getProduct` | `isCatalogProductReader` |
| `SellerPoliciesReader` | Surface the seller's saved return / shipping / warranty policies. | `fetchSellerPolicies` | `isSellerPoliciesReader` |
| `ResponsibleProducerReader` | List GPSR responsible-producer entries. | `fetchResponsibleProducers` | `isResponsibleProducerReader` |
| `SafetyAttachmentUploader` | Upload a GPSR safety attachment (manual, label, …). | `uploadSafetyAttachment` | `isSafetyAttachmentUploader` |
| `TaxonomyBorrower` | Reuse another platform's resolved taxonomy for a destination. | `getBorrowedTaxonomy`, `allowsBorrowedCatalogueLookup` (optional) | `isTaxonomyBorrower` |
| `CategoryPathReader` | Resolve one category id to its full ancestor breadcrumb ("Root > ... > Leaf") for an offer whose payload carries only a category id. | `fetchCategoryPath` | `isCategoryPathReader` |
| `AdapterSuppliedParametersReader` | Declare the required category parameters the adapter derives itself from neutral `CreateOfferCommand` fields (e.g. Allegro's "Stan" from `condition`), so the required-parameter gate does not block on a value the pipeline always produces. | `getAdapterSuppliedParameterIds` | `isAdapterSuppliedParametersReader` |
| `DeliveryPriceListReader` | List the seller-configured delivery price lists an offer needs attached to be buyable. | `listDeliveryPriceLists` | `isDeliveryPriceListReader` |
| `TaxonomyIdentityProvider` | Declare which taxonomy tree the connection reads and writes (ADR-037), instead of core inferring it from `platformType`. Distinct from `TaxonomyBorrower`. | `getTaxonomyIdentity` | `isTaxonomyIdentityProvider` |
| `ProductSetPlanner` | Say, before anything is created, how the marketplace would build each component of one offer made of several products (a bundle), so a component that cannot be listed is named on the wizard's Review step instead of rejected afterwards. Read-only by contract (#3520). | `previewProductSet` | `isProductSetPlanner` |
| `OfferCurrencyDeclarer` | Declare the connection's real settlement currency, a pure/synchronous adapter-declared value (#3203, mirroring `getDescriptionFormat`) consumed by `DestinationCurrencyResolutionService` to answer the price-change currency-mismatch guard. The declared value is a FALLBACK — the operator-set `Connection.config.currency` key wins when set (#3159 review, BLOCKING), so a wrong fixed assumption (e.g. a non-PL Allegro storefront) always has a remedy. | `getDestinationCurrency` | `isOfferCurrencyDeclarer` |

**Adapter coverage:** Allegro implements every sub-capability except
`TaxonomyBorrower` (it owns its taxonomy) and `DeliveryPriceListReader`, including
`OfferQuantityBatchUpdater` and `EanCategoryMatcherStreaming` (#2208, epic
#2205); an adapter that ships only `EanCategoryMatcher` keeps working, because
`CategoryResolutionService` falls back to the batch method
(see the [README Implementations](../README.md#implementations)
section); Erli implements a reconciliation-first subset
([ADR-025](./architecture/adrs/025-erli-marketplace-adapter.md)): `OfferCreator`,
`OfferReader`, `OfferFieldUpdater`, `OfferStatusReader`, `OfferStockRestorer`,
`ResponsibleProducerReader`, `TaxonomyBorrower` (it reuses Allegro's taxonomy),
`DeliveryPriceListReader` and `OfferCurrencyDeclarer` (both Allegro and Erli declare `'PLN'`, matching the
PL-first / PLN-only assumptions already baked into each adapter). Amazon
implements `OfferCreator`, `OfferLister`, `OfferFieldUpdater`, `OfferStatusReader`,
`CatalogProductReader`, `CategoryBrowser`, `CategoryParametersReader`,
`EanCategoryMatcher` and `TaxonomyIdentityProvider`. WooCommerce and Shopify
carry only the base `updateOfferQuantity` (stock write-back to products they
published). InPost Von Halsky implements `OfferLister`, `OfferQuantityBatchUpdater`,
`PendingQuantityAckReconciler`, `OfferFieldUpdater` (price only), `OfferStatusReader`,
`OfferStockRestorer` and `OfferCurrencyDeclarer`.

### `ShopProductManagerPort` (listings) - 7

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `CategoryProvisioner` | Create / ensure a category exists on the destination shop before publishing. Also a registry-level capability (`CategoryProvisioner` ∈ `CoreCapabilityValues`). | `provisionCategory` | `isCategoryProvisioner` |
| `ShopCategoryBrowser` | Browse the shop's existing category tree (drill-down by parent) so an operator can pick a placement — the shop-side sibling of the marketplace `CategoryBrowser`. Every node is selectable (no leaf gate). Advertised-without-dispatch (not in `CoreCapabilityValues`): declared in the manifest for discovery, resolved by narrowing the `ProductPublisher` adapter. | `browseCategories` | `isShopCategoryBrowser` |
| `ShopAttributeReader` | Read the shop's store-wide global product attributes + their predefined terms so an operator can pick a structured attribute (linked on publish as `pa_*` + term ids), with free-text custom attributes as the fallback. Advertised-without-dispatch (not in `CoreCapabilityValues`): declared in the manifest for discovery, resolved by narrowing the `ProductPublisher` adapter. | `listAttributes`, `listAttributeTerms` | `isShopAttributeReader` |
| `ShopProductStatusReader` | Read a previously-published product's live shop-side publication status for the steady-state `ShopStatusSyncService` reconcile (#1845) — the shop-side sibling of `OfferStatusReader`. Optional `getShopVariationStatus` reads a grouped/multi-variant publish's CHILD variation status scoped under its parent (a variation lives at a different shop-native resource than a standalone simple product). Advertised-without-dispatch (not in `CoreCapabilityValues`): declared in the manifest for discovery, resolved by narrowing the `ProductPublisher` adapter. | `getShopProductStatus`, `getShopVariationStatus?` | `isShopProductStatusReader` |
| `ShopProductVisibilityWriter` | Take a published product off sale (WooCommerce draft, Shoper / PrestaShop inactive) and put it back, changing visibility and nothing else (#3962). Used when a product is deleted at the master: most shop connections cannot write stock, and stock 0 still sells where backorders are allowed, so hiding is what reliably stops the sale. Advertised-without-dispatch, narrowed from the `ProductPublisher` adapter. | `setShopProductVisibility` | `isShopProductVisibilityWriter` |
| `ShopCurrencyDeclarer` | Declare the shop's configured currency, the shop-side sibling of `OfferCurrencyDeclarer` (#3203). Kept optional rather than folded onto the base port, and ASYNC (`Promise<string \| null>`) unlike its marketplace sibling — a shop's real currency typically needs a live read (e.g. a store-settings call). | `getDestinationCurrency` | `isShopCurrencyDeclarer` |
| `ShopProductPriceUpdater` | Change the price of an already-published product WITHOUT re-sending the rest of it (#3505). `publishProduct` is a full upsert, so a price-only change through it would overwrite the shop's stock, title and description; `PriceChangeApplyService` uses this whenever the adapter has it and falls back to the guarded publish otherwise. Guard-only (not advertised, not in `CoreCapabilityValues`). | `updateShopProductPrice` | `isShopProductPriceUpdater` |

**Adapter coverage:** WooCommerce implements `CategoryProvisioner` (write),
`ShopCategoryBrowser` (read, #1834), `ShopAttributeReader` (read, #1835), and
`ShopProductStatusReader` (read, #1845, including the grouped-variation-aware
read) and `ShopProductPriceUpdater` on its `ProductPublisher` adapter. Shoper implements `CategoryProvisioner`
(write, #3713), `ShopCategoryBrowser`, `ShopAttributeReader` and
`ShopProductStatusReader` (read, #3806) on its `ProductPublisher` adapter.
Shopify implements all seven. PrestaShop as a publisher implements
`CategoryProvisioner`. WooCommerce, Shoper, Shopify and PrestaShop implement
`ShopProductVisibilityWriter` (#3962). Shopify is the only shop adapter that
implements `ShopCurrencyDeclarer`; a WooCommerce, Shoper or PrestaShop
destination still falls back to `Connection.config.currency` (or an
operator-set value) for the price-change currency-mismatch guard.

### `OrderProcessorManagerPort` / `OrderSourcePort` (orders) - 31

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `OrderFulfillmentUpdater` | Push a post-create status + tracking update to a destination order. | `updateFulfillment` | `isOrderFulfillmentUpdater` |
| `OrderStatusWriteback` | Relay an order-status change back to the originating marketplace (event-as-data). | `write` | `isOrderStatusWriteback` |
| `FulfillmentStatusReader` | Read a destination order's current fulfillment status. | `getFulfillmentStatus` | `isFulfillmentStatusReader` |
| `DestinationOptionsReader` | List a destination's carriers / order-statuses / payment-methods for mapping. | `listCarriers` · `listOrderStatuses` · `listPaymentMethods` | `isDestinationOptionsReader` |
| `SourceOptionsReader` | List a source's order-statuses / delivery-methods / payment-methods for mapping. | `listOrderStatuses` · `listDeliveryMethods` · `listPaymentMethods` | `isSourceOptionsReader` |
| `OrderCreateStockEffect` | Declare that creating an order on this destination lowered the shop's own stock, so core may consume the order's holds on positions that destination masters. Probed after the create; anything but a declared `true` keeps the holds until dispatch. Shoper answers from its `shopping_update_stock_on_buy` setting; PrestaShop from the state `validateOrder` created the order in (not `PS_STOCK_MANAGEMENT`, which does not gate the decrement), refusing packs and legacy `depends_on_stock` rows; WooCommerce from the `_reduced_stock` item meta on the created order's lines (stock drops only for a paid-like status on a stock-managed product). PrestaShop and WooCommerce answer for the order the same adapter instance just created, so a skipped create answers `false`. | `lowersStockOnOrderCreate` | `isOrderCreateStockEffect` |
| `ReturnSourceReader` | Read-only, cursor-capable ingestion of customer returns from an order source (feed plus per-return hydrate). Advertised-without-dispatch. | `listReturnFeed` · `getReturn` | `isReturnSourceReader` |
| `ReturnDecliner` | Ask the source to decline a customer return's refund. The one return write, kept separate so `ReturnSourceReader` stays read-only. | `declineReturn` | `isReturnDecliner` |
| `ComplaintResponder` | Answer a buyer's defect claim in the channel: whether the item comes back, then the decision (accept with a remedy, or reject). | `answerComplaintItemReturn`, `decideComplaint` | `isComplaintResponder` |
| `CommissionRefundClaimer` | File a claim for the sales commission of a returned item (Allegro refund claims). A seller money flow, separate from the buyer refund. | `claimCommissionRefund` | `isCommissionRefundClaimer` |
| `EmbeddedReturnsReader` | List the returns a source reports only inside an order (#4624, Erli), as keys its `getReturn` hydrates. Core asks after each order sync and enqueues the ordinary per-return sync, so a feedless source rides the same path. Guard-only. | `listReturnIdsForOrder` | `isEmbeddedReturnsReader` |
| `ReturnAuthorizer` | Ask the source to approve a return the buyer requested (#4624). An already-approved return answers as a success; a deterministic refusal raises `ReturnAuthorizeRejectedBySourceError`. Advertised-without-dispatch. | `authorizeReturn` | `isReturnAuthorizer` |
| `RefundExecutor` | Ask the source to actually move the buyer's money ([ADR-056](./architecture/adrs/056-refund-and-fiscal-authority-never-leave-ol.md)). A destination may also implement it, only to mirror a refund already paid on the source (#4100). Guard-only and opt-in per connection on the adapters that have it. | `executeRefund` | `isRefundExecutor` |
| `OrderCancelPreflight` | Answer whether the seller may cancel an order now, for a channel that has a rule about it (a paid order needs a refund first) and no cancel call that could refuse. Core asks before it voids a label; a throw refuses the cancel. Advertised-without-dispatch, and the manifest entry is required: core reads it before it builds the adapter. InPost Von Halsky answers it from the refunds of the order. | `checkOrderCancel` | `isOrderCancelPreflight` |
| `RefundSourceReader` | Read the settled payment refunds the channel itself made on an order (a seller refunding in the marketplace panel), so OpenLinker records them without executing anything. Advertised-without-dispatch. | `listRefunds` | `isRefundSourceReader` |
| `RefundFeedReader` | Report which orders the source refunded since a position, for a source where a refund does not change the order. The poll starts the ordinary order sync, which records the refund. Guard-only. | `listRefundFeed` | `isRefundFeedReader` |
| `RefundPaymentReader` | Read the payment behind a refund that the source accepted and pays later: pending, paid or declined with a reason. Advertised-without-dispatch: core reads the manifest name before it offers the question. | `readRefundPayment` | `isRefundPaymentReader` |
| `RefundPaymentRetrier` | Ask the source to try a declined refund payment again. **Moves money**, so only an operator's click may start it. Guard-only and opt-in per connection, like `RefundExecutor`. A certain refusal raises `RefundPaymentRetryRefusedError`; every other throw is an unknown result. | `retryRefundPayment` | `isRefundPaymentRetrier` |
| `OrderBillingDocumentUploader` | Attach an issued sales document (invoice or receipt summary) to the order it came from, on the source marketplace (#3549). Advertised-without-dispatch. | `uploadBillingDocument` | `isOrderBillingDocumentUploader` |
| `OrderBillingDocumentLinker` | Attach a LINK to a sales document to the source order, for documents a provider offers only as a url; OpenLinker never fetches the url itself (#3549). Advertised-without-dispatch. | `attachBillingDocumentLink` | `isOrderBillingDocumentLinker` |
| `OrderFulfillmentReadback` | Read the source's own view of an order's fulfilment, so "the marketplace was told" can be checked against the marketplace (complements the fire-and-forget `OrderStatusWriteback`). | `readFulfillment` | `isOrderFulfillmentReadback` |
| `OrderContactRefresher` | Reconcile an order the destination already holds with contact details the source revealed only later. Called best-effort on the create-skip path (the order is already mapped), never after a fresh create; a throw is warn-logged and does not change the sync result. Shoper replaces the placeholder phone it had to create the order with, but only while the shop order still carries it. Shopify fills the e-mail, phone and shipping-address phone the copy holds none of (never overwriting a value already there), and refuses a cancelled or closed copy with a named reason. | `refreshOrderContact` | `isOrderContactRefresher` |
| `OrderDeliveryUpdater` | Change the delivery of an order the destination already holds (shipping line, pickup point), for a buyer who switched parcel locker after paying. Called on the create-skip path only; a copy that is no longer editable answers a refusal, never a throw. Probed (ADR-046). | `updateOrderDelivery` | `isOrderDeliveryUpdater` |
| `OrderFeedBootstrap` | Report where the source's order feed stands now, so a connection with no order cursor starts from "now" instead of importing history (#4228). Guard-only (advertised-without-dispatch, never a manifest entry). Returns `null` only when the source has no orders (core then treats "only new orders" as every order and reads from the start). Throws on a failed read; core retries the poll and never falls back to history. Every shipped order source implements it: Allegro (`/order/event-stats`), Amazon, Erli, InPost Von Halsky, PrestaShop, WooCommerce, Shopify, Shoper and Subiekt. An adapter without it fails a connection's first poll when a start intent is stored (`OrderSyncStartUnavailableError`); core never falls back to history. | `headCursor` | `isOrderFeedBootstrap` |
| `OrderFeedDateBootstrap` | Report the feed cursor at the start of a date, so a connection the operator created "from {date}" imports only orders since then (#4228). Guard-only, like `OrderFeedBootstrap`; the manifest instead declares `orderSyncStartModes` so create-time validation needs no adapter instance. Must throw rather than return a cursor that silently means all or now. PrestaShop (refuses on a shop that cannot filter by `date_upd`), Amazon, InPost Von Halsky, WooCommerce, Shopify, Shoper and Subiekt implement it; Allegro and Erli do not (an event journal and an unread inbox have no date position). | `cursorForDate` | `isOrderFeedDateBootstrap` |
| `OrderWindowReader` | Read one page of a date window (`from`/`to`, `oldest-first` or `newest-first`) with its own opaque cursor and without touching the live feed cursor. Backs "import history newest-first" and the manual date-range import (`marketplace.orders.import`). Guard-only; the manifest declares `orderWindowImport: true`. Must throw rather than return an unfiltered page; items carry the same `eventKey` as the feed. Allegro, Amazon, InPost Von Halsky, PrestaShop, Shopify and Shoper implement it; WooCommerce, Erli and Subiekt do not. | `listOrdersInWindow` | `isOrderWindowReader` |
| `BuyerThreadReader` | List the buyer conversations and claims since a watermark, open one thread, mark it read (#3608, ADR-090). Guard-only. Allegro and PrestaShop. | `listBuyerThreads` · `getBuyerThread` · `markBuyerThreadRead` | `isBuyerThreadReader` |
| `BuyerMessageSender` | Answer a buyer in a thread, within the limits the channel declares (text length, files). Allegro (with files) and PrestaShop (through the OpenLinker module 1.12.0). | `buyerReplyLimits` · `replyToBuyer` | `isBuyerMessageSender` |
| `OrderMessageTypeSender` | Send one of the message types the channel offers for an order, for a channel that passes no buyer messages (Amazon SP-API Messaging). | `listOrderMessageTypes` · `sendOrderMessageType` | `isOrderMessageTypeSender` |
| `OrderCustomerNoteWriter` | Read and write the note the buyer sees on the order (WooCommerce customer notes, appended; Shoper public note, replaced). | `getOrderCustomerNotes` · `writeOrderCustomerNote` | `isOrderCustomerNoteWriter` |
| `BuyerReturnCommentReader` | Read what the buyer wrote when filing a return (Erli, InPost Von Halsky). Read-only. | `getBuyerReturnComments` | `isBuyerReturnCommentReader` |

**Adapter coverage:** `ReturnSourceReader` - Allegro, Amazon, Erli, InPost Von Halsky, PrestaShop (module 1.12.0) and Shopify.
`EmbeddedReturnsReader` - Erli.
`ReturnDecliner` - Allegro, InPost Von Halsky and Shopify. `CommissionRefundClaimer` - Allegro. `ComplaintResponder` - Allegro (claims). `ReturnAuthorizer` - Shopify.
`RefundSourceReader` - Allegro, InPost Von Halsky, PrestaShop, Shopify and WooCommerce. Each declares `refundObservationDefault`
in its manifest (`'on'` for InPost Von Halsky, whose order shows no refund; `'off'` for the other four), and a connection
turns the read on or off with `config.refundObservation` (#4767); `scripts/check-refund-observation-declarations.mjs` keeps
the declaration and the method in step.
`OrderCancelPreflight`, `RefundFeedReader` and `RefundPaymentReader` - InPost Von Halsky. `RefundPaymentRetrier` - InPost Von Halsky (opt-in, with `RefundExecutor`).
`OrderBillingDocumentUploader` and `OrderBillingDocumentLinker` - Allegro.
`OrderFulfillmentReadback` - Allegro, Amazon, Shoper and Shopify.
`OrderDeliveryUpdater` - Shopify. `OrderContactRefresher` - Shoper and Shopify.
`RefundExecutor` - Shopify (opt-in, `config.refundsThroughShopify`), InPost Von Halsky
(opt-in, `config.refundsThroughInpost`) and Amazon (opt-in, `refundsEnabled`); on every other connection OpenLinker records a
refund made out of band and moves no money.

There is no OL-owned order-status state machine on these ports. The order
lifecycle phase is derived from facts
([ADR-059](./architecture/adrs/059-order-lifecycle-derived-phase.md)), and an
operator cancel or edit is a core service rather than an adapter method. See
[#1032](https://github.com/openlinker-project/openlinker/issues/1032) for the
original scope.

### `ShippingProviderManagerPort` (shipping) - 7

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `LabelDocumentReader` | Fetch the label document for an already-registered shipment. | `fetchLabel` | `isLabelDocumentReader` |
| `DispatchProtocolReader` | Generate a handover / dispatch protocol for a batch of shipments. | `generateProtocol` | `isDispatchProtocolReader` |
| `PickupPointFinder` | Search the carrier's pickup points / lockers (e.g. Paczkomat). | `findPickupPoints` | `isPickupPointFinder` |
| `ShipmentCanceller` | Cancel / void a registered shipment. | `cancelShipment` | `isShipmentCanceller` |
| `ReturnLabelIssuer` | Honour `direction: 'return'` on `generateLabel`: the buyer sends to the merchant's point. Declared, because an adapter ignoring the field would buy an ordinary label to the buyer. | `issuesReturnLabels` (flag) | `isReturnLabelIssuer` |
| `ParcelRequirementsReader` | Declare what parcel data the carrier requires (explicit dimensions, a size template, or weight only), so core needs no carrier names. Synchronous. | `getParcelRequirements` | `isParcelRequirementsReader` |
| `ShipmentReferenceReconciler` | Look a shipment up at the carrier by the reference OpenLinker stamped at creation, to recover a label whose `generateLabel` response was lost instead of buying a second one. | `findShipmentByReference` | `isShipmentReferenceReconciler` |
| `ShippingServiceCatalogReader` | List the carrier services a broker connection can buy labels for, so a routing rule can name one (`providerServiceId`, #4497). Own-contract carriers do not implement it. | `listShippingServices` | `isShippingServiceCatalogReader` |

**Adapter coverage:** `LabelDocumentReader` - Allegro, InPost, DPD and Furgonetka.
`DispatchProtocolReader` and `PickupPointFinder` - InPost, DPD and Furgonetka.
`ShipmentCanceller` - Allegro, InPost and Furgonetka. `ReturnLabelIssuer` - InPost. `ParcelRequirementsReader` -
Allegro, DHL Parcel, Furgonetka and InPost. `ShipmentReferenceReconciler` - InPost and Furgonetka.
`ShippingServiceCatalogReader` - Furgonetka.

### `InvoicingPort` (invoicing) - 15

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `RegulatoryStatusReader` | Read the clearance status of a previously-submitted document. | `getClearanceStatus` | `isRegulatoryStatusReader` |
| `RegulatoryTransmitter` *(extends `RegulatoryStatusReader`)* | Submit a document to the tax authority for clearance (+ read its status). | `submitForClearance` | `isRegulatoryTransmitter` |
| `RegulatoryResubmitter` | Re-trigger transmission of an ALREADY-ISSUED document (e.g. the operator "resend to KSeF" action on a rejected document) — flat, not `extends RegulatoryStatusReader`. | `resubmitForClearance` | `isRegulatoryResubmitter` |
| `RegulatoryDocumentReader` | Retrieve the authority's confirmation document (e.g. the PL UPO) or a rendered view for a cleared document. | `getRegulatoryDocument` | `isRegulatoryDocumentReader` |
| `CorrectionIssuer` | Issue a correcting document (e.g. KSeF `KOR`) against an original. | `issueCorrection` | `isCorrectionIssuer` |
| `OfflineResubmitter` | Retransmit a document issued with legal effect during a clearance-authority outage (degraded-mode `pending-submission`) once the authority recovers. | `resubmit` | `isOfflineResubmitter` |
| `RegulatoryRecordLocator` | Last-resort crash-recovery lookup: query the authority by business coordinates (seller id, document number, issue-date window) to learn whether an interrupted submit actually landed. | `locateByQuery` | `isRegulatoryRecordLocator` |
| `BankAccountsReader` | List the seller's payable bank accounts known to the provider (live picker for Transfer invoices). | `listBankAccounts` | `isBankAccountsReader` |
| `BankAccountDefaultSetter` *(extends `BankAccountsReader`)* | Mark an account as the provider's own default, keeping it in sync with the account OL stamps on Transfer invoices. | `setDefaultBankAccount` | `isBankAccountDefaultSetter` |
| `PaymentStatusReader` | Authoritative re-read of a document's payment state (a provider payment webhook is only a trigger, never trusted as the system of record). | `getPaymentStatus` | `isPaymentStatusReader` |
| `PaymentMarker` | Push an authoritative "paid" state to the provider for an order settled elsewhere (e.g. a marketplace order the seller's bank statement can't auto-match). | `markPaid` | `isPaymentMarker` |
| `InvoiceEmailSender` | Trigger the provider to render and email the already-issued invoice to the buyer. | `sendByEmail` | `isInvoiceEmailSender` |
| `BuyerIdentityCorrector` | Marker: the `CorrectionIssuer` really puts `IssueCorrectionCommand.buyerOverride` on the correcting document. `InvoiceService` refuses an override for an adapter that does not declare it. | `honoursBuyerOverride` (always `true`) | `isBuyerIdentityCorrector` |
| `RegulatoryVerificationLinkReader` | Return the authority's public link that opens a cleared document in its own portal (e.g. the PL KSeF "KOD I"). A URL, not bytes. | `getVerificationLink` | `isRegulatoryVerificationLinkReader` |
| `DocumentNumberConsumer` | Marker: the adapter relies on OpenLinker to allocate the legal, sequential document number from the connection's numbering series (OL-numbered provider, e.g. KSeF FA(3) `P_2`). Providers that number documents themselves (inFakt/Subiekt) do NOT implement it. | `consumesDocumentNumber` (marker) · `numberingTimeZone` · `maxDocumentNumberLength?` | `isDocumentNumberConsumer` |

**Adapter coverage:** KSeF implements `RegulatoryTransmitter`,
`CorrectionIssuer`, `BuyerIdentityCorrector`, `RegulatoryVerificationLinkReader`,
`RegulatoryDocumentReader`, `OfflineResubmitter`, `RegulatoryRecordLocator` and
`DocumentNumberConsumer`; Infakt implements `RegulatoryStatusReader` (it relays to
KSeF rather than transmitting directly), `RegulatoryResubmitter`, `CorrectionIssuer`,
`RegulatoryDocumentReader`, `BankAccountsReader` / `BankAccountDefaultSetter`,
`PaymentStatusReader`, `PaymentMarker` and `InvoiceEmailSender`;
Fakturownia implements `RegulatoryStatusReader` (the same relay split as Infakt),
`CorrectionIssuer`, `RegulatoryDocumentReader`, `RegulatoryRecordLocator`,
`PendingDocumentResolver` and `BankAccountsReader`;
Subiekt GT and Subiekt nexo each implement `RegulatoryStatusReader`,
`RegulatoryRecordLocator`, `CorrectionIssuer`, and `BankAccountsReader` /
`BankAccountDefaultSetter`, and Subiekt GT also `PaymentStatusReader` —
two separate InsERT products on two separate bridges, never one adapter; eparagony.pl implements
`RegulatoryStatusReader`, `DocumentNumberConsumer` and `CorrectionIssuer` (#3193), on the same relay
split as Infakt for the base document — it hands the document to the national
e-invoicing hub on the seller's behalf and reads back the clearance, never
holding the authority session itself — while `CorrectionIssuer.issueCorrection`
composes the vendor's sibling `eCorrectiveInvoice` document kind directly. (See
the [README Integrations](../README.md#integrations) section.)

See [ADR-026](./architecture/adrs/026-country-agnostic-invoicing-domain.md) for
the country-agnostic invoicing design.

### `FiscalizationPort` (fiscalization) - 2

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `FiscalRegistrationLocator` | Resolve an `in-doubt` outcome by querying the provider for a registration already made under this `(connectionId, idempotencyKey)` pair — never a resubmit. | `locateByQuery` | `isFiscalRegistrationLocator` |
| `ReceiptLineNameBudget` | Declare how many characters of a receipt line name, rate suffix included, the registering mechanism compares, so core holds no regime number (#3914, ADR-046 shape). | `getReceiptLineNameMaxLength` | `isReceiptLineNameBudget` |

**Adapter coverage:** eparagony.pl implements `FiscalRegistrationLocator` and
`ReceiptLineNameBudget` (40 characters). No
device/peripheral sub-capability exists: `print`/`fiscalize` are booleans inside
the vendor's document payload, not separate operations, and no known adapter
exposes fiscal-printer control as a distinct call — see
[ADR-042 § Decision 5](./architecture/adrs/042-fiscalization-capability.md) for
why one was designed and then not built. A periodic journal/audit export
(`FiscalJournalExporter`) is the *named first extension point* for a future
adapter, not yet implemented by any shipped one.

See [ADR-042](./architecture/adrs/042-fiscalization-capability.md) for the
fiscalization capability design.

### `ProductMasterPort` (products) - 5

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `BulkProductReader` | The bulk-read rung ([ADR-048](./architecture/adrs/048-incremental-catalog-replication.md)): prefetch many products in a few requests. A void warm-up, not a second sync path. Guard-only. | `prefetchProducts` | `isBulkProductReader` |
| `BundleReader` | State the composition of a product the master sells as a bundle (a PrestaShop pack, a Subiekt komplet), in the master's own identifiers; mapping them to OL variants is core's job (#3932). Guard-only. | `readBundleComposition` | `isBundleReader` |
| `ProductCreator` | Declare that the master really creates a product sent from OpenLinker (e.g. a bundle made in OL), so a caller can say so before an operator fills a form (#3935). Guard-only. | `createProduct` (the base method, declared real) | `isProductCreator` |
| `ModifiedProductLister` | The **modified-since rung** of the master capability ladder — enumerate only the external ids whose product record changed after a caller-supplied watermark, instead of the whole catalog. | `listExternalIdsModifiedSince` | `isModifiedProductLister` |
| `ProductTaxRateReader` | State the tax rate a product (or variant) carries in the master (ADR-063). MUST answer `unknown` rather than a `'0'` code when the read did not establish the rate; `inherited` says a variant defers to its product. Optional `readsTaxRatePerVariant` says whether the master keys tax per variant (PrestaShop does not). Guard-only, resolved by narrowing the dispatched `ProductMaster` adapter. | `readProductTaxRate`, `readsTaxRatePerVariant?` | `isProductTaxRateReader` |

**Adapter coverage:** `ModifiedProductLister` - WooCommerce (`modified_after` +
`dates_are_gmt=true`, WC ≥ 5.8), Shoper, Shopify and Amazon. `BulkProductReader` -
PrestaShop, Shoper, Shopify and Amazon. `ProductTaxRateReader` - PrestaShop,
Shoper, Shopify, Amazon, Subiekt GT and WooCommerce. `BundleReader` - PrestaShop
and Subiekt GT. `ProductCreator` - PrestaShop, WooCommerce and Subiekt GT.

PrestaShop deliberately does **not** declare `ModifiedProductLister`: a combination write
does not bump the parent product's `date_upd`, and neither `ps_product_attribute`
nor `ps_stock_available` carries a mutation timestamp to union against, so a delta
path would look healthy while silently skipping every variant-level change
(measured in #2221 — see the ADR-048 amendment). A master declaring nothing stays
on the base port's enumerate-only behaviour, which is correct rather than degraded.

**Guard-only**, unlike the advertised-without-dispatch sub-capabilities above: the
`ModifiedProductLister` name is absent from every adapter manifest and from `CoreCapabilityValues`, and is
resolved solely by narrowing a dispatched `ProductMaster` adapter. A connection's
`enabledCapabilities` is stamped at create and never retro-filled, so *gating* on a
newly advertised name would drain nothing for every connection that already exists;
not advertising it removes the temptation to gate on it. Consumers of the guard:
the worker's `master.product.syncDelta` handler and the catalog-trust read
(`CatalogTrustService`, #2258), which reports the declared rung to the operator.

Read caveat: the freshness reported is **product-level only**. A WooCommerce
variation edit does not bump the parent's `date_modified`
([WC #19562](https://github.com/woocommerce/woocommerce/issues/19562)), and stock
is not on this rung at all. See
[ADR-048](./architecture/adrs/048-incremental-catalog-replication.md).

### `InventoryMasterPort` (inventory) - 2

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `BulkInventoryReader` | The bulk-read rung for stock (#2648): prefetch stock for many products in a few requests. A void warm-up; the per-product sync body still runs. Guard-only. | `prefetchInventory` | `isBulkInventoryReader` |
| `InventoryEventTargetResolver` | Translate a stock webhook keyed by something other than the product (Shopify's `inventory_levels/update` names an inventory item and a location) into the product external id to sync. Runs in the sync job, not at ingress; `null` means nothing to sync. Guard-only. | `resolveEventProductExternalId` | `isInventoryEventTargetResolver` |

**Adapter coverage:** `BulkInventoryReader` - PrestaShop, Shoper, Shopify and
Amazon. `InventoryEventTargetResolver` - Shopify.

### `FulfillmentExecutorPort` (fulfillment) - 1

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `FulfillmentStatusSource` | The pull-shaped progress read for a fulfilment holder that is polled rather than pushing. Advertised-without-dispatch; the guard probes the method at runtime. Named `getWorkFulfillmentStatus` so the orders `FulfillmentStatusReader` probe cannot match it. | `getWorkFulfillmentStatus` | `isFulfillmentStatusSource` |

**Adapter coverage:** Amazon Multi-Channel Fulfillment. The OpenLinker OMS
executor deliberately does not implement it, because it would read its own
counters back as observed progress.

### `FulfillmentRouterPort` (fulfillment) - 1

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `DraftRuleEvaluator` | Dry-run the same order through the saved ruleset and an unsaved draft over one snapshot of the facts, so an operator can compare before arming a rule (#2954). Lives in `@openlinker/oms` (`libs/oms/src/routing/draft-rule-evaluator.capability.ts`), not `libs/core`, because routing rules are OMS vocabulary. Guard-only. | `evaluateAgainstDraft` | `isDraftRuleEvaluator` |

**Adapter coverage:** the OpenLinker OMS router.

### Sales documents (no base port) - 2

| Sub-capability | What it does | Method(s) | Guard |
|---|---|---|---|
| `SelfRoutingDocumentKind` | A document-issuing destination that decides its own originating-document kind at issuance, bypassing `resolveSalesDocumentRouting` ([ADR-041](./architecture/adrs/041-sales-document-routing-policy.md) decision 9). Not bound to one base port: it applies to `InvoicingPort` or `FiscalizationPort`. | `selfRoutesDocumentKind` (returns `true`) | `isSelfRoutingDocumentKind` |
| `ZeroValueLineSupport` | Declare whether the provider accepts a document line priced 0,00, so the "show at 0,00" gift form is offered only where it can be issued (#3930). Shared by invoicing and fiscalization adapters. Guard-only; declaring nothing means the form is not offered. | `acceptsZeroValueLine` | `isZeroValueLineSupport` |

**Adapter coverage:** `SelfRoutingDocumentKind` - none yet.
`ZeroValueLineSupport` - KSeF, Infakt, Subiekt GT, Subiekt nexo and eparagony.pl
(invoicing and fiscalization adapters).

---

## Fulfillment authorities

Not a ports table. The six rows below are the **independently assignable
fulfillment authorities** of [ADR-052](./architecture/adrs/052-independently-assignable-fulfillment-authorities.md)
— "OMS" is not one thing a connection either holds or does not, it is authority
assigned per *what a party physically controls*. They appear here because this
is the developer-facing vocabulary reference, and because three of the six are
gated by a real adapter capability while three are named by configuration alone
(`config-only`) — a distinction a reader looking up a capability name needs.

`owningContext` names where resolution and enforcement live
([ADR-053](./architecture/adrs/053-fulfillment-authority-vocabulary-leaf.md));
the vocabulary leaf itself imports nothing from those contexts. `fulfillment`
and `returns` now exist as core contexts (`libs/core/src/fulfillment`,
`libs/core/src/returns`).

> **Pinned.** This table is a mirror of `AuthorityKindValues` and
> `AUTHORITY_KIND_DESCRIPTORS` in
> `libs/core/src/fulfillment-authority/domain/types/authority-kind.types.ts`,
> enforced by `scripts/check-authority-kind-mirror.mjs` under
> `pnpm check:invariants`. The fenced comments below are the parser's boundary —
> do not remove them. If the table disagrees with the code, the code wins.

<!-- authority-kinds:start -->

| # | Kind | Capability | Config key | Owning context |
|---|---|---|---|---|
| A1 | `availability` | `AvailabilityAuthority` | `availabilityAuthority` | `inventory` |
| A2 | `sourcing` | `config-only` | `sourcingAuthority` | `fulfillment` |
| A3 | `fulfillment-execution` | `FulfillmentExecutor` | `fulfillmentExecutor` | `fulfillment` |
| A4 | `order-lifecycle` | `config-only` | `orderLifecycleAuthority` | `orders` |
| A5 | `returns-disposition` | `ReturnsAuthority` | `returnsAuthority` | `returns` |
| A6 | `refund-trigger` | `config-only` | `refundTrigger` | `orders` |

<!-- authority-kinds:end -->

**Seven questions, six kinds.** `AuthorityKindValues` above enumerates what can
be *assigned*; the operator-facing surface asks one more question — "who issues
invoices and receipts?" — whose answer is owned by the `sales-documents` context
(ADR-041) and is therefore reached by a link, never mirrored here. The question
space is its own vocabulary, `AuthorityQuestionValues` (#2351), and a spec pins
its six non-null kinds to this table's six, in order.

**A6 is never assignable away from OL** ([ADR-056](./architecture/adrs/056-refund-and-fiscal-authority-never-leave-ol.md)).
Its config key is read so an operator's claim is *observable*, never so it can be
honoured: an OMS requests a refund and OL executes or refuses with a persisted
reason.

**There is no A7 row.** ADR-052 enumerates six authorities with
invoicing/fiscalization "already resolved by ADR-041", whose router is shipped
code. A7 has an owning context already — `sales-documents` — so it carries no
`AuthorityKind` member. Do not "fix" the count to seven.

---

## Adding a capability or sub-capability

1. **Port** → `libs/core/src/<ctx>/domain/ports/<name>.port.ts`; export from the context barrel. If it should be registry-resolvable, decide whether it joins the closed `CoreCapabilityValues` set or stays an open-world string (#576).
2. **Sub-capability** → `libs/core/src/<ctx>/domain/ports/capabilities/<name>.capability.ts`: the interface **plus** the co-located `is{Capability}` guard. Export both from the context barrel.
3. **Update this file** in the same PR — add the row(s) above. The counts in each section heading are part of the contract; bump them.

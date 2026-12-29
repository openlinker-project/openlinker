# Production API audit: Amazon / Shopify / eBay / TikTok Shop

Part of epic #2878.

## Why this file exists

What follows is read **only from each platform's production API documentation** - what is
available for each OpenLinker capability, and where something isn't, why, with a direct doc link.
No sandbox testing, no comparison to sandbox behaviour - `SPIKE-2879-shopify-admin-api.md`,
`SPIKE-2880-ebay-sell-apis.md` and `SPIKE-2881-amazon-sp-api.md` cover that (dev store, eBay sandbox
and SP-API static sandbox respectively). The TikTok Shop spike (#2882) is still open, so nothing in
the TikTok column has been confirmed by a call. This file answers a narrower question - what does the
vendor's own production documentation say - using doc pages. Where it quotes a sandbox answer from a
spike, it names the spike.

Facts are as of **2026-12-28**. Amazon and Shopify now ship as OpenLinker plugins; where the plugin
serves a capability in a narrower sense than this table, the cell says so.

`developer.ebay.com` returns `HTTP 403` to automated fetchers (curl, scripted fetch); the mirror
host `www.edp.ebay.com` serves the same content and was used instead. `partner.tiktokshop.com/docv2`
is a client-side-rendered SPA that returns an empty shell to a plain fetch; it was read with a
real rendered browser session instead - no sign-in is required for any of it.

**Legend**: ✅ available in production · ❌ not available · ⚠️ available with a real caveat · 🔒 gated behind vendor approval

---

## Capability matrix

| OL capability | Amazon | Shopify | eBay | TikTok |
|---|---|---|---|---|
| `ProductMaster` | ⚠️ the catalogue itself is Amazon-owned: every offer attaches to an ASIN shared by every seller of that item (see below). OpenLinker ships a narrower, read-only version over the seller's own listings | ✅ `Product` carries variants, options, media, metafields | ⚠️ `inventory_item` is a full, seller-owned product record (title, description, images, attributes, identifiers) - see below | ❌ products are grouped into categories predefined by TikTok - TikTok Shop is a destination, not a master |
| `InventoryMaster` | ⚠️ FBA stock is read-only (every operation is a GET). OpenLinker ships a narrower version: it reads seller-fulfilled stock and optionally FBA stock, and writes seller-fulfilled stock only | ✅ eight quantity names, of which four are being replaced by bins (see below) | ❌ `inventory_item.availability.quantity` is seller-owned and writable, but nothing on eBay independently tracks stock the way a warehouse system does | ❌ same reasoning as `ProductMaster` |
| `OrderSource` | ⚠️ rate-limited: `searchOrders` 0.0056 req/s (about one call every 3 minutes), burst 20 | ⚠️ orders from the last 60 days only, unless the `read_all_orders` scope is granted | ✅ `ORDER_CONFIRMATION` push notification, sent to the seller when checkout completes and payment clears; it carries ids only, so read the order with `getOrder` and keep polling | ✅ `Get Order List` pages orders by create or update time; the webhook is an optional trigger |
| `OfferManager` (stock write) | ✅ | ✅ `inventorySetQuantities` | ✅ two-level: `inventory_item` (SKU quantity) is separate from `offer` (per-marketplace listing). One SKU on several marketplaces is unproven, because eBay's own pages contradict each other; plan one SKU per marketplace | ✅ dedicated `Update Price` + `Update Inventory` (+ a Global Inventory variant for cross-border) |
| `OfferCreator` | ⚠️ 🔒 works for an existing ASIN or a new one with a GTIN; a brand-new product with no GTIN needs a manual, non-API exemption request (see below) | n/a, covered by `ProductPublisher` | ✅ `createOffer` + `publishOffer` | ⚠️ asynchronous: `Draft → Pending → Activate\|Failed`; a failed re-review after an edit keeps the previous live version rather than pulling the listing |
| `OfferStatusReader` | ✅ | ✅ | ✅ | ✅ |
| `OfferDeactivator` | ⚠️ no deactivate verb: set quantity 0, or end the offer with a past `purchasable_offer.end_at`; `deleteListingsItem` deletes the listing | ✅ product status `DRAFT`/`ARCHIVED` or `publishableUnpublish`; in OpenLinker this is `ShopProductVisibilityWriter`, not an offer capability | ✅ | ✅ `Deactivate Products`/`Activate Product` with `Seller_deactivated`/`Platform_deactivated` states |
| `CategoryBrowser` | ⚠️ the whole browse-node hierarchy is retrievable via a Reports API report, not a live paginated REST call (see below). OpenLinker's shipped `CategoryBrowser` lists product types, not browse nodes | ✅ | ✅ | ✅ `Get Categories` (the tree) + `Get Category Rules` + `Get Category Attributes` |
| `CatalogProductReader` | ✅ `searchCatalogItems` resolves an ASIN by GTIN/UPC/EAN via `identifiers`+`identifiersType` | n/a | ⚠️ needs an authorization-code token; the marketplace list does not include Poland (see below) | ❌ |
| `ProductPublisher` | ❌ (see note below) | ✅ `productSet` (content) + `publishablePublish` (channel visibility) | ❌ | ❌ |
| `OrderProcessorManager` | ❌ (see note below) | ✅ `orderCreate` - main limits: one discount code per order, automatic discounts must be replicated by hand, no `@idempotent` support, duties cannot be set, five orders per minute on trial and development stores | ❌ | ❌ |
| `FulfillmentExecutor` | ⚠️ 🔒 Multi-Channel Fulfillment (`createFulfillmentOrder`/`getFulfillmentOrder`/`cancelFulfillmentOrder`) lets a seller submit an order from any channel for FBA to execute - single-axis status only, gated behind a separate "Amazon Fulfillment" SP-API role. OpenLinker ships it on v2020-07-01, which Amazon now lists as legacy | ⚠️ the data model is a near-exact ADR-054 match (`FulfillmentOrder`, `status`×`requestStatus`, server `supportedActions`), but Shopify fulfils nothing itself: it relays a request to a fulfillment service, for Shopify orders only. The OpenLinker plugin does not offer it | ❌ | ⚠️ 🔒 the same shape as Amazon MCF: `Create/Get/Cancel FBT MCF Order` lets a seller submit an order from another sales channel for TikTok's FBT warehouses to fulfill - gated behind the `seller.fbt.info` scope and FBT enrollment, and the enrollment check is documented as US-only |
| `ReturnSourceReader` | ⚠️ readable via Reports API's general MFN returns reports (RMA/ASIN/reason, 60-day window) and the External Fulfillment API; a refund is written through a Feeds API flat-file feed with per-item amounts, not a targeted return-decision call | ✅ | ⚠️ the Post-Order API still answers, but eBay decommissions all of it by 2027-06-30; build on the GraphQL return, inquiry and cancellation APIs (see below) | ✅ dedicated read/write resource (`Search/Approve/Reject Return`); `Create Return` is not open to sellers outside the US |
| `ShippingProviderManager` | ⚠️ label buying is documented for a limited set of countries, and Poland is in neither list; whether a Polish seller can buy a label for an Amazon order is unverified (see below) | ⚠️ `shippingLabelPurchase` (API 2026-07+) buys Shopify Shipping labels for a Shopify fulfillment order; Poland is not among the countries Shopify lists | 🔒 Limited Release and USPS only | ⚠️ labels come from `Ship Package` + `Get Package Shipping Document`, for packages shipped with TikTok Shipping |
| Tax rate **on order line** | ❌ in the Orders API; the VAT Calculation Service invoice data report has `item-vat-rate` for enrolled sellers | ✅ `TaxLine.rate` (decimal) and `ratePercentage` (Float) | ❌ | ⚠️ `Get Order Price Details` returns `tax_rate` per line; whether it is filled for EU orders needs a live check |
| Tax rate **written at publish** | ✅ `product_tax_code` - a category code (`A_GEN_TAX`, `A_GEN_NOTAX`, …), never a numeric percentage; Amazon's VAT Calculation Service derives the rate from the code plus jurisdiction | ❌ no rate field, only `taxable` (yes/no) | ✅ `vatPercentage` - a number, so it cannot carry an exemption code | ❌ no such field found in the Create Product schema or Category Rules |
| Buyer PII | ⚠️ 🔒 relay email; PII must be deleted within 30 days of delivery (not of ingestion); a penetration test every 365 days + a vulnerability scan at least every 30 days | ⚠️ custom apps need no review, but the developer must request access to protected customer data in the Dev Dashboard (granted at once); apps created in a store's admin get names, addresses, emails and phones only on plans that include it | ⚠️ email returned for up to 14 days, name and phone for up to 90 days | ⚠️ address redacted for FBT and TikTok Shipping, not for Seller Shipping; email always anonymized; no decrypt endpoint (see the redaction table below) |
| Usable sandbox | ⚠️ | ⚠️ | ⚠️ | ⚠️ Development Shops, Poland included; needs a Partner Center account |

**On `ProductPublisher` and `OrderProcessorManager` for Amazon/eBay/TikTok**: both model a
shop-backend relationship - publishing a product's own content to a destination's storefront, or
creating an order record on a destination that owns its own order system for a sale made
elsewhere. None of the three marketplaces has either: a listing lives on the
platform's own site (on an Amazon-owned ASIN, on eBay from the seller's own record with an optional
catalog match, in a TikTok-defined category) rather than on a seller-hosted storefront,
and every order on all three originates from a buyer checking out on that platform's own site -
there is no operation on any of them that lets a seller inject an externally-originated sale into
the platform's order system. Only Shopify, which is a genuine shop backend rather than a pure
marketplace, answers ✅ on both.

**Three things the table above has no row for:**

- TikTok Shop opened in Poland on 15 June 2026, and Polish sellers can register. The "Regions and
  languages" page (last updated 2026-07-06) has no `pl-PL` row, but that page covers text localization
  and defers to TikTok's market list, so check supported locales per endpoint.
  https://newsroom.tiktok.com/introducing-tiktok-shop-in-poland
- TikTok Shop and eBay both have a genuine push notification for a brand-new order
  (`ORDER_STATUS_CHANGE` and `ORDER_CONFIRMATION` respectively). Amazon's push is SQS/EventBridge
  only - no HTTP webhook exists in SP-API at all.
- Amazon and TikTok Shop both have a Multi-Channel-Fulfillment-shaped capability: a seller submits
  an order that originated on another sales channel and the platform's own fulfillment network
  (FBA / FBT) picks, packs and ships it. Amazon's is `Fulfillment Outbound API`
  (`createFulfillmentOrder`); TikTok's is `Create FBT MCF Order`, with an explicit
  `external_order_id` field for the order id in the caller's OMS. Both are gated behind a
  separate role/scope and program enrollment. TikTok documents the enrollment check as US-only, so
  treat its version as unavailable to EU and Polish sellers.

---

## eBay

| Capability | Status | Note |
|---|---|---|
| Publish (`inventory_item → offer → publish`) | ✅ | |
| Return / case / cancellation management | ⚠️ | The Post-Order API still answers but is decommissioned in full by 2027-06-30; use the GraphQL APIs for new work (see below) |
| Refund money | ✅ | The Fulfillment API's `issueRefund`, or GraphQL `processReturnRefund` / `processOrderInquiryRefund` for a return or inquiry |
| Order read | ⚠️ | Excludes any order that never completed checkout |
| New-order push notification | ✅ | `ORDER_CONFIRMATION` (Notification API), sent when checkout completes and payment clears |
| RFC 9421 signing | ⚠️ | Mandatory for EU/UK sellers, wider than refunds alone |
| Logistics (shipping labels) | 🔒 | Limited Release, USPS only |
| Catalog API (GTIN/EAN match) | ⚠️ | Needs an authorization-code token; Poland is not a supported marketplace |
| Store's own category tree | ✅ | Needs an eBay Store subscription |

### Post-Order API - on its way out

**Do not build on this API.** eBay states that *"all Trading API calls and all Post-Order API
methods"* are *"being decommissioned by June 30, 2027"*. The deprecation page already lists the
cancellation methods (2026-12-01) and the inquiry and case methods (2026-12-08); it has no row yet for
the return methods. The replacements are the GraphQL return, order inquiry and cancellation APIs.
https://developer.ebay.com/updates/newsletter/q4_2026 ·
https://developer.ebay.com/develop/guides/sell/modern-apis-migration-guide

The Sell API index lists these Post-Order operations, which still answer until then
(`createReturnRequest` acts on behalf of the buyer, and the migration guide lists it as decommissioned
on 2026-03-16):

| Resource | Live operations |
|---|---|
| `return` | `searchReturns`, `getReturn`, `createReturnRequest`, `processReturnRequest`, `issueReturnRefund`, `markItemReceived`, `escalateReturn`, `addShippingLabelInfo`, `uploadReturnFile`, `getReturnFiles`, `getReturnPreferences`/`setReturnPreferences`, `getShipmentTrackingInfo`, `sendReturnMessage` |
| `casemanagement` | `getCase`, `appealCaseDecision`, `searchCases` |
| `inquiry` | `getInquiry`, `escalateInquiry`, `issueInquiryRefund`, `provideInquiryShipmentInfo`, `searchInquiries`, `sendInquiryMessage` |
| `cancellation` | `createCancellationRequest`, `checkCancellationEligibility`, `searchCancellations`, `getCancellation`, `approveCancellation`, `rejectCancellation` |

https://developer.ebay.com/develop/api/sell/post_order_api

Four groups of Post-Order methods are already decommissioned, all sitting
on the same **pre-submission draft / return-shipping-label / older refund-confirmation** sub-flow
rather than on the resources above:

| Decommission date | Methods |
|---|---|
| 2026-01-20 | `Cancel Return Request`, `Check Return Eligibility`, `Check Shipping Label Print Eligibility`, `Create Return Draft`, `Delete Return Request Draft File`, `Get Return Draft`, `Get Return Request Draft Files`, `Initiate Return Shipping Label`, `Mark Return Refund Received`, `Mark Return Refund Sent`, `Mark Return Shipped`, `Send Return Shipping Label`, `Update Shipment Tracking Info`, `Update Return Draft`, `Upload Return Request Draft File`, `Void Shipping Label` |
| 2026-02-02 | `Get Return Estimate`, `Get Return Shipping Label`, `Submit Return File`, `Check Inquiry Eligibility` |
| 2026-03-02 | `Close Case`, `Issue Case Refund`, `Provide Case Shipment Info`, `Provides Return Address`, `Confirm Cancellation Refund` |
| 2026-03-16 | `Close Inquiry`, `Confirm Inquiry Refund`, `Create Inquiry`, `Provide Inquiry Refund Info` |

https://developer.ebay.com/develop/get-started/api-deprecation-status

The migration guide maps `Issue Case Refund` to GraphQL `processOrderInquiryRefund` (item not received)
or `processReturnRefund` (return). `Close Case`, `Confirm Inquiry Refund` and `Confirm Cancellation
Refund` are buyer-facing and have no replacement. `Provide Inquiry Refund Info` has none either.

### Fulfillment API

- `GET /sell/fulfillment/v1/order[/{orderId}]` - https://developer.ebay.com/api-docs/sell/fulfillment/resources/order/methods/getOrders
  Excludes any order that never completed checkout.
- `POST .../issue_refund` - https://developer.ebay.com/api-docs/sell/fulfillment/resources/order/methods/issueRefund
  A general refund path independent of any return/case/inquiry record. Requires RFC 9421 signing
  for EU/UK sellers. GraphQL `processReturnRefund`/`processOrderInquiryRefund` are the
  refund paths tied to a specific return or inquiry.

### Notification API topics

The Order Management group includes a genuine new-order push topic:

- `ORDER_CONFIRMATION` - sent when the buyer completes checkout and payment clears. Needs a user token
  with a `sell.fulfillment` scope. The payload has only order, line and listing ids plus quantity.
  SPIKE-2880 did not see the topic in the sandbox, so sandbox support is unproven.
- `ORDER_CANCELLATION_ACTIVITY` - *"sent to a seller when an order cancellation is initiated"*
- `ITEM_COMMITMENT_CANCELLATION_ACTIVITY`
- `ORDER_RETURN_ACTIVITY` - *"sent to a seller when a return lifecycle activity occurs"*
- `ORDER_INQUIRY_ACTIVITY` - *"sent to a seller when an inquiry lifecycle activity occurs"*
- `ITEM_MARKED_SHIPPED`
- `BUYER_REQUESTED_PURCHASE_QUOTE`, `PURCHASE_QUOTE_CANCELLATION_ACTIVITY`

Other groups on the same page cover listing (`LISTING`, `ITEM_AVAILABILITY`,
`LISTING_PREVIEW_CREATION_TASK_STATUS`), account (`SELLER_STANDARDS_PROFILE_METRICS`,
`AUTHORIZATION_REVOCATION`, `FEEDBACK_STAR_RATING`, `MARKETPLACE_ACCOUNT_DELETION`,
`SELLER_CUSTOMER_SERVICE_METRIC_RATING`), and others. The page groups topics into disclosure
sections by functional area; a plain text search of the collapsed page misses topics inside an
unopened section - each group has to be expanded to see its topic list.

Access to a topic can require an approved-partner OAuth scope; `getTopics` returns the scope each
topic needs.
https://developer.ebay.com/develop/api/buy/notification_events ·
https://developer.ebay.com/api-docs/commerce/notification/resources/topic/methods/getTopics

### RFC 9421 digital signatures

Mandatory for EU/UK sellers on: all Finances API methods, `Fulfillment.issueRefund`,
`Trading.GetAccount`, and specific Post-Order methods - `processReturnRequest`,
`issueReturnRefund`, `approveCancellation`, `createCancellationRequest`, `issueInquiryRefund` (all
until 2027-06-30). The list also covers GraphQL `approveContractCancellation`,
`createOrderCancellation`, `processOrderInquiryRefund`, `processReturnRefund` and
`proposeKeepItemWithPartialRefund`. Four headers per call with a body (`Content-Digest` is not needed on
a GET), keypairs via the Key Management API.
https://developer.ebay.com/develop/guides/sell/digital-signatures-for-apis

### Account, Finances and Taxonomy APIs

- Account: policy CRUD, opt-in, privileges, KYC, payments-program status, and a `sales_tax`
  resource (`getSalesTax`/`getSalesTaxes`/`createOrReplaceSalesTax`) - https://developer.ebay.com/api-docs/sell/account/overview.html
- Finances: earnings, payouts, funds, transactions, billing, transfers - https://developer.ebay.com/api-docs/sell/finances/overview.html
- Taxonomy: category tree, item aspects, category suggestions - https://developer.ebay.com/api-docs/commerce/taxonomy/resources/category_tree/methods/getCategoryTree

The Account API's `sales_tax` resource is explicitly scoped away from GB/DE/FR/PL: *"Sales-tax
tables are only available for the US (EBAY_US) and Canada (EBAY_CA) marketplaces."* It's also
largely inactive even for the US, per the same page: *"eBay now calculates, collects, and remits
sales tax to the proper taxing authorities in all 50 states... Sellers can no longer specify
sales-tax rates for these jurisdictions using a tax table."* The only tax mechanism relevant to the
four target markets is the offer-level `vatPercentage` field covered above.
https://developer.ebay.com/api-docs/sell/account/resources/sales_tax/methods/getSalesTax

### Logistics API

Limited Release: *"available only to select developers approved by business units."* It
*"only supports USPS shipping rates and labels"*, so it is of no use for GB, DE, FR or PL.
https://developer.ebay.com/api-docs/sell/logistics/overview.html

### Catalog API

`GET /commerce/catalog/v1_beta/product_summary/search` needs an authorization-code-grant token with at
least one of `sell.inventory` or `commerce.catalog.readonly`. Supported marketplaces are AU, CA (en),
DE, ES, FR, GB, IT and US; Poland is not one of them. The sandbox answered 403 in SPIKE-2880, cause
unknown.
https://developer.ebay.com/api-docs/commerce/catalog/overview.html ·
https://developer.ebay.com/api-docs/commerce/catalog/resources/product_summary/methods/search

### Stores API

Manages the seller's own store-navigation categories (like a shop's internal category tree) - not
the listing Taxonomy tree, not GTIN/Catalog matching. Needs an active eBay Store subscription.
https://developer.ebay.com/api-docs/sell/stores/overview.html · https://developer.ebay.com/develop/api/sell/stores_api

### `inventory_item` as a product record

`createOrReplaceInventoryItem`'s own reference page describes the fields it sets: *"Product
details, including any product identifier(s), such as a UPC, ISBN, EAN, or Brand/Manufacturer Part
Number pair, a product description, a product title, product/item aspects, and links to images."*
That record is readable back in full (`getInventoryItem`, `bulkGetInventoryItem`) and enumerable
(`getInventoryItems`, paged), but only for items created through the Inventory API: existing listings
need `bulkMigrateListing` first. It belongs to the seller's own account -
matching it to an eBay Catalog product by GTIN/ePID only pre-fills fields on the seller's own
record; it does not merge the record into anything shared with other sellers.

What is not seller-defined is the *structure* the record is organized into: which `aspects` a
category accepts and requires is eBay's own per-category taxonomy
(`get_item_aspects_for_category`), not a schema the seller controls.

A related, separate feature: the "Multi-warehouse program" (`createInventoryLocation`,
`createOrReplaceSkuLocationMapping`) lets a seller map one SKU to multiple of their own physical
warehouse/fulfillment-center locations, for improved delivery-date estimates. This is still
seller-supplied location data, and no eBay Sell API executes fulfilment (Orange Connex, eBay's
fulfilment partner for UK and German sellers, has its own API, not assessed here), so it doesn't
change the `FulfillmentExecutor` or `InventoryMaster` conclusions, but it's a genuine
multi-location inventory concept beyond a flat per-SKU quantity.
https://developer.ebay.com/api-docs/sell/inventory/resources/inventory_item/methods/createOrReplaceInventoryItem

---

## Amazon

| Capability | Status | Note |
|---|---|---|
| Refund / return-write | ⚠️ | Via a Feeds API flat-file feed with per-item amounts - see below |
| Order push notification | ⚠️ | No HTTP webhook - SQS/EventBridge only |
| Offer deactivation | ⚠️ | No deactivate verb; quantity 0 or a past `purchasable_offer.end_at` stops the sale - see below |
| Browsable category tree | ⚠️ | Whole tree retrievable, but only as an async Reports API report |
| Offer on an existing ASIN | ✅ | Plain `putListingsItem`, no exemption needed |
| New ASIN, product has no GTIN | ❌ | Manual, out-of-band Seller Central exemption request - no API for this step |
| Merchant Fulfillment (own labels) | ⚠️ | Poland is not in the FBM Ship+ program table; API support for Poland is unverified |
| Amazon Shipping v2 (labels) | ⚠️ | The API model lists no German or Polish business; labels for Amazon orders from Poland are unverified |
| Multi-Channel Fulfillment (order → FBA execution) | ⚠️ 🔒 | See below |
| Rate-limit observability | ❌ | No query endpoint at all |
| Invoicing | ⚠️ | For Poland/EU: `UPLOAD_VAT_INVOICE` (Feeds API); the Invoices API's `createGovernmentInvoice` is Brazil-only and creates an invoice rather than accepting one |
| Tax rate at publish | ✅ | `product_tax_code` - a category code, not a percentage |
| PII deletion window | ⚠️ | 30 days after delivery, not after ingestion |

### Creating an offer

| Scenario | Needs a GTIN exemption? | Automatable via API? |
|---|---|---|
| Attach an offer to an ASIN that already exists | No - just eligibility checks | ✅ plain `putListingsItem` |
| Create a brand-new ASIN, product has a GTIN/UPC/EAN | No | ✅ |
| Create a brand-new ASIN, product has no GTIN | Yes | ❌ manual Seller Central request, brand-specific, no API endpoint |

https://developer-docs.amazon/sp-api/docs/listings-apis-faq

### The ASIN is one record shared across every seller of that item

The Listings APIs FAQ states directly: *"An ASIN represents the same physical item in every Amazon
store, with few exceptions"*, and the Catalog Items API "provides information at the ASIN level, which
is reconciled from various listings against that item" - i.e. data submitted by different sellers offering the
same product is reconciled onto one shared record, not kept as separate seller-owned copies.
Precedence over that shared record's content is explicit: *"Brand owners have the highest
precedence to update data on the product details page on Amazon."*

This is the specific difference from eBay's `inventory_item`, where content is scoped to and
retained by the individual seller's own account. On Amazon, a seller attaching an offer to an
existing ASIN is contributing to (and can have its submission superseded within) one shared
catalog entity, rather than owning an independent product record.
https://developer-docs.amazon/sp-api/docs/listings-apis-faq

### Refunds and returns

A refund is possible, through the Feeds API's **Flat File Order Adjustments Feed**
(`POST_FLAT_FILE_PAYMENT_ADJUSTMENT_DATA`), used *"to issue full refunds or make miscellaneous
adjustments for multiple orders simultaneously"*. Each row names one order item, a reason and signed
amounts per price component (principal, shipping, tax), and no adjustment can exceed the authorized
amount. The feed is a flat file (a downloaded Excel template, saved as `.txt` and uploaded), not a
single JSON REST call.

OpenLinker already refunds through this feed when the operator turns refunds on for the connection,
for seller-fulfilled orders only. It sends partial amounts per order item: the refund is split over
the returned items (over all items when the return is not known), each item takes at most what the
buyer paid for it, and an amount larger than that is refused rather than moved onto shipping. Still
open: nobody has confirmed on a live account that Amazon accepts these partial rows.
https://developer-docs.amazon/sp-api/docs/submit-a-feed

Returns are readable through two separate mechanisms: the Reports API's general MFN returns
reports (`GET_XML_RETURNS_DATA_BY_RETURN_DATE`/`GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` and
Prime-specific variants) - RMA ID, ASIN, return reason code, label details, up to 60 days per
request - and the External Fulfillment API, scoped to that program only.
https://developer-docs.amazon/sp-api/docs/report-type-values-returns ·
https://developer-docs.amazon/sp-api/reference/external-fulfillment-returns-v2024-09-11

Finances API (payouts, seller funds, transactions, `initiatePayout` - pays the seller, not a
buyer) and Orders API remain read-only for money movement; the feed above is the only write path.
https://developer-docs.amazon/sp-api/reference/finances-v0

### Orders API

- `GET /orders/v0/orders` - 0.0167 req/s, burst 20; removed on **2027-03-27** - https://developer-docs.amazon/sp-api/docs/orders-api-v0-reference
- `POST /orders/v0/orders/{orderId}/shipmentConfirmation` (`confirmShipment`) is the one v0 operation OpenLinker
  still calls, to send tracking. The 2027-03-27 removal does not list it: Amazon's deprecation table names
  only `getOrders`, `getOrder`, `getOrderBuyerInfo`, `getOrderAddress`, `getOrderItems` and
  `getOrderItemsBuyerInfo`, and the `confirmShipment` page carries no deprecation notice. Amazon does not
  say in words that it stays, and neither that page nor the migration guide names a replacement, so its
  long-term future is unconfirmed (checked 2026-12-29). Check the table again before the deadline -
  https://developer-docs.amazon/sp-api/docs/sp-api-deprecations ·
  https://developer-docs.amazon/sp-api/docs/orders-api-migration-guide ·
  https://developer-docs.amazon/sp-api/reference/confirmshipment
- `GET /orders/2026-01-01/orders` (`searchOrders`) - 0.0056 req/s, burst 20; `getOrder` - 0.5 req/s, burst 30 - https://developer-docs.amazon/sp-api/reference/searchorders · https://developer-docs.amazon/sp-api/docs/orders-api-rate-limits
- No HTTP webhook exists in SP-API. Push is SQS/EventBridge only, via `ORDER_CHANGE` - https://developer-docs.amazon/sp-api/docs/tutorial-subscribe-to-order-change-notification
- No rate-limit-query endpoint exists - read per-operation from the docs or the `x-amzn-RateLimit-Limit` response header.

### Listings pause/deactivate

`putListingsItem` (full replace) and `patchListingsItem` (merge-patch) both exist; `deleteListingsItem`
is a hard delete with no deactivate/withdraw verb or status enum. Two ways stop the sale and keep the
listing: quantity 0, which is what OpenLinker uses, or a past `end_at` on `purchasable_offer`
(*"Set to a past date to soft-close the offer"*).
https://developer-docs.amazon/sp-api/docs/manage-purchasable-offer ·
https://developer-docs.amazon/sp-api/docs/listings-items-api-v2021-08-01-reference

### Category browsing

Two live-call APIs don't provide a root-down browse: Catalog Items API returns a parent chain on
an item you already have, and Product Type Definitions returns a flat list of product types (keywords
are optional). OpenLinker's shipped `CategoryBrowser` uses the second one.
https://developer-docs.amazon/sp-api/reference/catalog-items-v2022-04-01

A third mechanism does provide one: the Reports API's **Browse Tree Report**
(`GET_XML_BROWSE_TREE_DATA`) - *"Contains browse tree hierarchy information and node refinement
information for the Amazon retail website in any Amazon store."* Requesting it with no
`BrowseNodeId` and `RootNodesOnly` unset returns *"the entire browse node hierarchy"* for a
marketplace; passing a `BrowseNodeId` scopes it to that node's subtree, and `RootNodesOnly: true`
returns just the top level. This is genuinely a full category tree, but it arrives as an
asynchronously-generated XML report (request → poll → download), not a live paginated REST
browse call the way eBay's or Shopify's category endpoints work.
https://developer-docs.amazon/sp-api/docs/report-type-values-browse-tree

### Buying a shipping label directly through the API - unverified for Poland

Both APIs here do the same narrow thing: let a seller who ships an order themselves (MFN,
merchant-fulfilled - as opposed to FBA, where Amazon ships it) buy a carrier label through
Amazon's own API rather than generating one manually or through a separate carrier integration.
Selling on Amazon.pl, FBA, and every other capability in this document are unaffected either way -
this is specifically about that one label-purchase step.

| API | Coverage |
|---|---|
| Merchant Fulfillment API | The FBM Ship+ *program* table lists US, UK, DE, ES, FR, IT, JP and AU (JP and AU for shipments from China only), not Poland. The table covers the program, not the API, so API support for Poland is unverified. Amazon recommends Shipping v2 for new integrations - https://developer-docs.amazon/sp-api/docs/merchant-fulfillment-api#fbm-ship-program-availability |
| Amazon Shipping v2 | The API model lists US, IN, UK, UAE, SA, EG, IT, ES, FR and JP, so neither Germany nor Poland. In SPIKE-2881 (#34, #36) the sandbox refused a Polish `shipFrom` for shipments outside Amazon; labels for real Amazon orders need a live account to check - https://developer-docs.shipping.amazon.com/apis/docs/shipping-api-v2-reference |

A Polish MFN seller still has FBA, manual label purchase in Seller Central, or a separate carrier
API as options - none of those routes go through either of these two APIs.

### Invoicing

| Path | What it does | Applies to Poland/EU? |
|---|---|---|
| Invoices API `createGovernmentInvoice` | Asks Amazon to create a Brazilian government invoice for an FBA inbound shipment | No - this API is scoped to the Brazil marketplace only |
| Feeds API `UPLOAD_VAT_INVOICE` | Seller uploads their own VAT invoice document (needs the restricted Tax Invoicing role) | Yes |
| External Fulfillment `generateInvoice`/`retrieveInvoice` | Scoped to the External Fulfillment program | Only if enrolled in that program |

For a Polish/EU seller, `UPLOAD_VAT_INVOICE` is the relevant path - `createGovernmentInvoice` does
not apply outside Brazil.
https://developer-docs.amazon/sp-api/docs/create-and-upload-invoices

### Multi-Channel Fulfillment

`createFulfillmentOrder` / `getFulfillmentOrder` / `cancelFulfillmentOrder` /
`updateFulfillmentOrder` let a seller submit an order that originated on any sales channel for
Amazon's FBA network to pick, pack and ship. These are the operations of v2020-07-01, which the
OpenLinker plugin uses and Amazon now lists as legacy; v2026-07-04 is current (`createOrder`,
`getOrder`, `cancelOrder`). Status is single-axis in both, in v2026-07-04 `PROCESSING, COMPLETE,
COMPLETE_PARTIAL, CANCELLED, UNFULFILLABLE, INVALID` - there is no
separate negotiation axis or server-declared action set the way Shopify's `FulfillmentOrder` has;
an order either proceeds or lands on `UNFULFILLABLE`/`INVALID`. Gated behind a distinct "Amazon
Fulfillment" SP-API role. Region coverage is NA/EU/FE; the page does not name Poland.
https://developer-docs.amazon/sp-api/docs/fulfillment-outbound-api

### Tax rate at publish

`product_tax_code` - set as a shop-wide default or overridden per-SKU, via the offer property group
in the Listings Items API attributes (also reachable through the legacy `ProductTaxCode` XML
element / `product_tax_code` flat-file column). A categorical code (`A_GEN_TAX`, `A_GEN_NOTAX`
and others listed in the category flat files), never a numeric rate - Amazon's VAT
Calculation Service derives the percentage from the code plus the buyer's jurisdiction.
https://developer-docs.amazon/sp-api/docs/vat-calculation-service-guide

### Data Protection Policy

PII deletion window is 30 days after delivery, not 30 days from ingestion. A penetration test every
365 days and vulnerability scans at least every 30 days apply to any developer/solution provider
handling PII.
https://sellercentral.amazon.com/mws/static/policy?documentType=DPP · https://developer-docs.amazon/sp-api/docs/security-compliance-overview

---

## Shopify

| Capability | Status | Note |
|---|---|---|
| `FulfillmentOrder` model | ✅ | Current, standard; Shopify relays the request and does not fulfil |
| HTTP webhooks | ✅ | New "Events" mechanism runs alongside, not instead |
| `@idempotent` directive | ⚠️ | Mandatory since API 2026-04, enforced at runtime, not shown as mandatory in the schema |
| REST Admin API | ❌ | Legacy since 2024-10; new public apps are GraphQL-only since 2025-04 |
| Returns Processing API | ✅ | `returnProcess` current; `returnRefund` deprecated |
| Buyer PII access | ⚠️ | Custom apps skip formal review; the developer requests access in the Dev Dashboard |

### `@idempotent`

> *"Even though the idempotency directive doesn't show up as mandatory at the schema level,
> calling these mutations without an idempotency directive will result in an error at runtime."*

Applies to inventory-adjustment, transfer, shipment, location-activation and refund mutations. The
changelog says mandatory since API version 2026-04, while the `inventorySetQuantities` and
`refundCreate` pages say 2026-07.
https://shopify.dev/changelog/making-idempotency-mandatory-for-inventory-adjustments-and-refund-mutations

### REST Admin API

Legacy since 2024-10-01. New public apps must use GraphQL only since 2025-04-01. Existing apps may keep
using REST, and Shopify has announced no final shutdown date.
https://shopify.dev/docs/api/admin-rest

### Other confirmed facts

- `FulfillmentOrder` (`status` × `requestStatus`, server `supportedActions`) is auto-created per
  order and cannot be created manually - https://shopify.dev/docs/api/admin-graphql/latest/objects/FulfillmentOrder
- GraphQL rate limit (points restored per second / bucket size): Standard 100/2,000 · Advanced
  200/4,000 · Plus 1,000/20,000 · Enterprise 2,000/40,000; one query may cost at most 1,000 points -
  https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits
- Orders: only the last 60 days are readable without the `read_all_orders` scope -
  https://shopify.dev/docs/api/usage/access-scopes
- Returns Processing API: `returnRequest` + `returnProcess` (current); `returnRefund` deprecated
  since 2025-07 - https://shopify.dev/docs/api/admin-graphql/latest/mutations/returnProcess
- `Product` carries variants, options, media, metafields as first-class fields -
  https://shopify.dev/docs/api/admin-graphql/latest/objects/Product
- Inventory: eight quantity names - `incoming, on_hand, available, committed, reserved, damaged,
  safety_stock, quality_control`. Writes to the last four are deprecated and still work; bins replace
  them from API 2027-01 -
  https://shopify.dev/docs/api/admin-graphql/latest/queries/inventoryProperties ·
  https://shopify.dev/docs/apps/build/inventory-management-apps/migrate-from-inventory-levels-and-states-to-bins
- `inventorySetQuantities` (stock write) is one of the mutations the `@idempotent` rule above
  governs - https://shopify.dev/docs/api/admin-graphql/latest/mutations/inventorySetQuantities
- `publishablePublish` (makes an existing product or collection visible on a sales channel, needs
  `write_publications`; the content itself is written with `productSet`) -
  https://shopify.dev/docs/api/admin-graphql/latest/mutations/publishablePublish
- `orderCreate` creates an order as a destination - main limits: one discount code per order,
  automatic discounts must be replicated by hand, no `@idempotent` support, duties cannot be set, five
  orders per minute on trial and development stores -
  https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCreate
- `shippingLabelPurchase` (API 2026-07+) buys a Shopify Shipping label for a fulfillment order. FedEx
  is not supported, and Poland is not among the countries Shopify lists -
  https://shopify.dev/docs/api/admin-graphql/latest/mutations/shippingLabelPurchase
- `TaxLine.rate` (decimal) and `ratePercentage` (Float) both exist as numeric rate fields, distinct
  from the amount fields - https://shopify.dev/docs/api/admin-graphql/latest/objects/TaxLine

### Buyer PII on a custom app

Custom apps created on or after 2026-12-10 must request access to protected customer data in the Dev
Dashboard; Shopify grants it right away, without a review. Older custom apps keep the access they have.
Apps created in a store's admin get name, address, email and phone only on stores whose plan includes
it. Shopify's handling and security requirements apply to every app type.
https://shopify.dev/changelog/new-custom-apps-must-enable-access-to-protected-customer-data ·
https://shopify.dev/docs/apps/launch/protected-customer-data

---

## TikTok Shop

| Capability | Status | Note |
|---|---|---|
| New-order push notification | ✅ | `ORDER_STATUS_CHANGE` |
| Returns API | ✅ | Named, read and write resource; sellers outside the US cannot create a return |
| Poland | ✅ | Open since 2026-06-15; no `pl-PL` row in the locale table |
| Order API without a webhook subscription | ✅ | `Get Order List` pages by create or update time |
| Test accounts | ⚠️ | Development Shops, Poland included |
| Buyer address reveal / decrypt | ❌ | No such endpoint |
| Offer deactivation | ✅ | Real `Deactivate Products`/`Activate Product` endpoints |
| Category browsing | ✅ | `Get Categories` + `Get Category Rules` + `Get Category Attributes` |
| Fulfilled by TikTok (FBT) MCF | ⚠️ 🔒 | Same shape as Amazon MCF; enrollment check documented as US-only - see below |
| Tax rate as a field at publish | ❌ | No such field in the Create Product schema or Category Rules |
| Tax rate on an order line | ⚠️ | `Get Order Price Details`; EU values need a live check |

### Regions and languages

TikTok Shop opened in Poland on 15 June 2026, and the seller sign-up page for Poland is live.
https://newsroom.tiktok.com/introducing-tiktok-shop-in-poland · https://seller-pl.tiktok.com

The "Regions and languages" page, last updated 2026-07-06, lists: Brazil, France, Germany, Indonesia,
Ireland, Italy, Japan, Malaysia, Mexico, Philippines, Singapore, Spain, Thailand, UK, US, Vietnam. It
has no `pl-PL` locale. The page covers text localization and defers to TikTok's market list for
availability, so check supported locales per endpoint.
https://partner.tiktokshop.com/docv2/page/regions-and-languages

### Test accounts

Development Shops cover product, order, fulfillment, cancellation and return testing without payment or
identity checks, and Poland is supported. Limits: 10 test accounts, expiry after 180 days (can be
reactivated), and simulated flows can differ from production.
https://partner.tiktokshop.com/docv2/page/seller-center-development-shops

### Order API

`Get Order List` (`POST /order/202309/orders/search`) returns orders created or updated in a time window
and pages with `page_token`. A webhook subscription is optional: TikTok says *"Do not rely on webhooks
as the only source of truth"*, so use the webhook as a trigger and polling as the backstop.
https://partner.tiktokshop.com/docv2/page/get-order-list-202309 ·
https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview

`Get Order Price Details` returns `tax_rate`, `tax_amount` and `net_price_amount` per line. `Get Order
Detail` also has `item_tax[].tax_rate` (US sales tax only) and `shipping_vat_rate` (EU). Whether the
per-line rate is filled for EU orders is not verified.
https://partner.tiktokshop.com/docv2/page/get-order-price-details-202407 ·
https://partner.tiktokshop.com/docv2/page/get-order-detail-202507

### Buyer address redaction

| `fulfillment_type` | shipping type | Redacted? |
|---|---|---|
| `FULFILLMENT_BY_TIKTOK` | any | Yes |
| `FULFILLMENT_BY_SELLER` | TikTok | Yes |
| `FULFILLMENT_BY_SELLER` | Seller Shipping | No |

No decrypt/reveal endpoint exists for any of these. For `ON_HOLD` orders (the 1-hour buyer remorse
window) the address is unavailable at all, redacted or not. The buyer's email is always anonymized, and
no tax ID field was found for EU buyers.
https://partner.tiktokshop.com/docv2/page/order-api-overview

### Webhooks and Returns API

- `ORDER_STATUS_CHANGE` fires on order creation among other transitions; also
  `PACKAGE_UPDATE`, `RECIPIENT_ADDRESS_UPDATE`, `CANCELLATION_STATUS_CHANGE`,
  `RETURN_STATUS_CHANGE`, `PRODUCT_AUDIT_STATUS_CHANGE`, `INVOICE_STATUS_CHANGE`, and more -
  https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview
- Returns has its own read/write resource (`Search/Create/Approve/Reject Return`). Outside the US,
  sellers cannot create a return for a buyer -
  https://partner.tiktokshop.com/docv2/page/return-refund-and-cancel-api-overview

### Offer deactivation and category browsing

`POST Deactivate Products` / `Activate Product` with `Seller_deactivated`/`Platform_deactivated`
states. The category tree comes from `Get Categories`, with `Get Category Rules` and `Get Category
Attributes` for one category. Product creation is asynchronous: `Draft → Pending → Activate|Failed`, and a failed
re-review after an edit keeps the previous live version rather than pulling the listing.
https://partner.tiktokshop.com/docv2/page/products-api-overview ·
https://partner.tiktokshop.com/docv2/page/get-categories-202309

### Fulfilled by TikTok (FBT) - a real Multi-Channel-Fulfillment equivalent

`Create FBT MCF Order`: *"For orders created on other sales channels that require fulfillment via
FBT, this API enables you to create corresponding orders (hereinafter referred to as MCF Orders).
Once MCF Orders are successfully created, they will be automatically submitted to the FBT system
for fulfillment."* `external_order_id` is the order id in the caller's OMS (up to 127 bytes). Reusing an
active id is rejected as a duplicate and *"is never an idempotent retry"*. The shape is the same as
Amazon's Multi-Channel Fulfillment. Companion operations exist for the
full lifecycle: `Get FBT MCF Order Status`, `Cancel FBT MCF Order`, `Query Goods Inventory For
MCF`, `Get FBT Merchant MCF Status` (checks whether the seller is enrolled, documented as US-only), plus a separate
inbound-shipment side (`Create or Update Inbound Plan`, `Ship Inbound Order`, `Get FBT Warehouse
List`) for stocking TikTok's warehouses in the first place. Gated behind the `seller.fbt.info`
scope and FBT enrollment. Treat it as unavailable to EU and Polish sellers.
https://partner.tiktokshop.com/docv2/page/get-fbt-merchant-mcf-status-202601 ·
https://partner.tiktokshop.com/docv2/page/create-fbt-mcf-order-202607

### Tax rate at publish

Neither `Create Product` nor `Get Category Rules` has a tax-code or tax-rate field.
https://partner.tiktokshop.com/docv2/page/create-product-202309 ·
https://partner.tiktokshop.com/docv2/page/get-category-rules-202309

### Signing

API-request HMAC-SHA256 scheme, confirmed with runnable Go/Java sample code on the page: sort
query params (excluding `sign`/`access_token`), concatenate, prepend the request path, append the
raw body for non-GET/non-multipart requests, wrap as `app_secret + <string> + app_secret`,
HMAC-SHA256 keyed with `app_secret`, hex-encoded.
https://partner.tiktokshop.com/docv2/page/sign-your-api-request

The webhook signing scheme is `HMAC_SHA256(key=app_secret, message=app_key + raw_request_body)`,
delivered in the `Authorization` header with no `Bearer` prefix.
https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview

### Not investigated in this pass

The `code: 0` in-body success-reporting behaviour and the silent product-audit-failure-on-edit
behaviour. Both come from the text of epic #2878.

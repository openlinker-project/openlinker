# OpenLinker

[![CI](https://github.com/openlinker-project/openlinker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/openlinker-project/openlinker/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/openlinker-project/openlinker?label=version)](./CHANGELOG.md)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![Status: alpha](https://img.shields.io/badge/status-alpha-orange.svg)](https://github.com/openlinker-project/openlinker/issues/670)

**[openlinker.io](https://openlinker.io)** · [Docs](https://docs.openlinker.io) · [Live demo](https://app.demo.openlinker.io) · [Architecture](https://openlinker.io/en/architecture) · [Integrations](https://openlinker.io/en/integrations) · [vs BaseLinker](https://openlinker.io/en/vs/baselinker)

**Self-hosted, open-source order orchestration for multichannel sellers: take in orders from every channel, keep stock in sync, issue documents and ship, with an optional built-in order management system (OMS).**

If you sell on your own shop *and* on marketplaces like Allegro, you've already lived the pain: orders coming in from multiple places, inventory drifting between channels, manually rewriting product descriptions for every listing, customer data scattered across systems. The usual answers are SaaS channel managers (you pay forever and your data lives on their servers) or custom scripts (fragile and yours to maintain alone). OpenLinker is the third option: a self-hosted, open-source order orchestration platform that does the same job, on your servers, with your data, with code you can read and extend.

By default OpenLinker mirrors each marketplace order into your shop and keeps the two in step. Switch on the optional OMS module and OpenLinker keeps the order itself: it decides where each order is packed, runs the packing at a pack bench, and only lowers stock in your shop. See [Order management (OMS)](#order-management-oms).

> **Status: alpha, pre-1.0.** Expect rough edges; report them.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/plans/371-dashboard-dark.png">
    <img alt="OpenLinker system health - connections, failed and queued jobs, and infrastructure checks at a glance" src="docs/plans/371-dashboard-light.png" width="900">
  </picture>
</p>

---

## What you can do today

- **Orders flow automatically.** Every Allegro order creates a PrestaShop order, with the buyer auto-provisioned as a customer. Cursor-based and resumable — nothing's lost if anything pauses.
- **Stock stays in sync, both ways.** Sell on Allegro, your shop stock drops. Restock in your shop, Allegro listings update. No per-platform spreadsheet.
- **Create listings without copy-pasting.** Pick a product, pick a category (or look it up by EAN), get an Allegro offer up with images, parameters, GPSR data, and your saved seller policies — from one wizard. AI can draft the description if you let it.
- **Handle the order after it arrives.** Put an order on hold, cancel it from OpenLinker (the channel is told where its API allows), correct the address, quantities or delivery method, or give a discount, alone or for up to 100 orders at once. Buyer checkout notes reach the packer, who confirms them per parcel.
- **Work returns in one place.** Record a return, receive the parcel, restock or scrap each line, and get a draft credit note. Refunds you made on the channel are recorded and capped at what the order was worth.
- **Pack orders in OpenLinker (optional).** Turn on the OMS module and packers work from a pack bench while a supervisor assigns parcels.
- **Run multiple stores from one dashboard.** Each connection has its own encrypted credentials and config. Two PrestaShop stores plus three Allegro accounts? One OpenLinker instance.
- **Work in English or Polish.** Pick the language from the switch at the bottom of the sidebar or in the corner of the sign-in page; a deployment sets its default with `VITE_DEFAULT_UI_LOCALE` ([details](./docs/frontend-architecture.md#internationalization-i18n)).
- **You own everything.** Self-hosted, Apache 2.0. No subscription, no per-order pricing, no vendor that can shut you off. You host it; that's the trade.

<p align="center">
  <img alt="Connections page — multi-store, multi-marketplace from one instance" src="docs/plans/371-connections-light.png" width="430">
  &nbsp;
  <img alt="Analytics - revenue, orders and order value across every connected channel" src="docs/plans/readme-analytics-light.png" width="430">
</p>

---

## Integrations

| Integration | Role | Status |
|---|---|---|
| **[PrestaShop](./libs/integrations/prestashop/)** | Shop *(source + destination)* | ✅ Live |
| **[WooCommerce](./libs/integrations/woocommerce/)** *([guide](./libs/integrations/woocommerce/docs/setup-guide.md))* | Shop *(source + destination + inventory)* | ✅ Live |
| **[Shoper](./libs/integrations/shoper/)** | Shop *(source + destination + inventory, product publish)* | ✅ Live |
| **[Shopify](./libs/integrations/shopify/)** *([guide](./libs/integrations/shopify/docs/setup-guide.md))* | Shop *(source + destination + inventory, product publish, returns)* | ✅ Live |
| **[Allegro](./libs/integrations/allegro/)** *([guide](./libs/integrations/allegro/docs/setup-guide.md))* | Marketplace *(source + offers + shipping + returns intake)* | ✅ Live |
| **[Erli](./libs/integrations/erli/)** *([guide](./libs/integrations/erli/docs/setup-guide.md))* | Marketplace *(offers + source)* | ✅ Live |
| **[Amazon](./libs/integrations/amazon/)** *([guide](./libs/integrations/amazon/docs/setup-guide.md))* | Marketplace *(source + offers + catalogue and FBA stock, returns intake, Multi-Channel Fulfillment)* | ✅ Live, early |
| **[InPost Von Halsky](./libs/integrations/inpost-vonhalsky/)** *(InPost Buy, [guide](./libs/integrations/inpost-vonhalsky/docs/setup-guide.md))* | Marketplace *(offer link, stock, price, status, orders and returns)* | 🚧 In progress |
| **[AI router](./libs/integrations/ai/)** *(Anthropic, OpenAI)* | Content suggestion | ✅ Live |
| **[InPost](./libs/integrations/inpost/)** *([guide](./libs/integrations/inpost/docs/setup-guide.md))* | Shipping *(ShipX — paczkomat + kurier, labels, webhooks)* | ✅ Live |
| **[DPD](./libs/integrations/dpd-polska/)** *([guide](./libs/integrations/dpd-polska/docs/setup-guide.md))* | Shipping *(REST labels + protocols, SOAP tracking)* | ✅ Live |
| **[Furgonetka](./libs/integrations/furgonetka/)** | Shipping broker *(labels, tracking and protocols across many carriers, carrier service chosen per routing rule, cash on delivery)* | ✅ Live |
| **[DHL Parcel Polska](./libs/integrations/dhl-parcel/)** *([guide](./libs/integrations/dhl-parcel/docs/setup-guide.md))* | Shipping *(DHL24 WebAPI v2: courier and pickup-point labels, cash on delivery, protocols, cancel, tracking)* | ✅ Live |
| **[Subiekt GT](./libs/integrations/subiekt/)** *([guide](./libs/integrations/subiekt/docs/setup-guide.md) · [tutorial](./libs/integrations/subiekt/docs/tutorial.md))* | Invoicing · Catalogue · Stock · Order ingestion · Order creation *(via the Sfera GT bridge, COM automation)* | ✅ Live |
| **[Subiekt nexo](./libs/integrations/subiekt-nexo/)** *([guide](./libs/integrations/subiekt-nexo/docs/setup-guide.md) · [tutorial](./libs/integrations/subiekt-nexo/docs/tutorial.md))* | Invoicing *(via the Sfera bridge, a separate product from Subiekt GT)* | ✅ Live |
| **[KSeF](./libs/integrations/ksef/)** *([guide](./libs/integrations/ksef/docs/setup-guide.md) · [tutorial](./libs/integrations/ksef/docs/tutorial.md))* | Invoicing *(Polish national e-invoicing)* | ✅ Live |
| **[Fakturownia](./libs/integrations/fakturownia/)** *([guide](./libs/integrations/fakturownia/docs/setup-guide.md))* | Invoicing *(invoices and corrections; Fakturownia sends them to KSeF)* | ✅ Live |
| **[Infakt](./libs/integrations/infakt/)** *([guide](./libs/integrations/infakt/docs/setup-guide.md))* | Invoicing *(accounting SaaS — issues invoices and relays them to KSeF on the seller's behalf)* | ✅ Live |
| **[eparagony.pl](./libs/integrations/eparagony/)** *([guide](./libs/integrations/eparagony/docs/setup-guide.md))* | Fiscal receipts · Invoicing *(the vendor drives the seller's fiscal printer and relays invoices to KSeF)* | ✅ Live |
| **[OpenLinker OMS](./libs/oms/)** | Order management *(routing, fulfilment work, pack bench; off until an operator enables it)* | ✅ Live, opt-in |
| BigCommerce · Magento | Shop | 📋 Planned |
| eBay · OLX · Empik · Bol | Marketplace | 📋 Planned |
| FedEx · ORLEN Paczka · GLS | Shipping *(siblings under `ShippingProviderManagerPort`)* | 📋 Planned |
| Fakturownia · iFirma · wFirma | Invoicing *(siblings under `InvoicingPort`)* | 📋 Planned |

eBay and TikTok Shop are in research ([#2878](https://github.com/openlinker-project/openlinker/issues/2878)), with no code yet.

Planned items are open for community contributions — see [Adding your own integration](#adding-your-own-integration) below.

---

## Capabilities

OpenLinker is built around a small set of capability ports. Each integration implements one or more of them — adding a new platform means adding implementations, not changing core code.

| Capability | What it does | Integrations |
|---|---|---|
| **Catalog & inventory** | Read products, variants, and stock from a master shop | PrestaShop · WooCommerce · Shoper · Shopify · Subiekt GT · Amazon *(FBA stock)* |
| **Orders** | Ingest from any source *(event journal or watermark)*; create + manage them in a destination shop | PrestaShop *(source + destination)* · WooCommerce *(source + destination)* · Shoper *(source + destination)* · Shopify *(source + destination)* · Subiekt GT *(source + destination)* · Allegro *(source)* · Erli *(source)* · Amazon *(source)* |
| **Offers / listings** | Manage marketplace offers: categories, prices, quantities, seller policies, GPSR data | Allegro · Erli · Amazon · InPost Von Halsky *(stock, price and status)* · WooCommerce and Shopify *(stock write-back only)* |
| **Returns** | Read returns and their status from the channel; decline a return on the channel | Allegro · Shopify · InPost Von Halsky · Amazon *(read only)* |
| **Fulfilment** | Take routed work, report it accepted, and record it shipped *(via `FulfillmentExecutorPort`)* | OpenLinker OMS · Amazon *(Multi-Channel Fulfillment)* |
| **Shipping** | Generate labels + handover protocols, fetch tracking *(via `ShippingProviderManagerPort`)* | Allegro · InPost · DPD · DHL Parcel · Furgonetka |
| **Invoicing** | Issue fiscal documents and, where supported, submit them to a tax authority for clearance *(via `InvoicingPort`)* | Subiekt GT · Subiekt nexo · KSeF · Infakt · Fakturownia · eparagony.pl |
| **Fiscal receipts** | Register a sale as a fiscal receipt through a provider that drives the fiscal device *(via `FiscalizationPort`)* | eparagony.pl |
| **Content suggestion** | Provider-agnostic AI completions with editable, versioned prompts | AI router *(Anthropic, OpenAI)* |
| **Auth & ops** | Per-integration connection testers, webhook provisioners, OAuth, retry classifiers, credentials/config validators | All integrations |

See [`docs/capabilities.md`](./docs/capabilities.md) for the full, code-synced vocabulary — every capability port, its base contract, and every sub-capability with its description and guard — and [`docs/architecture-overview.md`](./docs/architecture-overview.md) for the contracts plugin authors implement against.

**Host-provided, regardless of integration:** encrypted credentials store · multi-connection per platform type *(two PrestaShop stores from one instance)* · identifier mapping with a single unified seed *(`ol_product_*`, `ol_order_*`, `ol_variant_*`, …)* · customer identity resolution with optional email-fallback · PII-aware storage *(full or hash-only)* · sync-job orchestration with retry classification + outcome tracking · browser-based admin UI.

---

## Order management (OMS)

OpenLinker ships its own order management system as an optional module, [`libs/oms`](./libs/oms/). It is off on a fresh install. Nothing changes until an operator turns it on.

**Who owns the order.** With the OMS off, OpenLinker mirrors each marketplace order into your shop, and the shop is where the order lives. With the OMS on and OpenLinker doing the fulfilment, OpenLinker is the system of record for that order: it is not created in your shop or ERP, which only has its stock lowered (and given back if the order is cancelled before dispatch). Orders that come from your shop itself, orders another system ships (the marketplace, or a carrier rule that hands shipping to it), and orders already mirrored before the switch stay on the old path. The full rule is in [ADR-055](./docs/architecture/adrs/055-oms-as-credentialless-connection-plugin.md) and issue [#3483](https://github.com/openlinker-project/openlinker/issues/3483).

**How to turn it on.** Open **Connections**, pick the **OpenLinker OMS** setup card, and follow the **Pack orders in OpenLinker** wizard (`/settings/packing`). It creates the OMS connection and makes it the system that decides where orders are packed. You can see and change who decides what on **Settings > Who decides what**.

**What you get once it is on:**

| Area | What it does | Status |
|---|---|---|
| Routing | Each new order is assigned to a location and becomes packing work. An order that cannot be placed is held in OpenLinker, never sent to the shop. Held orders are retried when stock changes, every 15 minutes for the first 72 hours (then once a day), and on an operator's **Retry routing** click; a routing call that never answered is closed after a time limit. | ⚠️ Preview. Shop and ERP integrations do not report a stock location, so routing needs a manual stock location per connection (Amazon can report its FBA stock at a location you name). The sourcing-rules, locations and stock-location screens appear only when the web app is built with `VITE_OL_OMS_ROUTING_UI_ENABLED=true`; the API is always on. |
| Pack bench | `/bench`: a packer scans items and the parcel closes itself on the last verified unit. Closing a parcel records it as shipped and tells the sales channel. | ✅ |
| Assign packing work | `/fulfillment`: a supervisor puts parcels in front of named packers. Assignment is a hint by default; a supervisor can lock a parcel to its packer. | ✅ |
| Who decides what | `/settings/who-decides`: shows which system decides stock, routing, fulfilment, lifecycle and returns, with three presets, each previewed before it is applied. | ✅ |
| Stock promises | Orders record a stock hold (unless reservations are switched off). Holds lower the stock you publish only for orders OpenLinker routes or ships itself. Holds are released on cancel and on dispatch; expiry does not release them yet. | ⚠️ |
| Labels | The bench prints the parcel's label and can replace it with another size. The first label is bought from the order page or automatically; automatic labels stay opt-in per connection. | ⚠️ |

**What it is not.** It is not a warehouse management system (no bin locations or pick paths), and in practice it runs one warehouse (plus Amazon FBA stock, if you set that up): shop stock is not split per location yet. It does not move money on its own: refunds are recorded, and only Shopify, Amazon and InPost Von Halsky connections that opt in send the refund to the channel. It is not a tax engine: tax rates come from your shop.

---

## Implementations

### PrestaShop · WebService v1

**Role:** shop / destination

OpenLinker's PrestaShop integration. Implements the full shop surface: catalog and inventory reads, order ingestion via the `date_upd` watermark, order creation with auto-provisioned guest customers, status lifecycle, and cancellations. Ships the **OL Dynamic Carrier** PrestaShop module so buyer-paid shipping costs from marketplaces round-trip correctly into PrestaShop orders without breaking existing carriers. Registers connection tester, webhook provisioner, and connection-config + credentials shape validators with the host.

**~7.6k LOC source** · [`libs/integrations/prestashop/`](./libs/integrations/prestashop/) · [README](./libs/integrations/prestashop/README.md) · *also the recommended starting point when adding a new shop or marketplace plugin*

### Allegro · Public API

**Role:** marketplace / source

OpenLinker's Allegro integration. Implements every offer sub-capability the `OfferManager` port defines except `TaxonomyBorrower` (Allegro owns its taxonomy) and `DeliveryPriceListReader`, among them `OfferLister`, `OfferEventReader`, `OfferFieldUpdater`, `CategoryBrowser`, `CategoryBarcodeMatcher`, `CategoryParametersReader`, `CatalogProductReader`, `OfferCreator`, `OfferStatusReader`, `OfferReader`, `SellerPoliciesReader`, `ResponsibleProducerReader`, `SafetyAttachmentUploader`, `OfferQuantityBatchUpdater`, `ProductSetPlanner`. Order ingestion via the Allegro event journal with cursor persistence. Full OAuth flow with shared token state, refresh-on-401 retry, and a plugin-owned migration. Email normalization for Allegro's masked-buyer-email format.

**~7.5k LOC source** · [`libs/integrations/allegro/`](./libs/integrations/allegro/) · *also a useful template for any marketplace plugin that needs OAuth*

### AI · Anthropic, OpenAI

**Role:** content suggestion

OpenLinker's AI router for content generation. Wraps Anthropic and OpenAI behind a single `AiCompletionPort`, with per-provider encrypted key storage, admin-switchable active provider, and Anthropic prompt-caching wired in. Drives the offer-description suggestion flow in the create-offer wizard.

**~572 LOC source** · [`libs/integrations/ai/`](./libs/integrations/ai/) · *also a useful template for plugins that route through an external SaaS rather than per-connection*

---

## Why OpenLinker?

- **vs SaaS channel managers** *(BaseLinker, ChannelEngine, ChannelAdvisor)* — you own the data, you own the code, and your bill is your hosting bill. No per-order pricing, no vendor lock-in, no surprise terms changes.
- **vs custom scripts** — a tested foundation that doesn't break the next time Allegro changes their API. Real integration tests run against a real PrestaShop install via Testcontainers.
- **vs enterprise OMS** *(Manhattan, IBM Sterling, Fluent)* - OpenLinker's OMS module is built for one warehouse and a handful of channels, not a multi-node network. It is not a warehouse management system.
- **vs headless commerce platforms** *(Medusa, Vendure, Spree)* — OpenLinker is the **integration plumbing** for the shop you already have, not a replacement shop platform. Keep PrestaShop (or WooCommerce, BigCommerce, …) running; add OpenLinker alongside it.

---

## What we cover (and what we don't)

How OpenLinker measures against the standard set of multichannel-orchestration flows. Honest about gaps — they're either on the roadmap or intentionally out of scope.

**Legend:** ✅ supported today · ⚠️ partial · 🛣️ on the roadmap · — out of current scope

| Flow | Status | Capability / port |
|---|:---:|---|
| **Orders** | | |
| Ingest orders from any source *(marketplace or shop)* | ✅ | `OrderSourcePort` |
| Create + manage orders in destination shop | ✅ | `OrderProcessorManagerPort` |
| Hold and release an order | ✅ | Admin only; order holds API + order page |
| Cancel an order from OpenLinker | ✅ | Admin only. Allegro, PrestaShop, WooCommerce, Shoper, Shopify and Subiekt GT are told; Amazon is not; Erli gets its stock back only. The cancel reason stays in OpenLinker. |
| Edit an imported order *(address, lower quantities, delivery method, discount)* | ⚠️ | Admin only. The change lives in OpenLinker; no channel or shop is updated. |
| Bulk order actions *(cancel, tag, mark read)* | ✅ | Up to 100 orders, with a result per order |
| Buyer checkout note, confirmed at the pack bench | ✅ | Allegro, Erli, WooCommerce, PrestaShop, Shopify; text kept only with PII storage on |
| Route orders to a location *(OMS)* | ⚠️ | Opt-in OMS module; preview, see [Order management](#order-management-oms) |
| Pack bench + packing assignment *(OMS)* | ✅ | Opt-in OMS module |
| Generate invoices / fiscal documents *(+ tax-authority clearance)* | ✅ | `InvoicingPort` — Subiekt GT, Subiekt nexo, KSeF, Infakt, Fakturownia, eparagony.pl |
| Choose the sales document per channel and country | ✅ | Rules on sales channel, payment method, buyer asking for an invoice, currency and order value, per country; an order check shows which rule decided and why |
| KSeF invoice as PDF | ✅ | Drawn by OpenLinker once KSeF clears the invoice, with KOD I. No KOD II, so an offline invoice has no PDF until it clears. |
| Attach the invoice to the marketplace order | ⚠️ | Allegro only, automatic after issue, bulk-issued invoices included; only PDF files are sent. Older invoices are sent only on an admin retry; receipts are never sent. |
| Accounting export / GL / valuation | — | *Out of scope; integrate accounting separately* |
| **Inventory & catalog** | | |
| Read products, variants, attributes | ✅ | `ProductMasterPort` |
| Read inventory levels | ✅ | `InventoryMasterPort` |
| Multi-location / multi-warehouse stock | 🛣️ | Location records and a routing layer exist, but shop and ERP integrations report no stock location, so in practice one warehouse (plus Amazon FBA stock at a location you name) |
| Stock promised to orders *(reservations)* | ⚠️ | Recorded for each order while reservations are on; lowers published stock only for orders OpenLinker routes or ships itself |
| Per-variant product images | ✅ | A variant may carry its own images; otherwise the product gallery applies |
| Bulk offer creation | ✅ | Bulk offer-creation batch *(Allegro, Erli, Amazon)* + bulk shop-publish *(WooCommerce, Shoper, Shopify, PrestaShop)* |
| Bulk quantity batch-update | ✅ | `OfferQuantityBatchUpdater`: Allegro; other marketplaces write one offer at a time |
| **Marketplace listings** | | |
| Create + update offers *(categories, policies, GPSR)* | ✅ | `OfferManagerPort` + sub-capability ports |
| AI offer descriptions | ✅ | `AiCompletionPort` |
| Pricing rules *(markup or margin per connection, price-change review)* | ✅ | Per-connection pricing rule; price changes are applied by hand unless you change the sync mode |
| Dynamic repricing | 🛣️ | `PricingAuthorityPort` planned |
| **Customers** | | |
| Identity resolution across channels | ✅ | Customer-identity service + plugin-provided email normalizer |
| GDPR-friendly PII modes *(full or hash-only)* | ✅ | Host-provided storage policy |
| Customer Q&A / messaging | — | *Out of scope* |
| **Shipping & carriers** | | |
| Carrier mapping *(marketplace ↔ physical carrier)* | ✅ | Host-provided carrier-mapping service |
| Pickup-point handling *(Paczkomat, etc.)* | ✅ | Through `OrderSourcePort` order shape |
| Buyer-paid shipping cost round-trip | ✅ | `OrderProcessorManagerPort` + plugin-owned shop module |
| Generate shipping labels + handover protocols | ✅ | `ShippingProviderManagerPort` - InPost, DPD, DHL Parcel, Allegro, Furgonetka |
| Fetch tracking + push status back to the sales channel | ✅ | `ShippingProviderManagerPort` tracking + order-status writeback *(ADR-027)*. The real carrier and tracking number reach Allegro, Amazon, Shopify, Shoper, Subiekt GT and Erli (Erli only with `OL_ERLI_DISPATCH_WRITEBACK_ENABLED=true`, off by default); a Furgonetka parcel is reported under its carrier. PrestaShop shows the number under the order's carrier; WooCommerce gets it as a customer note with the carrier and tracking link. |
| **Payments** | | |
| Payment status from order data | ✅ | Part of the `IncomingOrder` shape from `OrderSourcePort` |
| Returns: record, receive, restock or scrap, draft credit note | ✅ | Returns workspace; restock goes back to your shop or ERP |
| Returns pulled in from the channel | ⚠️ | Allegro and InPost Von Halsky on by default, Amazon and Shopify off by default *(`OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED`, `OL_AMAZON_RETURNS_POLL_SCHEDULER_ENABLED`, `OL_SHOPIFY_RETURNS_POLL_SCHEDULER_ENABLED` and their `*_STATUS_SYNC_SCHEDULER_ENABLED` twins)*; the Allegro endpoint is beta |
| Refunds | ⚠️ | Recorded by default: you refund on the channel, OpenLinker records it. Shopify, Amazon and InPost Von Halsky connections can opt in to have a return refund sent to the channel. Capped at what the order was worth unless you override. |
| Payment provider integrations *(Stripe, P24, …)* | 🛣️ | `PaymentProcessorPort` planned |
| **Operations** | | |
| Multiple shops + marketplaces in one instance | ✅ | Host-provided connection model |
| Multi-user with roles | ✅ | Admin, operator, viewer and packer, enforced on every API route |
| Encrypted credentials store | ✅ | Host-provided crypto service |
| Webhooks *(HMAC + replay + dedup)* | ✅ | Host-provided webhook pipeline |
| Sync-job retry + outcome tracking | ✅ | Host-provided sync-job service + plugin-provided retry classifier |
| Workflow automation *("when X, do Y" rules)* | ⚠️ | Rule editor at `/automations`. Rules fire on order, hold, shipping, document, return and stock-shortfall events, and can relay the order status to the channel or send an email; issuing a document, buying a label and placing or releasing a hold are not available as actions yet. |
| Reporting / analytics dashboard | ✅ | Sales, channels, top products, margin and data-coverage panels on the home page |
| Cost price + margin analytics | ✅ | Margin panel on the home page, from a cost snapshot taken per order line |
| CSV export of analytics reports | ✅ | Sales, top products, margin and gift reports |

Spot a gap that's on your evaluation checklist? Open a [feature request](./.github/ISSUE_TEMPLATE/feature_request.md) — the table is a living scorecard, not a fixed roadmap.

---

## How it works

```
Marketplace (Allegro)                           Shop (PrestaShop)
   │                                                   ▲
   │ 1. order event                                    │ 4. create order,
   ▼                                                   │    update status
[OrderSourcePort]                          [OrderProcessorManagerPort]
   │                                                   ▲
   │ 2. hydrate                                        │ 3. map customer,
   │    full order                                     │    resolve products
   ▼                                                   │
              OpenLinker core ─────────────────────────┘
              (identifier mapping · retries · dedup · projections)
```

That is the default: OpenLinker mirrors the order into your shop. With the [OMS module](#order-management-oms) on, OpenLinker keeps the order instead:

```
Marketplace (Allegro)                           Shop or ERP (product master)
   │                                                   ▲
   │ 1. order event                                    │ 5. lower stock
   ▼                                                   │    (no order created)
[OrderSourcePort]                                      │
   │                                                   │
   ▼                                                   │
OpenLinker OMS ── 2. route to a location ── 3. packing work ── 4. pack bench
   │                                                               │
   └──────── order held here if it cannot be routed                │
                                                                   ▼
                                         6. parcel shipped, channel told
```

Every platform (shop or marketplace) implements the same set of typed capability ports (`OrderSourcePort`, `OrderProcessorManagerPort`, `ProductMasterPort`, `InventoryMasterPort`, `OfferManagerPort`, plus shipping, invoicing, fiscalization and fulfilment ports). Core orchestration is platform-agnostic; per-platform behaviour lives in self-registering plugin packages. Full picture in [Architecture Overview](./docs/architecture-overview.md).

---

## For developers

OpenLinker is built so that adding a platform is a plugin, not a fork.

### Adding your own integration

A new integration is a workspace package under `libs/integrations/<name>/`. The path from idea to merged PR:

1. **Scaffold.** `pnpm create-adapter <your-platform>` generates the package skeleton — `package.json`, `tsconfig`, a stub plugin descriptor, and the canonical hexagonal layout.
2. **Pick your roles.** Shop, marketplace, content suggestion, or something new entirely? That decides which capability ports you'll implement. Implement only the ports your platform supports; capability guards handle the rest at runtime.
3. **Implement.** Each port has 1 to 12 methods. PrestaShop is the multi-port reference (~7.6k LOC across catalog, inventory, orders). Allegro is the OAuth + marketplace reference (~7.5k LOC, nearly every offer sub-capability). The AI router is the thin single-port example (572 LOC). Effort scales with how much of a platform you cover.
4. **Register.** Add your plugin to `apps/api/src/plugins.ts` (and `apps/web/src/plugins/index.ts` for any FE contributions — routes, nav, wizards, error renderers).
5. **Test.** Use [`@openlinker/test-kit`](./libs/test-kit/) for integration tests against real Postgres + Redis + a real shop install via Testcontainers. Use the in-memory fakes from each context's `/testing` subpath for unit tests.

Full walkthrough in the [Plugin Author Guide](./docs/plugin-author-guide.md). The [PrestaShop reference adapter README](./libs/integrations/prestashop/README.md) is the closest thing to a worked example.

### Why it's pleasant to extend

- **Capabilities are open-world.** `Capability`, `EntityType`, and `PlatformType` are open strings at the registry boundary. Add `ShippingProvider`, `PricingAuthority`, or anything else without a core PR — the well-known set is a hint, not a gate.

- **Framework-free domain.** `libs/core/src/**/domain/` has zero NestJS / TypeORM imports. Runtime-enforced: `@openlinker/core` exposes only explicit subpaths via `package.json#exports`, ESLint blocks deep imports in plugin packages, and `package exports` block the runtime path entirely.

- **Framework-neutral plugin SDK.** [`@openlinker/plugin-sdk`](./libs/plugin-sdk/) ships the `AdapterPlugin` contract, the `HostServices` bag, and the typed `dispatchCapability<T>` helper. Plugins compile against the SDK, not against the host's NestJS / TypeORM.

- **Frontend is pluggable too.** Routes, nav items, the typed `ApiClient`, offer-creation wizards, structured error renderers — all extension points populated from a per-platform plugin folder under `apps/web/src/plugins/`. Allegro and PrestaShop are the in-tree examples.

- **Real tests, exported.** Integration tests run against real Postgres + Redis + a real PrestaShop install via Testcontainers. The harness ships as [`@openlinker/test-kit`](./libs/test-kit/). Each context exports in-memory fakes from a `/testing` sub-barrel for plugin unit tests.

### Wanted

Any **📋 Planned** row in the [Integrations table](#integrations) is open for community contribution — or propose something not listed via the [`new_integration` issue template](./.github/ISSUE_TEMPLATE/new_integration.md). The [Plugin Author Guide](./docs/plugin-author-guide.md) walks through port selection, package layout, registry wiring, OAuth, and tests.

### Where we're at

OpenLinker is moving fast and publicly. See [recent activity](https://github.com/openlinker-project/openlinker/pulse) for what's landed lately, the [modularity audit (#546)](https://github.com/openlinker-project/openlinker/issues/546) for the architectural thread making the codebase plugin-ready, and the [OSS launch epic (#670)](https://github.com/openlinker-project/openlinker/issues/670) for what's blocking the first public release.

---

## One-command demo

Want to click through OpenLinker without setting up a dev environment? The demo overlay boots the **entire stack in Docker** — PostgreSQL, Redis, MySQL, a seeded PrestaShop, and the full OpenLinker app tier (API + Worker + admin UI) — from a clean checkout:

> For a full step-by-step walkthrough (example `.env`, PrestaShop + Allegro connection wiring, end-to-end verification, and troubleshooting) see the [One-Command Demo Setup Guide](./docs/one-command-demo-setup-guide.md).

```bash
git clone https://github.com/openlinker-project/openlinker.git
cd openlinker

# Required pre-step: provide the credentials encryption key (not committable).
# .env.example already ships an empty OPENLINKER_CREDENTIALS_ENCRYPTION_KEY=
# line, so drop it and append the generated one instead of `>> .env`, which
# would leave two lines with the same key (harmless — env-file parsing is
# last-wins — but confusing to anyone editing .env by hand).
grep -v '^OPENLINKER_CREDENTIALS_ENCRYPTION_KEY=' .env.example > .env
echo "OPENLINKER_CREDENTIALS_ENCRYPTION_KEY=$(openssl rand -base64 32)" >> .env

pnpm demo:up        # builds the images and starts everything (first run takes a while)
pnpm demo:logs      # follow the logs
pnpm demo:down      # stop the stack (add -v to also wipe the data volumes)
```

> **Required:** `OPENLINKER_CREDENTIALS_ENCRYPTION_KEY` must be set (via the root `.env`) before `pnpm demo:up`. The credentials-encryption migration fails closed without it and aborts the boot. Generate one with `openssl rand -base64 32`. See [`.env.example`](./.env.example).

Database migrations run automatically (one-shot `migrate` container) before the API and Worker start — no manual `migration:run` needed.

| Service | URL | Credentials |
|---|---|---|
| OpenLinker admin UI | http://localhost:8090 | `admin` / `admin` |
| OpenLinker API | http://localhost:3000 | — |
| PrestaShop storefront | http://localhost:8080 | — |
| PrestaShop admin | http://localhost:8080/admin-dev | `demo@prestashop.com` / `prestashop_demo` |

phpMyAdmin (PrestaShop MySQL browser, http://localhost:8081, `root` / `root`) is a devtools-only auxiliary service — it's gated behind a Compose `devtools` profile rather than always-on. Opt in with `pnpm dev:stack:devtools:up` (plain dev stack) or `pnpm demo:devtools:up` (demo overlay).

PrestaShop auto-installs with a seeded catalog and the OpenLinker module pre-mounted. The PrestaShop ↔ OpenLinker **connection itself is configured manually** in the admin UI (`Connections → New`) — see the [Operator Guide](./docs/user-guide/README.md).

**Configuring the PrestaShop connection (container networking):** the API and Worker containers reach PrestaShop over the Compose network by its **service name**, not `localhost`. When creating the connection, set both the **Shop URL** and the **Storefront URL** to `http://prestashop` (not `http://localhost:8080`) — `localhost` from inside a container resolves to the container itself. The demo pre-configures PrestaShop for this (a `prestashop`-domain shop URL plus disabled canonical redirect) via a post-install step, so webservice calls and server-side product-image downloads (OpenLinker fetches image bytes itself, then re-uploads them to the marketplace CDN) resolve correctly.

> **Known limitation (follow-up):** with the Storefront URL set to `http://prestashop`, product-image *download* works from the app tier, but the operator's **browser** can't resolve `prestashop`, so product thumbnails in the OpenLinker UI won't render. Decoupling the server-side download base from the browser display base is a tracked follow-up — for the demo, prefer a working image sync over rendered thumbnails.

Notes:

- ⚠️ **Shared volumes:** the demo shares the same Compose project (`openlinker`) and data volumes as `pnpm dev:stack:up`. On a machine with an existing local dev stack, running the demo **reuses and can clobber that data** — the two flows are *not* isolated. Stop and, if needed, wipe one before running the other (`pnpm dev:stack:down` / `pnpm demo:down -v`). Requires Docker Compose ≥ 2.24.
- `VITE_API_BASE_URL` is baked into the UI bundle at image build time (default `http://localhost:3000`); rebuild the `web` image to change it.
- Demo credentials are intentionally not production-safe - this stack is for local evaluation only. To install OpenLinker for real use, follow the [production deployment guide](./docs/production-deployment-guide.md), or [Install on Windows](./docs/windows-installation-guide.md).

---

## Quickstart

```bash
git clone https://github.com/openlinker-project/openlinker.git
cd openlinker
pnpm install
cp apps/api/.env.example apps/api/.env.local
cp apps/worker/.env.example apps/worker/.env.local
# apps/web/.env.example ships safe defaults; copy only if you need to override VITE_API_BASE_URL

pnpm dev:stack:up                                    # PostgreSQL · Redis · MySQL · PrestaShop in Docker
pnpm build                                           # Build the workspace packages
pnpm --filter @openlinker/api migration:run          # Create database tables
```

The next three commands run until you stop them. Start each one in its own terminal:

```bash
pnpm start:dev:api                                   # NestJS API on :3000
pnpm start:dev:worker                                # Background job worker
pnpm start:dev:web                                   # React admin UI on :4173
```

`pnpm dev:stack:up` also starts the demo PrestaShop shop. To start only the infrastructure (PostgreSQL and Redis), for example for a marketplace-only setup, use this command:

```bash
docker compose up -d postgres redis
```

WooCommerce has its own command: `pnpm dev:stack:wc:up`.

Then follow [`docs/getting-started.md`](./docs/getting-started.md) — a walkthrough from a clean machine to a working PrestaShop + Allegro setup with categories mapped.

### Prerequisites

- Node.js 22+ (LTS), pnpm 10+
- Docker + Docker Compose (dev stack + integration tests)
- An [Allegro sandbox account](https://apps.developer.allegro.pl.allegrosandbox.pl/) if you want to exercise the marketplace path

### Runtime requirements

The exact versions the Docker images and Compose files are built/tested against:

| Component | Version |
|---|---|
| Node.js | 22 (pinned `node:22.24.0-alpine3.24` in `Dockerfile` / `apps/web/Dockerfile`) |
| pnpm | 10 (pinned `pnpm@10.33.4`, matching `package.json`'s `packageManager` field) |
| Docker Compose | ≥ 2.24 (required by the demo overlay's `!reset`/`!override` merge keys) |
| PostgreSQL | 17 (`postgres:17-alpine`) |
| Redis | 8.4 (`redis:8.4-alpine`) |
| MySQL | 8.4.7 (`mysql:8.4.7-oraclelinux9`) |

The dev stack starts PostgreSQL, Redis, MySQL, and PrestaShop in containers. `pnpm dev:stack:wc:up` adds WooCommerce. You do not need any of those installed locally.

> ⚠️ **Upgrading an existing checkout (one-time, #1411).**
>
> Two changes combine into a **one-time data reset** of your local dev/demo stack:
>
> 1. **Every named volume was renamed** `_data` → `-data` (e.g. `postgres_data` → `postgres-data`). Docker qualifies volumes as `<project>_<name>`, so your existing `openlinker_postgres_data` is *orphaned* and Compose creates an empty `openlinker_postgres-data`.
> 2. **PostgreSQL moved 16 → 17.** PG17 refuses to start against a PG16 data directory (`database files are incompatible with server`), so preserving the old volume by hand would not work either.
>
> The next `pnpm dev:stack:up` / `pnpm demo:up` therefore starts with an **empty database, silently** — your configured connections, encrypted credentials, seeded PrestaShop catalog, and WooCommerce setup are still on disk in the orphaned volumes, just invisible. Re-seed from scratch and reclaim the disk:
>
> ```bash
> docker compose down
> docker volume rm \
>   openlinker_postgres_data openlinker_redis_data openlinker_mysql_data \
>   openlinker_prestashop_data openlinker_woocommerce_mysql_data \
>   openlinker_woocommerce_data openlinker_caddy_data openlinker_caddy_config
> pnpm dev:stack:up   # re-seeds from scratch
> ```
>
> Adjust the `openlinker_` prefix if you set `COMPOSE_PROJECT_NAME`. This affects local dev/demo data only — there is no production deployment to migrate.

**WooCommerce** is available at **http://localhost:8082** (PrestaShop uses 8080). Run `pnpm dev:stack:wc-credentials` after startup to retrieve the auto-generated consumer key and secret. See the [WooCommerce Setup Guide](./libs/integrations/woocommerce/docs/setup-guide.md) for full configuration steps.

---

## Development

```bash
pnpm lint              # ESLint
pnpm type-check        # TypeScript strict mode, all workspaces
pnpm test              # Unit tests (no Docker needed)
pnpm test:integration  # Integration tests via Testcontainers (needs Docker)
pnpm format            # Prettier
pnpm build             # All workspaces
```

**Quality gate before every commit:** `pnpm lint && pnpm type-check && pnpm test`.

For schema changes, also run `pnpm --filter @openlinker/api migration:show` to confirm there are no missing migrations. See [`docs/migrations.md`](./docs/migrations.md).

---

## Architecture & docs

- [Operator Guide](./docs/user-guide/README.md) — UI walkthrough for self-hosters (setup + day-to-day usage)
- [Architecture Overview](./docs/architecture-overview.md) — bounded contexts, capability ports, data flow
- [Engineering Standards](./docs/engineering-standards.md) — naming, file layout, repository-port pattern
- [Frontend Architecture](./docs/frontend-architecture.md) — admin UI conventions, state rules
- [Testing Guide](./docs/testing-guide.md) — Testcontainers + harness usage
- [Plugin Author Guide](./docs/plugin-author-guide.md) — adding a new integration
- [Connections & Adapter Resolution](./docs/connections-and-adapter-resolution.md) — per-connection runtime model
- [Public API Contract](./PUBLIC_API.md) — what's stable for plugin authors and downstream consumers; versioning policy.


---

## Contributing

Pull requests welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the workflow, branch naming, and the `Closes #N` PR convention.

If you're adding a new platform, jump to [Adding your own integration](#adding-your-own-integration) above for the five-step path.

---

## Community

- [Code of Conduct](./CODE_OF_CONDUCT.md) — the standards we hold ourselves and contributors to
- [Support](./SUPPORT.md) — where to ask questions vs. file bugs vs. propose features
- [Security](./SECURITY.md) — responsible-disclosure process (do **not** open public issues for vulnerabilities)

---

## License

Apache License 2.0. See [LICENSE](./LICENSE).

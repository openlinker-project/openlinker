# OpenLinker — Operator Guide

OpenLinker is a self-hosted orchestration platform that keeps your shop and the marketplaces you sell on in sync — orders, inventory, listings, and content — from a single admin UI. This guide is for operators and self-hosters who have OpenLinker running and want a tour of that UI: what each screen does, how to connect a platform, and what to look at when something stalls.

If you haven't set up the platform yet, start with **[Getting Started](../getting-started.md)** — it walks you from a clean machine to a working PrestaShop + Allegro install. Come back here once the stack is running and you've logged in for the first time.

The guide is organized around the left-navigation groups in the admin UI:

---

## Sections

1. **[Overview & First Login](./01-overview.md)**
   Shell layout, nav groups, Analytics and Insights orientation, and first-login flow.

2. **[Connecting a Platform](./02-connecting-a-platform.md)**
   Full walkthrough: pick a platform, run the setup wizard, test the connection, read connection health. Uses PrestaShop as the worked example.

   - **[Connecting Amazon](./02a-amazon.md)**
     Connect an Amazon seller account, choose which orders to import, and configure tax codes, stock locations, notifications, mappings and pricing.
   - **[Connecting Shopify](./02b-shopify.md)**
     Connect a Shopify store (app credentials, access token or OAuth), choose its roles, and set the stock location, webhooks and refunds.
   - **[Connecting Shoper](./02c-shoper.md)**
     Connect a Shoper shop with its API token, choose its roles, and set the order defaults and webhooks.

3. **[Catalog & Inventory](./03-catalog-and-inventory.md)**
   Products list and detail, inventory per-variant stock, sync state chips, and how to tell when a sync has stalled.

   - **[Bundles](./03a-bundles.md)**
     Sell several products as one: set a bundle's composition, let OpenLinker compute its stock and lower the components when it sells.

4. **[Invoices](./04-invoices.md)**
   Issuing invoices per order, the Invoices list and detail pages, regulatory (KSeF) clearance status, and fiscal-safety retry rules.

   - **[Fiscal receipts](./04a-fiscal-receipts.md)**
     Registering a Polish fiscal e-receipt for an order through eparagony.pl.
   - **[Sales documents (routing)](./04b-sales-documents.md)**
     Configuring per-market rules, country defaults, and the ★ Rest of world fallback that decide which document (invoice or receipt) an order gets and through which connection — plus reading the per-order Sales document panel.

5. **[Listings & Offers](./05-listings.md)**
   Listings list, offer status chips, and the offer-creation wizard end-to-end: category, parameters, GPSR, seller policies, AI description, submit.

6. **[Orders](./06-orders.md)**
   Orders list, order detail, status timeline, line items, and the shipment panel.

   - **[Buyer emails](./06a-buyer-emails.md)**
     Opt-in emails to the buyer (order confirmed, shipped, document issued, return received), set per connection.

7. **[Analytics](./07-analytics.md)**
   The revenue dashboard: date range, display currency, Net/Gross basis, KPI definitions, channel and product tables, Needs Attention, and the Data Coverage panel's five remediation flows.

8. **[Diagnostics](./08-diagnostics.md)**
   Jobs & Logs, Webhooks, and Cursors — how to inspect and unblock a stalled sync.

9. **[Settings & Admin](./09-settings-and-admin.md)**
   General settings, AI provider configuration, prompt templates, and the Adapters registry.

   - **[Login page](./09a-login-page.md)**
     Your own headline, form text and sign-in help (with a link) on the login page, per language, and letting people request an account.

10. **[Pack bench](./10-pack-bench.md)**
    Packing parcels at the bench: the queue, scanning, labels and documents, what to do when something goes wrong, plus the Fulfilment board and Packing rules for supervisors.

---

## Prerequisites

- OpenLinker is installed and the API + web app are running (see [Getting Started](../getting-started.md)).
- You have admin credentials — on first boot the API prints them to the log once; use the **Forgot password?** flow on the login screen if you've lost them.
- At least one connection configured (PrestaShop or WooCommerce as the master shop, Allegro as the marketplace) is assumed for most screenshots. The [Connecting a Platform](./02-connecting-a-platform.md) section covers adding connections from scratch.

---

## Screenshot notes

All screenshots in this guide were captured at **1440×900, dark theme**. The UI also ships a light theme (toggle in the top bar). If your app looks different, you may be on a different version — the recapture comments above each image note what should be visible.

**Invoices** is a fully functional nav item covered in section 4 above. The **Automations** nav item is still a planned future feature — it's visible in the sidebar in a muted style but is not yet functional and is not covered by this guide.

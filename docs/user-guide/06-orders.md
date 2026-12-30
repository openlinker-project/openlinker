# Orders

OpenLinker ingests orders from every connected marketplace and shop automatically. Each incoming order is mapped to an internal representation, the buyer is provisioned as a customer in the destination shop (PrestaShop / WooCommerce), and the order is created in that shop. If you pack in OpenLinker, this works differently: see [Orders packed in OpenLinker](#orders-packed-in-openlinker). This section covers the Orders list and detail pages.

---

## How orders arrive

Orders are ingested in two ways:

- **Webhooks (primary path)** — when a buyer places an order on Allegro, Allegro sends a webhook to OpenLinker in near-real-time. OpenLinker validates the signature, deduplicates the event, and enqueues a `marketplace.order.sync` job.
- **Polling (reconciliation fallback)** — every 10 minutes OpenLinker polls each connected source for orders changed since the last run (using a cursor — see [Diagnostics](./08-diagnostics.md)). This heals any orders that were dropped or missed by the webhook path.

Both paths converge on the same idempotent ingestion logic — an order arriving twice is processed once.

---

## Where order sync starts

When you connect a shop or marketplace, you choose which orders OpenLinker brings in. Every order it imports is copied to your other connected shops and systems, so start where you do not re-handle old sales.

- **New orders only** (the default). Orders placed from the moment of the first check on. Older orders stay where they are.
- **Orders since a date.** Orders placed on or after the day you pick, and every new order after that. Allegro and Erli do not offer this option.
- **Every order the shop has.** Every order, however old. Old orders are handled like new ones, so use this only on purpose.

You can change this later on the connection's **Orders** tab (**Order import** panel):

- **Check for new orders** runs a check right now.
- **Get a chosen period** opens the order sync form (**Actions** tab, **Run a sync**) with the period option chosen. It reads the orders placed between two days, once. New orders keep syncing as before, and orders OpenLinker already has are updated, never created twice. Only shops that can read a period offer it.
- **Change the import start** (next to "Import start") is a setting: it changes where OpenLinker starts reading orders from now on. Orders already imported stay. If a check is running at that moment, wait a moment and try again.

What each platform offers:

| Platform | New orders only | Orders since a date | Get a chosen period |
|---|---|---|---|
| PrestaShop | yes | yes (not on a shop that cannot filter by date; you will be told) | yes |
| WooCommerce | yes | yes (the day is read in UTC) | no |
| Shopify | yes | yes (the day is read in the shop's own time zone) | yes |
| Shoper | yes | yes (the day is read in the shop's time) | yes |
| Subiekt GT | yes | yes (by the date the order was issued) | no |
| Allegro | yes | no | yes |
| Erli | yes | no | no |

Good to know:

- **Shopify** only shows orders from the last 60 days unless the app has the `read_all_orders` permission. Without it, "Orders since a date" or "Every order the shop has" cannot reach further back.
- **Subiekt GT** needs an up-to-date bridge. An older one still works but must read through the whole order list first, and refuses on a very large list with a message asking you to update the bridge.
- An empty shop has no "newest order" yet, so "New orders only" there means every order: the first orders are imported as they arrive.
- **Platform limits:**

| Platform | Limit |
|---|---|
| Erli | "Every order the shop has" means only the unread inbox, at most 500 messages. Orders already acknowledged are never read. |
| Shopify | `read_all_orders` cannot be granted to custom apps in the permission picker and needs Shopify approval, so such a shop may never import older than about 60 days. |
| WooCommerce | "Orders since a date" filters by last modified time, so it also brings older orders changed since. The day is read in UTC. |
| Shoper | "Orders since a date" assumes order numbers rise with dates, so an order with a higher number but an older date is imported. A later status change on an order older than the start brings it in. |
| PrestaShop | Oldest-first reads use the last-update date, newest-first and period reads use the creation date. |
| Subiekt GT | The date is date-only: a back-dated or later-edited order is never re-read. A bridge without the "feed head" call is walked for up to about 3 minutes, then OpenLinker refuses and asks you to update the bridge. |
| Allegro | A period import pages by offset and Allegro documents no maximum, so a very large import may stop at an API ceiling. Narrow the range and retry. |

- If a choice cannot be applied, OpenLinker says so and keeps your choice, so you can pick another one. It never silently imports everything instead.

---

## Orders packed in OpenLinker

This applies when the [OpenLinker OMS](./02-connecting-a-platform.md#openlinker-oms-packing-in-openlinker) is on. An order that goes to the pack bench stays in OpenLinker:

- **It is not created in your shop.** It does not show up in the shop's order list or in its sales reports. The Orders list shows **In OpenLinker** for it instead of a destination shop.
- **Your shop's stock still goes down.** OpenLinker asks the shop or system each product comes from to lower its stock by the quantity sold. If the order is cancelled, that stock is added back.

Some orders wait in **Orders** before they can be packed. OpenLinker sends them to packing by itself once the reason is gone:

| Shown on the order | Why it waits |
|---|---|
| **Out of stock** | A product in the order is out of stock |
| **Waiting: payment** | The buyer has not paid yet |
| **Waiting: address** | The order has no shipping address |
| **Waiting: routing** | Choosing the warehouse failed; it is retried automatically |

These orders do not go to the pack bench and are handled as if the OMS were off:

- orders from a shop you marked **I pack in the shop's panel** (see [Pack bench](./10-pack-bench.md#before-you-start))
- orders the marketplace ships itself, for example Allegro One Fulfillment
- orders whose delivery method you set to be shipped by another system
- orders your shop already had before you turned the OMS on

---

## Orders list

Open **Orders** in the sidebar (under **Operations**).

<!-- screenshot: orders list showing summary cards at the top and order rows with status chips, channel, and amount columns -->
![Orders list](./images/06-orders-list.png)

### Summary cards

Five cards at the top give a quick breakdown:

| Card | Meaning |
|---|---|
| **All orders** | Total number of ingested orders |
| **Needs attention** | Orders with an error or blocked state requiring manual action |
| **Awaiting mapping** | Orders where a product variant couldn't be matched to the catalog |
| **Awaiting dispatch** | Orders confirmed in the destination shop, ready for shipment |
| **Synced** | Orders fully processed with shipment status updated |

The **last synced** timestamp and a **Refresh** button appear in the top-right corner.

### Filter bar

Filter the list by **source connection** (dropdown) and by a **date range** (FROM / TO). Active filter tags appear below the filter bar — for example, "Ship-by ≤ 24h / overdue" highlights orders approaching their dispatch deadline.

The filter panel also has:

- **Payment** - *Any payment*, *Paid or cash on delivery*, or one payment state. Cash on delivery also matches an order whose payment method is cash on delivery, whatever the payment state says. An order whose channel reported no payment state matches no value.
- **Hide cancelled orders** - leaves cancelled orders out.
- **Paid or cash on delivery, to fulfil** - one check that sets the payment filter to paid or cash on delivery and hides packed and cancelled orders. This is the "ready to ship" view. Untick it to clear all three.

Each filter shows a chip while it is on and is kept in a saved view.

### Order list columns

| Column | Description |
|---|---|
| **Order** | Short order reference + internal ID (`ol_order_*`), with a Copy button |
| **Customer** | Buyer name or email (depending on PII configuration) |
| **Items** | Number of line items |
| **Channel** | Source platform (e.g. `PrestaShop`, `Allegro sandbox`) |
| **Status** | One word for the whole order, see [Order statuses](#order-statuses) |
| **Ship-by** | Required dispatch date (from marketplace SLA) |
| **Created** | When the order was placed on the source platform |
| **Payment** | Payment method |
| **Total** | Order amount with currency |

### Order statuses

Every order, and every parcel on the **Shipments** list, carries one word:

| Status | Meaning |
|---|---|
| **To send** | The parcel is still with you: to pack, to label or to hand over |
| **On hold** | Do not send it: somebody holds the order, the payment is missing or it was refunded |
| **Problem** | Somebody has to act: a product is not matched, the carrier refused the label, the promised delivery date passed, the parcel came back |
| **Sent** | You handed the parcel over, or the carrier says it is on its way |
| **Delivered** | The carrier confirmed the delivery |
| **Cancelled** | The order was cancelled |

![Orders list with the status panel open](./images/06-orders-status-panel.png)

A badge with an arrow opens a small panel. It says what happened, what to do next, and has a button that takes you there. Point at the badge, or click it to keep the panel open. A read-only account sees what happened but not the instructions.

**Problem** because of the delivery date appears only for orders whose sales channel gives one (Allegro). The day counts to its end.

An order on hold, not paid or refunded reads **Problem** when OpenLinker does not know whether the carrier created its label. Check with the carrier first: the label may exist and cost money. The parcel still must not leave.

The same six words are in **Filters**, under **Status**, each with its number of orders. On the **Shipments** list the **Action** column says what a parcel waits for: *Finish*, *Send*, *Fix*, *Check* or *Do not send*. A parcel marked *Do not send* cannot be marked as handed over or given to the courier until the reason is gone.

![Shipments list](./images/06-shipments-list.png)

#### Old word, new word

| Before | Now |
|---|---|
| Awaiting dispatch, Not shipped | **To send** |
| Dispatched, for a parcel that only has a label | **To send** |
| Dispatched, In transit | **Sent** |
| Delivered | **Delivered** |
| Needs attention, Awaiting mapping, Source deleted | **Problem** |
| Dispatch failed | **Problem** |
| Held, unpaid or refunded, shown next to another status | **On hold** |

**Your numbers will change.** **Sent** no longer includes orders that only have a label: those are now under **To send** until you mark the parcel as handed over or the carrier scans it. Saved views and links with the old filters still work.

**A parcel you hand over is Sent even when the sales channel cannot be reached.** OpenLinker repeats the shipping notice on its own; **Shipping notice** on the order page shows what the channel answered. A buyer's "order shipped" e-mail goes out when the parcel leaves, not when the label is printed.

---

## Order detail

Click any order row to open the order detail page.

<!-- screenshot: order detail page showing the order header, summary fields, pricing section, activity log, and shipment panel -->
![Order detail](./images/06-order-detail.png)

### Header

The order title and status badges are shown at the top: the order reference, source platform chip (e.g. `Pretashop`), and lifecycle status badges (e.g. `NO DESTINATIONS`, `PENDING`). Below the header, three summary panels provide a quick read:

- **SYNC** — whether the order has been pushed to a destination shop ("No destinations configured" = no destination set up yet)
- **FULFILLMENT** — shipment status ("Not shipped / Awaiting dispatch" or shipment details once dispatched)
- **TOTAL** — order value

### Pricing & tax

A breakdown of subtotal, shipping, tax, and total.

### Summary

Key order metadata displayed in a definition list:
- **Order #** — the marketplace order reference
- **Status** — current lifecycle status
- **Source** — which connection this order came from (with connection ID)
- **Source event ID** — the marketplace-native event identifier
- **Placed** — when the order was placed on the source platform
- **Received (OL)** — when OpenLinker first ingested the order

### Sync status

Shows the destination sync state. "No sync destinations configured. Idempotent create — a retry won't double-create; a synced row shows its destination order ID." means no destination shop has been connected yet.

**Not applicable** means the destination does not know any product in the order, so OpenLinker did not try to create the order there. This is not an error and there is no Retry button. It happens, for example, when a WooCommerce shop is a destination but sells only part of your catalogue. An order with at least one product the destination knows is still sent, and fails visibly if another line cannot be created.

### Shipment panel

![Order detail — Shipment panel with Generate label form](./images/06-order-detail-shipment.png)

The shipment panel is on the right side of the order detail. Before dispatch it shows a **Generate label** button (also in the page header). Clicking it opens the label form in a dialog. While a label is being bought, the dialog cannot be closed with Esc or a click outside.

- **Missing recipient data** warning — lists any required fields that could not be extracted from the order (e.g. buyer email, phone, street, city, postal code, country ISO). If this appears, the operator needs to obtain the missing details directly from the buyer.
- **Recipient** — extracted from the order; shows "Could not extract from order — operator must contact buyer" if data is missing.
- **Dimensions (mm)** — Length, Width, Height fields
- **Weight (g)**
- **Cash on delivery (optional)** — amount and currency to collect on delivery
- **Insurance** - the declared value. For an order in PLN it is filled with the order total; clear the field for no insurance. InPost, DPD and Furgonetka labels bought without this form (bulk dispatch, the pack bench, automations) are insured for the order total too.

Once a shipment label is generated and the order is dispatched, the panel shows:
- **Carrier** — the physical carrier (InPost, DHL, etc.)
- **Tracking number** — the carrier's tracking reference
- **Pickup point** (InPost paczkomat orders) — the selected paczkomat machine ID and address

Shipment data is pushed to the destination shop automatically. For InPost, tracking status updates arrive via webhook (if configured) or are polled on a schedule.

#### Carriers you can buy labels from

| Carrier | How |
|---|---|
| **InPost** | ShipX: lockers and courier |
| **DPD Polska** | courier, handover protocols |
| **DHL Parcel Polska** | DHL24 account: courier and pickup-point labels, cash on delivery, handover protocol, cancel, tracking. See the [DHL Parcel setup guide](../../libs/integrations/dhl-parcel/docs/setup-guide.md). |
| **Furgonetka.pl** | a shipping broker: one connection buys labels from many carriers (DPD, InPost, UPS, DHL, Poczta Polska, GLS, ORLEN, FedEx and more) from your Furgonetka balance |
| **Allegro** | Allegro Delivery for Allegro orders |

**Furgonetka:** connect it with OAuth from **Connections**. Each routing rule can name the carrier service to buy, for example DPD for courier orders and InPost for locker orders; without one, the connection's default service is used. The label card then shows the carrier that delivers (DPD, not Furgonetka), and cash on delivery reaches the carrier. Furgonetka, DPD and InPost connections have a **Handover protocol** action on the connection page: click **Prepare protocol**, pick the days, untick parcels you do not hand over, and download one protocol.

If OpenLinker refuses a label itself before buying it (for example, no carrier service is chosen), the card says that OpenLinker did not buy it and what to set. "The carrier rejected the label" is shown only when the carrier answered with an error.

#### Carrier and tracking number in the sales channel

After a label is bought and the order is dispatched, OpenLinker sends the carrier that actually ships and its tracking number back to the channel the order came from: Allegro, Erli, Amazon, Shopify, Shoper or Subiekt. A parcel bought through Furgonetka is reported under the real carrier, never as "Furgonetka".

Limits:

- **Erli** receives it only when the deployment sets `OL_ERLI_DISPATCH_WRITEBACK_ENABLED=true` (off by default).
- **PrestaShop** shows the tracking number under the carrier chosen when the order was created. With no delivery-method mapping that is "OpenLinker Dynamic", without a tracking link, and the order's shipping notice warns you to map the carrier in the connection's mappings.
- **WooCommerce** has no tracking field, so OpenLinker adds a customer note to the order with the carrier, the tracking number and its link.

In Shoper, a carrier-integrated delivery method (InPost, Poczta Polska, DPD, DHL) does not accept parcels from outside. OpenLinker creates a disabled copy of that method once per shop, with the same name and tracking link, and puts the parcel under it. The buyer never sees it in the cart; you see it in the Shoper panel as a second method with the same name. If the copy cannot be created (for example, the API token may not write delivery methods), the parcel goes under the **Delivery method for shipments** set on the connection, as before.

### Invoice panel

![Order detail — Sync status, Shipment, and Invoice panels](./images/05-order-invoices-detail2.png)

Below the shipment panel, an **Invoice** panel shows the fiscal document status for this order (not-issued, pending, issued, failed, in-doubt) and, once issued, its regulatory clearance status. For a provider that supports corrections (e.g. KSeF), an **Issue correction** button opens a per-line correction dialog:

![Issue correction dialog — KOR correction with per-line quantity/price deltas](./images/06-order-issue-correction.png)

See **[Invoices](./04-invoices.md#order-level-invoice-panel)** for the full walkthrough of every invoice panel state and the correction flow.

---

## Troubleshooting a missing order

If an order you expect to see hasn't appeared:

1. **Check Jobs & Logs** — search for `marketplace.order.sync` jobs around the time the order was placed. A `dead` status means the job exhausted its retries; click the job for the error detail.
2. **Check the Webhooks log** — if the order arrived via webhook, it will appear in the **Webhooks** delivery log. A missing entry means the webhook was never delivered to OpenLinker (check the Allegro developer console for delivery failures).
3. **Check Cursors** — if the poll cursor is stuck, orders after a certain timestamp won't be re-fetched. See [Diagnostics → Cursors](./08-diagnostics.md#cursors) for how to inspect and reset.

---

## Customers

Open **Customers** in the sidebar (under **Operations**).

<!-- screenshot: customers list showing empty state with Browse orders CTA -->
![Customers](./images/06-customers.png)

The Customers page shows **customer identity projections** — OpenLinker's internal view of every buyer whose order has been processed. A projection is created automatically the first time an order arrives for a buyer; it is not editable here.

### What is a customer projection?

When an order arrives from Allegro (or another source), OpenLinker resolves the buyer's identity and provisions them in the destination shop (e.g. PrestaShop). The projection stored here is a lightweight, non-authoritative copy used for:

- **Lookup** — confirm which internal customer ID maps to a buyer
- **Debugging** — trace an order back to its buyer if an identity-resolution issue occurred
- **Retry support** — allows order re-processing without re-fetching from the source platform

### Filter bar

- **Search by email or name** — find a customer by their email address or display name
- **Source connection ID** — filter projections originating from a specific connection

### Empty state

If no orders have been processed yet, the page shows "No customer projections have been recorded yet." with a **Browse orders** shortcut. Projections appear as orders are ingested — you don't create them manually.

---

## What's next

→ **[Analytics](./07-analytics.md)** — the revenue dashboard built on top of the orders you've just
seen: KPI definitions, channel/product breakdowns, and the Data Coverage panel that explains why a
figure might not match a raw export.

When something isn't working as expected, the Diagnostics surfaces help you investigate:

→ **[Diagnostics](./08-diagnostics.md)** — Jobs & Logs, Webhooks, Cursors

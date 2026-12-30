# Connecting a Platform

OpenLinker works by connecting to your existing platforms — a **master shop** (PrestaShop, WooCommerce, Shoper or Shopify) that is the source of truth for products and inventory, and one or more **marketplace** connections (Allegro) where offers are created and orders are ingested. This section walks you through the full connection flow using PrestaShop and Allegro as worked examples. Amazon, Shopify and Shoper have their own pages: [Connecting Amazon](./02a-amazon.md), [Connecting Shopify](./02b-shopify.md) and [Connecting Shoper](./02c-shoper.md).

For WooCommerce-specific wizard steps, see the **[WooCommerce Setup Guide](../../libs/integrations/woocommerce/docs/setup-guide.md)**.

---

## Connections list

Open **Connections** in the sidebar (under the **Platform** group). The connections list shows every platform you've configured.

<!-- screenshot: connections list showing configured connections with status pills visible, or empty state before any connection is added -->
![Connections list](./images/02-connections-list.png)

Each row shows:
- **Name** — the label you gave the connection
- **Platform** — e.g. `prestashop`, `allegro`
- **Adapter** — the specific adapter version, e.g. `prestashop.webservice.v1`
- **Status** — one of:

| Status | Meaning |
|---|---|
| **active** | Connected and all capabilities resolve correctly |
| **error** | Last connection test or sync attempt failed — check the connection detail for the error |
| **needs_reauth** | OAuth token has expired or been revoked; click the connection to re-authorize |
| **disabled** | Manually disabled; no sync jobs are scheduled for this connection |

---

## Adding a new connection

Click **New connection** (or the **Add connection** button if the list is empty) to open the platform picker.

<!-- screenshot: platform picker dialog showing platform cards (PrestaShop, Allegro, DPD Polska, WooCommerce) -->
![Platform picker](./images/02-new-connection-picker.png)

Select the platform you want to connect. The wizard adapts to the chosen platform.

---

## PrestaShop walkthrough

### Before you start — generate a webservice API key

OpenLinker calls the PrestaShop API using a webservice key. Create one in the PrestaShop admin before running the wizard:

<!-- screenshot: PrestaShop admin — Advanced Parameters → Webservice → Add new webservice key form -->
![PrestaShop webservice key creation](./images/02-pretashop-hey.png)

1. Open the PrestaShop admin → **Advanced Parameters → Webservice**.
2. The webservice should be enabled (the dev stack enables it automatically).
3. Click **Add new webservice key**.
4. Set a description (e.g. `OpenLinker`), tick **GET** permissions on all resources, and save.
5. Copy the generated key — you'll paste it into the OpenLinker wizard.

### Step 1 — Credentials form

After selecting **PrestaShop**, fill in the wizard form:

<!-- screenshot: PrestaShop credential form with all fields visible; API key field blurred/redacted -->
![PrestaShop connection form](./images/02-new-connection-prestashop-form.png)

| Field | Description |
|---|---|
| **Connection name** | A human-readable label, e.g. `Main store` |
| **Shop URL** | Base URL of the PrestaShop install, e.g. `http://localhost:8080/` |
| **Storefront URL** *(optional)* | Public-facing URL if different from the admin URL |
| **Webservice key** | The API key generated above |
| **Shop ID** *(optional)* | Leave blank for a standard single-shop install |
| **Default currency** *(optional)* | Override the shop's default currency for this connection |

Click **Create connection**. OpenLinker validates the credentials and, if successful, redirects you to the connection detail page.

### Step 2 — Test the connection

On the connection detail page, click **Test connection** in the **Actions** tab.

<!-- screenshot: PrestaShop connection detail — Actions tab, with "Connection OK" toast notification visible at bottom-right -->
![Connection test — success](./images/02-prestashop-test-connection.png)

A **Connection OK** toast confirms the webservice key is valid and all registered capabilities resolve correctly.

If the test fails, check:
1. The shop URL includes a trailing slash and is reachable from the OpenLinker host
2. The webservice is enabled in PrestaShop (**Advanced Parameters → Webservice → Enable**)
3. The key has at least `GET` permissions on the required resources

### Connection detail tabs

The header shows the platform, the connection name with its status, the shop address and the creation date, with the actions on the same row. Below it are the tabs:

- **Overview** - the connection's roles (what it does for you, in plain words), its details, and who ships its orders
- **Orders** (when the connection brings in orders) - whether imports are on time, the import figures, failed imports with **Show failed**, and where the import started
- **Products in the shop** (when the shop receives products and is not the catalogue itself) - the products the shop already has, and the variants of your catalogue they match. See [Products that are already in the shop](#products-that-are-already-in-the-shop)
- **Health** - status tiles, a recurring error with what to do about it (the raw platform response is under a disclosure), and the recent jobs
- **Actions** - Test connection, Configure webhooks, Trigger sync and other platform actions, plus a separate **Pause and archive** card
- **Config** - the saved configuration as JSON, with **Open settings**
- **Gifts on documents** (when the connection brings in orders) - how free gifts from this channel show on sales documents

**Edit** in the header opens the connection settings, one card per section, with the save bar below the cards.

<!-- screenshot: PrestaShop connection Health tab showing diagnostic checks and recent jobs -->
![PrestaShop connection — Health tab](./images/02-prestashop-diagnostics.png)

### Category Mappings

The PrestaShop connection detail also exposes a **Category Mappings** page, accessible from the connection's action bar. This is where you map your PrestaShop product categories to Allegro's category tree — a prerequisite for creating Allegro offers. See [Listings & Offers](./05-listings.md#category-mappings) for details.

---

## Allegro walkthrough

### Step 1 — OAuth credentials

After selecting **Allegro**, the wizard asks for OAuth credentials from your registered Allegro application:

<!-- screenshot: Allegro connection wizard — Credentials step showing Connection name, Client ID, Client secret fields and the OAuth/Allegro API tab selector -->
![Allegro connection wizard — Credentials](./images/02-allegro-connect.png)

| Field | Description |
|---|---|
| **Connection name** | A human-readable label, e.g. `Allegro sandbox` |
| **Client ID** | From your Allegro developer application |
| **Client secret** | From your Allegro developer application |

The wizard also lets you configure the Allegro environment (Sandbox / Production) and link a PrestaShop product catalog.

> ⚠️ **Required defaults for Allegro**: The wizard includes a step to configure GPSR (General Product Safety Regulation) required fields and a default ship-from location. These are required by Allegro for offer creation. Fill them in before finishing the wizard.

### Step 2 — Authorize via OAuth

After filling in credentials, the wizard redirects you to Allegro's authorization page. Log in to your Allegro account and authorize the application. You are redirected back to OpenLinker and the connection is saved.

### Step 3 — Verify

On the Allegro connection detail, click **Test connection**:

<!-- screenshot: Allegro connection detail — Actions tab with "Connection OK" toast notification -->
![Allegro connection — test success](./images/02-allegro-test-succes.png)

The **Connection OK** toast and the displayed response time confirm the Allegro API credentials are valid.

### Step 4 - Product catalogue

An Allegro connection creates offers from the products of a catalogue connection (PrestaShop, WooCommerce, Shoper, Shopify or Subiekt GT). If exactly one catalogue connection is active when you create the Allegro connection, it is linked automatically. Otherwise the connection page says **Offers will fail: no product catalogue**: click **Choose catalogue**, pick the shop and confirm. Until a catalogue is chosen, OpenLinker refuses to create offers for this connection rather than letting each one fail.

---

## Amazon walkthrough

Connecting and configuring Amazon has its own page: [Connecting Amazon](./02a-amazon.md).

---

## Shopify walkthrough

Connecting and configuring Shopify has its own page: [Connecting Shopify](./02b-shopify.md).

---

## Shoper walkthrough

Connecting and configuring Shoper has its own page: [Connecting Shoper](./02c-shoper.md).

---

### Where order sync starts

If the connection reads orders, the wizard asks where to start: **only new orders** (default), **from a date**, or **all orders**. Only the choices the platform supports are shown (Allegro and Erli have no "from a date"; for Amazon "from a date" counts orders updated since that day). Shopify shows orders from the last 60 days unless the app has the `read_all_orders` permission, and Subiekt GT needs an up-to-date bridge. You can change the start later on the connection's **Sync** tab; see [Orders](./06-orders.md#where-order-sync-starts) for details.

---

## OpenLinker OMS (packing in OpenLinker)

The OpenLinker OMS is not an outside platform and needs no credentials. Turn it on when you want to pack orders at the [pack bench](./10-pack-bench.md) instead of in your shop's panel. You need a connected shop or system that supplies both products and stock, and an admin account.

Click **Add connection** and choose **OpenLinker OMS** (or open `/settings/packing`). The setup has 8 steps, and nothing changes in how your orders are handled until the last one:

1. **Your product master** - confirm where your products and stock come from.
2. **Sales documents** - which connection issues invoices and receipts, and when.
3. **Add packers** - a login for each person who packs. You can skip this: admins and operators can pack too.
4. **Shipping** - which carrier ships each delivery method, and whether labels are bought automatically.
5. **See what changes** - how orders travel once packing is on. Read it before you go on.
6. **Automations** - a look at the automations you have.
7. **Who decides what** - which system decides stock, packing and returns.
8. **Turn it on** - click **Start packing in OpenLinker**.

From then on, new marketplace orders are packed in OpenLinker and are not created in your shop. Only the stock of the sold products goes down there. See [Orders packed in OpenLinker](./06-orders.md#orders-packed-in-openlinker) for what this means for each order.

To go back, open the same page and click **Turn off fulfilment**. New orders go to your shop again. Parcels already at the pack bench stay there, so finish packing them there.

---

## Products that are already in the shop

A shop you connect often sells the products of your catalogue already. OpenLinker does not know that by itself, so sending the catalogue would add them a second time. Link them first.

1. Open the connection of the shop and go to the **Products in the shop** tab.
2. Click **Check the shop**. OpenLinker reads the products of the shop and looks for the same SKU, then the same EAN, in the catalogue linked to it. You can leave the page: a message in the bell says when pairs are ready.
3. Look at the pairs on **To approve**. Select them and click **Link**, or use **Link all**. Nothing is linked before that.

Linking changes nothing in the shop. From then on OpenLinker updates the product instead of adding it, so the next change in the catalogue overwrites its name, description, price and photos in the shop.

The other tabs say what was not clear:

- **Unclear** - the code is on more than one product or variant, one side is linked to something else, or the shop and the catalogue split the variants differently. Where one of several can be right, pick it there. The others need a correction in the shop or in the catalogue.
- **Not in the catalog** - no variant has the SKU or EAN of the product. Correct the code and click **Check again**.
- **Linked** - the products OpenLinker updates. **Unlink** takes back a link you made here. The product stays in the shop.

This works for WooCommerce, PrestaShop, Shopify and Shoper.

---

## Multiple connections

You can add multiple connections of the same platform type — for example, two PrestaShop stores and three Allegro accounts. Each connection has its own credentials, config, and set of scheduled sync jobs. The Insights and Jobs & Logs views aggregate across all connections.

---

## All available adapters

Every adapter registered in this OpenLinker instance — and the exact capabilities it implements — is listed read-only on the **Adapters** page (**Platform** → **Adapters**, `/adapters`). The platform picker's card list in **Add connection** reflects the same registry.

<!-- screenshot: Adapter catalog page — Adapter/Platform/Capabilities/Version columns for every registered adapter -->
![Adapter catalog](./images/02-adapters.png)

Beyond the PrestaShop/Allegro worked example above:

| Platform | Adapter key | Capabilities | Notes |
|---|---|---|---|
| **PrestaShop** | `prestashop.webservice.v1` | ProductMaster, InventoryMaster, OrderSource, OrderProcessorManager, ProductPublisher, CategoryProvisioner | Worked example above |
| **Allegro** | `allegro.publicapi.v1` | OrderSource, OfferManager, ShippingProviderManager, CategoryBrowser, EanCategoryMatcher, OfferCreator, OfferEventReader | Worked example above |
| **WooCommerce** | `woocommerce.restapi.v3` | ProductMaster, InventoryMaster, OrderProcessorManager, OrderSource, ProductPublisher, CategoryProvisioner, OfferManager | See the **[WooCommerce Setup Guide](../../libs/integrations/woocommerce/docs/setup-guide.md)** |
| **Shoper** | `shoper.restapi.v1` | ProductMaster, InventoryMaster, ProductPublisher, CategoryProvisioner, OrderProcessorManager, OrderSource, ShopCategoryBrowser, ShopAttributeReader, ShopProductStatusReader | Polish SaaS shop platform. Only ProductMaster and InventoryMaster are enabled by default; enable the rest on the connection when Shoper should also receive orders, send its own orders or take published products. Every connection to one shop shares that shop's request budget. No invoices: the Shoper API has none. See **[Connecting Shoper](./02c-shoper.md)** |
| **Shopify** | `shopify.admin.v1` | ProductMaster, InventoryMaster, OrderSource, OrderProcessorManager, ProductPublisher, CategoryProvisioner, OfferManager | Admin GraphQL API. ProductMaster and InventoryMaster are enabled by default; publishing needs a separate connection. See **[Connecting Shopify](./02b-shopify.md)** |
| **Base** (formerly BaseLinker) | `baselinker.api.v1` | ProductMaster | Reads the products of one Base catalogue. Reads no stock and no orders, and writes nothing to Base. See the **[Base setup guide](../../libs/integrations/baselinker/docs/setup-guide.md)** |
| **Erli** | `erli.shopapi.v1` | OfferManager, OrderSource, OfferCreator | Reconciliation-first marketplace adapter; reuses an existing PrestaShop → Allegro category/attribute mapping rather than requiring a separate one (borrowed-taxonomy model). Static API-key auth — no OAuth step. |
| **InPost** | `inpost.shipx.v1` | ShippingProviderManager | Generates shipment labels and paczkomat (parcel-locker) tracking, surfaced in the order's [Shipment panel](./06-orders.md#shipment-panel) |
| **DPD Polska** | `dpd.polska.rest.v1` | ShippingProviderManager | Same shipment-panel integration point as InPost |
| **KSeF** | `ksef.publicapi.v2` | Invoicing | Polish national e-invoicing; see [Invoices](./04-invoices.md) |
| **Subiekt GT** (Sfera GT bridge) | `subiekt.gt.v1` | Invoicing, ProductMaster, InventoryMaster, OrderSource, OrderProcessorManager | InsERT GT, reached through COM automation. Serves the catalogue, stock and orders as well as invoices; see the **[Subiekt GT setup guide](../../libs/integrations/subiekt/docs/setup-guide.md)** |
| **Subiekt nexo** (Sfera bridge) | `subiekt.nexo.v1` | Invoicing | A **different** InsERT product on a **different** bridge — not a variant of Subiekt GT. Invoicing only; see the **[Subiekt nexo setup guide](../../libs/integrations/subiekt-nexo/docs/setup-guide.md)** |
| **inFakt** | `infakt.accounting.v1` | Invoicing | Alternative invoicing provider; see [Invoices](./04-invoices.md) |
| **eparagony.pl** | `eparagony.documents.v3` | Fiscalization, Invoicing | Registers Polish fiscal e-receipts with your own fiscal printer; see [Fiscal receipts](./04a-fiscal-receipts.md). Since #3192 the same connection can also issue invoices (the vendor relays them to KSeF); the invoice lane is enabled separately |

### Invoicing providers

To issue invoices for orders, add a connection to any one of the **Invoicing**-role adapters above (KSeF, Subiekt GT, Subiekt nexo, inFakt, or eparagony.pl) the same way you'd add a shop or marketplace connection: **New connection** → pick the provider → fill in its credentials form → **Test connection**. KSeF in particular requires a Polish NIP and a KSeF authorization token generated from the taxpayer's own KSeF portal — see the [KSeF setup guide](../../libs/integrations/ksef/docs/setup-guide.md) for the full flow and current limitations.

Once the connection is `active` and has `Invoicing` in its enabled capabilities, the **Invoice** panel appears on every order's detail page. See [Invoices](./04-invoices.md) for the full walkthrough.

---

## What's next

With at least one shop connection active and catalog synced:

→ **[Catalog & Inventory](./03-catalog-and-inventory.md)** — browse the synced product catalog and inventory levels

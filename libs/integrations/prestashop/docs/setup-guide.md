# PrestaShop Integration Setup Guide

Step-by-step: from a fresh PrestaShop store to a working OpenLinker connection
with catalog sync, inventory propagation, order ingest, and reliable order
creation.

## Prerequisites

- PrestaShop 1.7.6 or later. 9.0.x is the main tested version, because the dev
  stack ships it. Read [PrestaShop before 8.0](#prestashop-before-80) if your
  shop is older than 8.0
- PrestaShop's **Webservice** enabled (Advanced Parameters → Webservice)
- OpenLinker API server running

> **Using InPost paczkomat lockers?** See [`paczkomat.md`](./paczkomat.md) for
> the InPost-specific address setup — it's a separate, optional step from the
> core connection flow below.

### PrestaShop before 8.0

Two things work differently on a 1.7.x shop:

- **Orders read from the shop**: on 1.7.6, the line price of a discounted
  product is the price before the discount. The order total is correct.
- **Orders created in the shop**: PrestaShop gives the order its own random
  reference, because it cannot take one from OpenLinker. If the shop creates an
  order but its answer is lost, OpenLinker cannot find that order by reference.
  Check the shop before you retry such an order.

## 1. Generate a PrestaShop webservice API key

1. Log in to PrestaShop admin → **Advanced Parameters → Webservice**
2. Confirm the webservice toggle is **enabled** (the top of the page)
3. Click **Add new webservice key**
4. Fill in the key form:
   - **Description**: e.g. `OpenLinker`
   - **Permissions**: this is a per-resource checkbox grid. The simplest setup
     is to tick the **View (GET)** column header (read on every resource) and
     then the write boxes from the table below. Only the rows for the
     capabilities you enable on the connection are needed.
5. Save and copy the generated key — shown in full only once

**Test connection** reads the key's grid (`GET /api`) and names every box below
that your enabled capabilities need and the key lacks, in one run.

| Resource | View (GET) | Modify (PUT) | Add (POST) | Delete (DELETE) | Needed for |
|---|---|---|---|---|---|
| `configurations` | ✓ | ✓ | ✓ | | Every connection reads it. PUT/POST: **Configure webhooks** (Step 6); without them the shop is only polled |
| `currencies` | ✓ | | | | Every connection |
| `products` | ✓ | ✓ | ✓ | | Read: product master, inventory, order creation, publishing. POST: product master, publishing. PUT: publishing |
| `combinations` | ✓ | ✓ | ✓ | | Read: product master, publishing. PUT/POST: publishing (the variants of a product) |
| `stock_availables` | ✓ | ✓ | | | Read: inventory, order creation, publishing. PUT: inventory, publishing |
| `categories` | ✓ | | ✓ | | Read: product master, publishing. POST: publishing, category provisioning |
| `product_options`, `product_option_values` | ✓ | | ✓ | | Read: product master, publishing. POST: publishing (sizes, colours and other choices) |
| `product_features`, `product_feature_values` | ✓ | | ✓ | | Read: product master, publishing. POST: publishing |
| `images` | | | ✓ | | Publishing (product photos) |
| `countries` | ✓ | | | | Product master, order source, order creation, publishing |
| `taxes`, `tax_rules`, `tax_rule_groups` | ✓ | | | | Product master, order creation, publishing |
| `orders`, `order_states` | ✓ | | | | Order source, order creation |
| `order_details`, `cart_rules` | ✓ | | | | Order source |
| `customer_threads`, `customer_messages` | ✓ | | | | Order source (order notes; optional, orders arrive without notes otherwise) |
| `customers`, `addresses` | ✓ | | ✓ | | Read: order source, order creation. POST: order creation |
| `carts` | | | ✓ | | Order creation |
| `carriers` | ✓ | | | | Order creation |
| `order_carriers` | ✓ | ✓ | | | Order creation (tracking numbers) |
| `order_histories` | ✓ | | ✓ | | Order creation (status changes) |
| `specific_prices` | | | ✓ | ✓ | Order creation (pins the marketplace price on the cart, then removes it) |

Order creation also needs the OpenLinker PrestaShop module installed (§5).
Its endpoints are signed with a shared secret, not the API key, so **Test
connection** cannot check them; the first imported order does.

![PrestaShop webservice key permission grid — View ticked on all resources](./assets/01-webservice-key-permissions.png)

> Ignore a "Webservice URL rewriting not functional" warning on the status
> panel if you see one — that check runs from inside the PrestaShop container
> against its own internal hostname and doesn't reflect reachability from OL.

## 2. Create the connection in OpenLinker

1. In the OpenLinker web app → **Add connection** → **Guided setup** → choose
   **PrestaShop**
2. Fill in the fields:

   > **HTTPS is required for the Shop URL.** Set the SSL domain in PrestaShop
   > under **Shop Parameters → Traffic & SEO → SEO & URLs → Set shop URL**
   > (the **SSL domain** field, alongside **Shop domain**), and use a
   > `https://` Shop URL when creating the connection below — the
   > webservice key travels as Basic Auth on every request, so a plain
   > `http://` Shop URL exposes it in transit.
   >
   > ![PrestaShop "Set shop URL" screen — Shop domain / SSL domain fields under Traffic & SEO → SEO & URLs](./assets/05-set-shop-url.png)

   **No public TLS yet (local/demo store)?** Get an HTTPS URL in one command
   with a free [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)
   — no account needed:

   ```bash
   cloudflared tunnel --url http://localhost:8080
   # → prints something like https://tied-info-kim-phil.trycloudflare.com
   ```

   Use the printed `https://...trycloudflare.com` URL as **both** the SSL
   domain above and the Shop URL below. The URL rotates every time you
   restart the tunnel, so re-run **Test Connection** (and re-set the SSL
   domain) after restarting it. Any other tunnel tool (ngrok, etc.) or a real
   domain with a proper certificate works the same way.

   ![Connect PrestaShop form — connection name, Shop URL, Storefront URL, Webservice key](./assets/02-new-connection-form.png)

   | Field | Required? | What it's for |
   |---|---|---|
   | **Connection name** | yes | Human-readable label, e.g. `My PrestaShop store` |
   | **Shop URL** | yes | The webservice base URL, e.g. `https://shop.example.com`. **Must be HTTPS** — see the callout above. |
   | **Webservice key** | yes | The key from Step 1 |
   | **Storefront URL** | no | Only set this if your public storefront is on a different host than the webservice URL. Leave blank to default to Shop URL. |
   | **Shop ID** | no | Only for multi-shop PrestaShop installations. Leave blank for a single-shop install. |
   | **Default currency** | no, but recommended | ISO 4217 code (`PLN`, `EUR`, …) stamped on every product synced from this connection. Leave it blank and OpenLinker asks the shop for its default currency instead: two extra requests, made once per worker process per connection and then remembered for 24 hours. Cheap - **unless the shop has no default currency set**, in which case the answer is only remembered for 60 seconds, the two requests repeat about once a minute for as long as sync runs, and products still arrive with no currency. Setting this field skips the lookup and is the only way to be certain which code you get. See [Advanced connection settings](#advanced-connection-settings) for the detail. |
   | **OL callback URL** | no (but required before Step 6) | OpenLinker's own URL, as reachable **from PrestaShop** — not derived automatically, since guessing it from request headers would be a spoofing risk. Local/Docker dev: `http://host.docker.internal:3000`. Production: your public OL API URL. |
   | **Fallback carrier** | no | Which PrestaShop carrier to use when an incoming shipping method has no explicit mapping. Leave unset to fall back to the **OpenLinker Dynamic** carrier (Step 5) once it's installed — this always works and carries the exact marketplace shipping cost. |
   | **InPost PS module type** | no | Only if you use InPost paczkomat lockers — see [`paczkomat.md`](./paczkomat.md). |

3. Click **Create connection** — you're redirected to the connection detail page

![Connection detail page — Health tab showing diagnostics and last-succeeded sync jobs](./assets/03-connection-detail-health.png)

### Verify

Click **Test connection** on the detail page (**Actions** tab) — it should
return a green success indicator confirming the webservice key is valid and
reachable.

### Advanced connection settings

The guided setup form shows the fields most stores need. A few more settings
exist, and OpenLinker reads all of them. You set these on the connection's
**Edit** page: click **Show raw config JSON** to reveal the box. While the JSON
in that box is invalid, the structured fields above it are locked, so fix the
JSON before editing anything else.

Every one is optional. The table says what OpenLinker does when you leave it
out, so you can decide whether the default is fine for your store.

| Setting | Default when unset | What it does, and what leaving it out costs |
|---|---|---|
| `currency` (also in the guided form) | OpenLinker asks the shop | ISO 4217 code stamped on synced products. Unset, OpenLinker reads the shop's default currency instead: one request for the shop setting, one for the currency row. Those two requests are made once per worker process per connection and the answer is then kept for 24 hours, so on a healthy shop the cost is negligible. The bad case is a shop with **no** default currency configured: a failed lookup is only kept for 60 seconds, so the pair repeats roughly once a minute while sync runs, and products still get no currency at all. Setting the field skips the lookup completely. |
| `salesCountryIso2` | the shop's own default country | Two-letter country code (`PL`, `DE`, …) of the buyers this catalogue is priced for. OpenLinker reports every product price **with VAT** - what a buyer pays - and VAT depends on the buyer's country, so it asks PrestaShop for the price in this country. Leave it out and OpenLinker uses the shop's default country (**International → Locations → Countries**). That default is often wrong: a fresh PrestaShop install defaults to the **United States**, where your Polish tax rules do not apply. When the chosen country has no tax rule for a product, OpenLinker reports **no price** for it rather than a price without VAT, and the bulk offer wizard blocks the row. **Test connection** shows which country it is using. Also used when OpenLinker publishes a product **to** this shop: it picks the tax group whose rule for this country has the product's VAT rate. |
| `preferredLanguageId` | `1` | Which PrestaShop language OpenLinker reads product names and descriptions in. Wrong value on a multi-language shop means products arrive with empty or wrong-language names. `langId` is the old name for the same thing and still works, but use `preferredLanguageId`. |
| `pageSize` | `100` | How many records OpenLinker asks for per list request. Lower means more requests for the same catalogue. Higher means fewer, larger responses, and a slow or memory-limited shop may time out. Leave it at `100` unless you have measured something better on your own shop. The maximum the connection accepts is `1000`; a higher value fails to save. |
| `timeoutMs` | `30000` | How long OpenLinker waits for one shop request, in milliseconds. Raise it if your shop is slow under load and jobs fail on timeouts rather than on errors. The maximum is `120000`; a higher value fails to save. |
| `responseFormat` | `auto` | `auto` uses JSON when the shop returns it and falls back to XML. Force `json` or `xml` only if your shop's webservice misreports its own content type. There is no extra request either way. |
| `defaultCarrierId` (also in the guided form, as **Fallback carrier**) | none | Which PrestaShop carrier to use when an incoming shipping method has no explicit mapping. See §7 for the full order of priority. Unset, orders fall through to the OpenLinker Dynamic carrier. |
| `guestCustomerGroupId` | `2` | Which PrestaShop customer group OpenLinker puts auto-created guest buyers in. `2` is the "Guest" group on a stock PrestaShop install. If your shop uses that group for something else, orders can be rejected by carriers with group restrictions, or created without the discounts you expect. |
| `paymentModuleOverrides` | none | Extra payment-module names to offer when you map payment methods, for modules OpenLinker does not already know about. Purely a dropdown convenience: mappings you already saved keep working either way. |
| `webhooksConfigured` | n/a | Written by OpenLinker when §6 succeeds. Do not set it by hand. |

A **Config JSON** with a few of these set. Keep the fields the guided setup
already wrote, and add the ones you want:

```json
{
  "baseUrl": "https://shop.example.com",
  "currency": "PLN",
  "salesCountryIso2": "PL",
  "preferredLanguageId": 2,
  "guestCustomerGroupId": 2
}
```

#### Outbound rate limit

How hard OpenLinker is allowed to hit this shop is **not** a PrestaShop setting
and does not belong in the Config JSON box. The connection's **Edit** page has
its own **Outbound rate limit** section with two numeric fields, **Requests per
minute** (default `60` for PrestaShop) and **Max concurrent requests** (default
`4`). Both are split evenly across your worker replicas, so the figure you type
is the deployment-wide one.

Read [Throughput](#throughput-what-actually-limits-sync-speed) before changing
either. Raising them on their own will not make sync faster.

## 3. Enable capabilities

After the connection is saved, enable the capabilities you need:

| Capability | What it does |
|---|---|
| `ProductMaster` | Reads the PrestaShop catalog into OL (products, variants/combinations, categories) |
| `InventoryMaster` | Syncs PrestaShop stock levels → marketplace offer quantities |
| `OrderSource` | Ingests PrestaShop orders into OL (`date_upd` watermark polling — see §8) |
| `OrderProcessorManager` | Creates PrestaShop orders from marketplace order events |
| `ProductPublisher` / `CategoryProvisioner` | Advanced: lets OL create/update products and categories directly in PrestaShop, for setups where PrestaShop is a *destination* catalog rather than the source. Most operators using PrestaShop as their master shop won't need these — skip unless you know you do. |

**Where order sync starts.** When you enable `OrderSource`, choose where to start: new orders only (default), from a date, or all orders. You can change it later on the connection's **Orders** tab, and import older orders from there too. "From a date" needs the shop to allow filtering orders by `date_upd`; some shops refuse that, and OpenLinker then says so and asks you to use "new orders only" or "all orders" instead (see the Troubleshooting table).

**Send the whole catalogue to this shop by itself.** On a connection with `ProductPublisher` and a main catalogue, open **Edit** and turn on **Automatic publishing**. It is off by default.

- New products and new variants reach the shop with their opening stock.
- A change in the catalogue updates the name, description, price, category and attributes. It does not change the stock, and a product that you hid stays hidden.
- A photo that changed in the catalogue does not replace the one in the shop.
- Products that are already in the shop stay as they are until they change in the catalogue.

A new variant takes about 16 requests to the shop. At the default limit of 60 requests a minute, the first full run therefore adds about 4 variants a minute. To make it faster, raise the [outbound rate limit](#outbound-rate-limit) if your hosting allows it.

## 4. Map categories to your marketplace

With `ProductMaster` enabled, the connection detail page gains a **Category
Mappings** entry. This connects your PrestaShop category tree to a
marketplace's category tree, so products can be listed in the right category
when you create marketplace offers later.

1. On the PrestaShop connection's detail page, click **Category Mappings**
2. Pick the marketplace connection at the top (auto-selected if you only have
   one)
3. Click a PrestaShop category on the left — the right panel activates
4. Browse or search the marketplace's category tree, then click **Select**
5. Click **Save mapping** — the left-panel row updates to show the mapped
   category

![Category Mappings — PrestaShop category tree on the left, Allegro category browser on the right](./assets/06-category-mappings.png)

To change a mapping, click the category again and pick a different target.
To remove one, click **Clear mapping** in the green preview bar. This step
is optional — you can skip it and map categories later, right before
creating your first offer.

## 5. The OL Dynamic Carrier module

PrestaShop's own order-creation endpoint recomputes shipping cost from the
carrier's own price-range tables and ignores whatever total OpenLinker sends
— which would silently produce the wrong shipping charge on marketplace
orders. The **OpenLinker PrestaShop module** closes this gap, and does two
other useful things at the same time:

1. **Reliable order creation** — a front controller that creates orders
   through PrestaShop's own canonical order-validation flow, so the carrier,
   shipping cost, and totals on the resulting order are always correct (see
   §7 below).
2. **Dynamic shipping carrier** — an OL-owned carrier that reports the exact,
   authoritative shipping cost OpenLinker calculated for that order.
3. **Webhook outbox** — captures product/order/stock changes in PrestaShop
   and delivers them to OpenLinker as webhooks, for near-real-time sync
   instead of relying purely on polling.

Installing this module is **recommended, not strictly required** — without
it, order creation still works via your own carrier mappings or a configured
fallback carrier (§2), just without the "exact marketplace shipping cost,
zero configuration" convenience the module provides.

### Installing — development

1. Bind-mount the module into your PrestaShop container:
   ```yaml
   services:
     prestashop:
       volumes:
         - ./apps/prestashop-module/openlinker:/var/www/html/modules/openlinker
   ```
2. Start/restart PrestaShop: `docker compose up -d prestashop`
3. PrestaShop admin → **Modules → Module Manager** → search "OpenLinker" →
   **Install**
4. Code edits under `apps/prestashop-module/openlinker/` apply instantly —
   no reinstall needed while developing

### Installing — production

1. Package the module: `cd apps/prestashop-module && zip -r openlinker.zip openlinker/`
2. PrestaShop admin → **Modules → Module Manager** → **Upload a module** →
   select the zip
3. Click **Install** on the uploaded module

<!-- SCREENSHOT: PS Module Manager showing the OpenLinker module installed -->

### Module configuration

Once "Configure webhooks" (§6) has run, the module's **Base URL**,
**Connection ID**, and **Webhook Secret** are pushed automatically — you
don't need to enter them by hand. One thing still needs a manual step:

- **Cron**: something on your server has to trigger delivery on a schedule.
  Nothing is sent to OpenLinker until it does. Pick the option below that
  matches your hosting.

<!-- SCREENSHOT: OL module admin config page showing the cron token field -->

### Setting up the cron

The module ships a ready-made file at
`modules/openlinker/cron/openlinker-cron.php`. Run that file on a schedule and
you are done. It needs no arguments, no URL and no token, and it finds your shop
on its own.

**If your host lets you write a cron command** (a normal VPS, or cPanel/DirectAdmin
with a command field):

```bash
# Every 2 minutes
*/2 * * * * /usr/bin/php /path/to/your/shop/modules/openlinker/cron/openlinker-cron.php > /dev/null 2>&1
```

**If your host only lets you place a file** (home.pl and AZ.pl work this way):
the schedule comes from the file's name, and you cannot pass it anything. Copy
`openlinker-cron.php` into the directory your host uses for cron files and rename
it to the name that means the interval you want, for example `cron-5min.php`.
That is all. If the copy ends up outside your shop's directory tree, set the
`OPENLINKER_PS_ROOT` environment variable to the folder that contains
`config/config.inc.php`.

**If you cannot run a PHP file at all**, call the endpoint over HTTP instead. The
token goes in a header, never in the address — an address is written to server
logs and browser history:

```bash
*/2 * * * * curl -s -X POST -H "X-OpenLinker-Cron-Token: YOUR_CRON_TOKEN" \
  "https://your-shop.com/index.php?fc=module&module=openlinker&controller=cron" > /dev/null 2>&1
```

Copy the token from the module's config page (**Improve → OpenLinker** in the
left sidebar, or **Modules → Module Manager → OpenLinker → Configure**). If you
still have an older cron that puts `&token=...` in the address, it will be
refused with a message telling you this.

### If your host only offers hourly cron

Some hosting tiers, OVH's shared plans among them, will not run a cron more often
than once an hour. The module works, but everything gets slower in a way you
should plan around:

- A price or stock change in PrestaShop can take up to an hour to reach your
  marketplaces. If an item sells fast, expect overselling. Give it a stock
  safety buffer on the connection settings page.
- A failed delivery is retried on the next pass, so a retry is an hour away
  rather than a minute away.
- Orders are not affected. They arrive by webhook or by OpenLinker's own polling,
  neither of which uses this cron.

If an hour is too slow, you have two ways out. Move the shop to a plan that
allows minute-level cron, or have something outside your hosting call the HTTP
endpoint above every few minutes — any uptime-monitoring or scheduled-request
service can do it, as long as it can send a POST with a header.

### Do not use PrestaShop's built-in cron service

PrestaShop's own `cron.prestashop.com` scheduling service was switched off in
December 2025. It is worse than unavailable: after the shutdown it still answers
requests with a success code and does nothing at all. A shop relying on it looks
perfectly healthy while nothing is delivered. If your shop is set up that way,
replace it with one of the options above.

### Checking that it works

The module's config page shows **Delivery Last Ran**. If it says *Never*, or the
timestamp is red, delivery is not happening and events are piling up in the
outbox. That row is the one place that tells you the difference between "nothing
to send" and "nothing is sending".

Everything else on that page (event-type toggles, batch size, retry
attempts, backoff multiplier) has sane defaults — leave them unless you have
a specific reason to change them. Full internals (outbox pattern, event
deduplication, retry/backoff design) are documented in the module's own
[README](../../../../apps/prestashop-module/openlinker/README.md).

## 6. Configure webhooks

With the module installed (§5) and the **OL callback URL** set on the
connection (§2), click **Configure webhooks** on the connection detail page.

This one click:
- rotates a fresh webhook secret for this connection,
- pushes the Base URL, Connection ID, and that secret into PrestaShop via the
  webservice (the reason Step 1 needed **Configurations** write permission),
- and fires a test ping to confirm the round-trip works —

all in a single request. You'll see a success indicator once it completes.

![Connection detail page — Actions tab with "Re-configure webhooks" (currently configured) and a successful test connection](./assets/04-configure-webhooks-test-connection.png)

Without this step, OpenLinker still ingests orders via polling (§8) — webhooks
just make it near-real-time instead.

## 7. How orders reach PrestaShop

OpenLinker creates orders through PrestaShop's own order-validation flow
(the same path PrestaShop's checkout itself uses), not a raw insert — that's
why the shipping cost and carrier on the resulting order are always correct,
instead of being silently recomputed or dropped.

Carrier resolution for an incoming order, in order of priority:

1. Your own explicit shipping-method mapping (configured per marketplace
   connection), if one exists for that shipping method
2. The **fallback carrier** you set in §2, if configured
3. The **OpenLinker Dynamic** carrier (§5) — always available once the
   module is installed, and always carries the exact marketplace shipping
   cost

Guest customers are auto-provisioned for marketplace buyers, and PrestaShop's
own order-confirmation emails are suppressed by default on these
OL-imported orders (the marketplace already notified the buyer). To let
PrestaShop send its own emails too, set **OPENLINKER_IMPORT_SEND_MAIL** to
`1` in the module's configuration.

## 8. Environment variables

| Variable | Default | Description |
|---|---|---|
| `OL_PRESTASHOP_POLL_SCHEDULER_ENABLED` | `true` | Enable the `prestashop-orders-poll` scheduler task. Set to `false` to disable order polling entirely (only sensible if webhooks — §6 — are configured and reliable). |
| `OL_PRESTASHOP_POLL_INTERVAL_CRON` | `0 */10 * * * *` | Poll cadence — every 10 minutes by default. |
| `OL_PRESTASHOP_POLL_PAGE_LIMIT` | `100` | Orders fetched per polling page. |
| `OL_PRESTASHOP_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED` | `true` | Enable fulfillment-status sync back to PrestaShop. |
| `OL_PRESTASHOP_FULFILLMENT_STATUS_SYNC_INTERVAL_CRON` | `0 */15 * * * *` | Fulfillment-status sync cadence. |
| `OL_PRESTASHOP_FULFILLMENT_STATUS_SYNC_PAGE_LIMIT` | `100` | Orders checked per sync page. |
| `OL_PRESTASHOP_FULFILLMENT_STATUS_SYNC_UPDATED_SINCE_DAYS` | `30` | How far back to look for orders needing a status check. |

Add any overrides to your worker `.env`.

### Throughput: what actually limits sync speed

If a full catalogue sweep feels slow, the shop is almost certainly not the
problem, and neither is the connection's rate limit. Measured on a store with
10 000 products and 3 variants each:

- **The shop's response times did not change measurably while OpenLinker
  synced.** Three runs were taken, including one at 5.5 times the normal tempo,
  and all three landed within about 1% of the same shop's idle baseline. Read
  that as "the shop answered just as fast", not as "the shop served correct
  pages": the probe used for those runs measured response times without
  checking the HTTP status, so a fast error page would have counted as a fast
  sample. The probe has since been corrected and the runs have not been
  repeated.
- **Raising the connection's `rateLimit` barely helps.** Going from the default
  60 requests/min to 300 moved actual traffic from 50 to 63 requests/min. Almost
  all of the headroom went unused.
- **The real ceiling is one of OpenLinker's own concurrency caps: the `bulk`
  one.** Catalogue sweeps enqueue one job per product, and those jobs run in
  the `bulk` lane. `OL_LANE_BULK_SCOPE_CAP` decides how many of them run at
  once for one connection. It now defaults to `8`, and the lane's overall cap
  `OL_LANE_BULK_CAP` to `12`, which is where the 277 requests/min above comes
  from - a full sweep of that store drops from roughly 26.5 hours to roughly
  2.4 hours.
- **If you are on an older version, the knob was a different one.** Before this
  change these jobs ran in the `realtime` lane, and the throttle was
  `OL_LANE_REALTIME_SCOPE_CAP`, default `2`. Check the lane your version uses
  before changing anything. On current versions raising
  `OL_LANE_REALTIME_SCOPE_CAP` does nothing for catalogue speed.
- **Each cap bounds one worker process, not the whole deployment.** Run three
  worker replicas and you already get 24 per-product jobs at once for this
  connection, not eight. That is the opposite of how the connection's own rate
  limit behaves, which is split across replicas.

**The `bulk` caps are shared, so change them deliberately.** They apply to
every `bulk` job on every connection - offer and product publish batches,
status-sync sweeps, backfills - not just this connection's catalogue. The
defaults were measured against a PrestaShop shop, so if yours is slower, or
your worker host is small, lower `OL_LANE_BULK_SCOPE_CAP`. Every cap is listed
with its trade-offs in the worker's `.env.example` file, which ships with the
OpenLinker source at `apps/worker/.env.example`. If you run the published image
and have no checkout, read the same file in the OpenLinker repository on GitHub.

Two things to fix first, because they are free:

1. Set `currency` on the connection (see
   [Advanced connection settings](#advanced-connection-settings)). It skips the
   shop-default lookup, which matters most if your shop has no default currency
   configured.
2. Leave `pageSize` at `100` unless you have measured something better.

For reference, syncing one product currently costs about 4 shop requests, down
from about 8 - so roughly 40 000 requests for a 10 000-product catalogue rather
than 80 000. Creating an eight-line order costs 27 requests, 16 of which are
PrestaShop's price pin-and-unpin dance around order creation.

## 9. Local development

The dev stack includes a pre-configured PrestaShop instance at
**http://localhost:8080** (WooCommerce, if you also run it, uses `8082` to
avoid the collision):

```bash
# Start the full dev stack (includes PrestaShop)
pnpm dev:stack:up

# Re-seed the fixture catalog if needed (idempotent — safe to run multiple times)
pnpm dev:stack:seed-prestashop
```

**Dev stack PrestaShop credentials:**

| Field | Value |
|---|---|
| URL | http://localhost:8080 |
| Admin panel | http://localhost:8080/admin-dev/ (`demo@prestashop.com` / `prestashop_demo`) |
| Webservice key | **generated manually** — there is no automated retrieval script for PrestaShop (unlike WooCommerce's `pnpm dev:stack:wc-credentials`). Follow Step 1 above against the dev-stack admin every time you rebuild the stack. |

The dev stack seeds five fixture products on first boot (sourced from real
Allegro listings, covering the variant/EAN-coverage matrix the codebase
exercises) — see the full table in
[`docs/getting-started.md`](../../../../docs/getting-started.md#dev-fixture-catalogue)
rather than duplicating it here.

For the complete first-time walkthrough (connection creation, category
mapping, first offer, first order) with a guided narrative, see
[`docs/getting-started.md`](../../../../docs/getting-started.md).

## 10. Verify catalog sync with a test product

Once `ProductMaster` is enabled (§3), the fastest way to confirm the
connection is actually pulling catalog data is to create a throwaway product
in PrestaShop and watch it show up in OL.

1. PrestaShop admin → **Catalog → Products → Add new product** → pick
   **Standard product** (a plain physical product is enough for a smoke test)

   ![PrestaShop "Add new product" type picker — Standard product / Product with combinations / Pack / Virtual product](./assets/07-add-new-product-type.png)

2. Fill in a name, optionally an image and a description, then **Save**

   ![PrestaShop product edit — Description tab with a cover image, summary, and description](./assets/08-product-description-tab.png)

3. On the **Stocks** tab, set a quantity so the product isn't `0` in stock

   ![PrestaShop product edit — Stocks tab with quantity fields](./assets/09-product-stocks-tab.png)

4. On the **Pricing** tab, set a retail price and a **Tax rule** (for
   example a 23% VAT group). OpenLinker reads the price **with VAT** for your
   sales country (see `salesCountryIso2` in
   [Advanced connection settings](#advanced-connection-settings)), so a
   product with no tax rule for that country arrives with no price

   ![PrestaShop product edit — Pricing tab with retail price fields](./assets/10-product-pricing-tab.png)

5. Confirm the product now appears in the PrestaShop products list

   ![PrestaShop Products list showing the new test product](./assets/11-ps-products-list.png)

6. Rather than waiting for the next scheduled sync job, force it: on the OL
   connection detail page → **Actions** → **Trigger sync** → job type
   **Sync all products** → **Trigger**

   ![OL connection detail — Trigger sync modal with "Sync all products" job type selected](./assets/12-trigger-sync-modal.png)

7. Once the job completes (check **Jobs & Logs** in the left nav), the
   product shows up in OL's own **Products** list

   ![OL Products list showing the synced test product alongside the rest of the fixture catalog](./assets/13-ol-products-list.png)

If the product doesn't appear after the sync job succeeds, re-check that
`ProductMaster` is enabled on the connection (§3) and that the webservice key
still has **View (GET)** permission on the **Products**, **Combinations**,
and **Stock** resources (§1).

## 11. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "Configure webhooks" fails | Webservice key is missing **Modify (PUT)** / **Add (POST)** permission on **Configurations** | Edit the key's permissions in PS Admin → Advanced Parameters → Webservice and retry |
| Test connection reports missing permissions | The key is valid but its grid lacks a box an enabled capability needs | Tick each resource and method the result names (see the table in §1) and test again |
| Test connection fails, but the key looks right | Webservice is disabled, or the address does not point at the shop | Check the webservice toggle and the base URL |
| Choosing "From a date" fails with "does not allow filtering orders by `date_upd`" | The shop's webservice refuses `date_upd` as a filter field, so a date position cannot be found | Choose "New orders only" or "All orders" instead |
| Orders fail with "no shipping methods available" | OpenLinker's cart-build step for that order didn't complete before order creation, so no shipping-cost sidecar row exists for the cart | Check the worker logs for the failed order's `marketplace.order.sync` job; the OL Dynamic carrier fails closed rather than silently charging zero |
| Carrier picked is unexpected / wrong shipping charge on some orders | No explicit shipping-method mapping and no fallback carrier set, and the OL module isn't installed | Install the OL Dynamic Carrier module (§5), or set an explicit fallback carrier (§2) |
| Order created without expected customer-group discounts/restrictions | `guestCustomerGroupId` unset, so OpenLinker uses PrestaShop group `2` | Set `guestCustomerGroupId` in the connection's **Config JSON** to your shop's actual guest group - see [Advanced connection settings](#advanced-connection-settings) |
| Products sync in with no price, and the worker log says `prestashop_gross_price_unavailable` | OpenLinker could not get a price **with VAT** for the sales country. Usually the shop's default country is the United States (a fresh install's default) or another country your tax rules do not cover. Less often: the product's tax group is inactive, or the product carries an ecotax | Set `salesCountryIso2` on the connection (see [Advanced connection settings](#advanced-connection-settings)) to the country you sell to, then trigger **Sync all products**. **Test connection** confirms the country in use |
| A product publish to this shop fails with `TAX_GROUP_UNRESOLVED` or `TAX_RATE_MISSING` | OpenLinker writes the price **without VAT** plus a tax group, and needs exactly one active tax group whose rule for the sales country has the product's rate | Create (or reactivate) one tax group with that rate for your sales country, or set `id_tax_rules_group` on the publish. Make sure the product has a VAT rate in OpenLinker |
| A product publish to this shop fails with `SKU_ALREADY_USED` | Another product or variant in the shop already has this SKU in **Reference**. The message names the product | Change the SKU in your catalogue, or change **Reference** on the product in PrestaShop. Then publish again |
| A product publish to this shop fails with `SKU_TOO_LONG` or `SKU_INVALID_CHARACTERS` | PrestaShop allows 64 characters in **Reference** and does not allow `< > ; = { }` | Change the SKU in your catalogue. Then publish again |
| A publish of a product with variants fails with "You need permission" or another message about `combinations`, `product_options` or `product_option_values` | The webservice key is older than OpenLinker 0.26 and has no right to create variants | Add the permissions from the table in Step 1, run **Test connection**, then publish again |
| A product publish to this shop fails with `VARIANT_TAX_RATE_CONFLICT` | PrestaShop keeps one tax rule for all variants of a product, and this variant has another VAT rate | Give all variants one rate in your catalogue. If the rate of the whole product changed, change the tax rule of the product in PrestaShop. Then publish again |
| A product publish to this shop fails with `VARIANT_CHOICE_ALREADY_USED` | Another variant of the product has the same size, colour and other choices | Change the attributes of one of them in your catalogue, or delete the old variant in PrestaShop. Then publish again |
| Some variants are separate products in PrestaShop and new ones are grouped | The separate ones were published before OpenLinker 0.26. OpenLinker does not move them, because that changes their addresses and splits their sales history | Keep them, or delete them in PrestaShop and publish the product again |
| A product published by an older OpenLinker version shows no price, has an inactive buy button, or has a code that starts with `ol_variant_` in **Reference** | Older versions did not put the product on sale and wrote their own id as the reference | Publish the product again. It gets its SKU and can be bought |
| Products sync in but show no currency | `currency` unset on the connection **and** the shop reports no default currency. OpenLinker also retries that failed lookup every 60 seconds, which is two wasted requests each time | Set `currency` on the connection (see [Advanced connection settings](#advanced-connection-settings)), which skips the lookup entirely. Failing that, set the default currency in PrestaShop under **Shop Parameters → General** |
| A full catalogue sweep takes many hours | One of OpenLinker's own concurrency caps, not the shop. Per-product sweep jobs run in the `bulk` lane, so `OL_LANE_BULK_SCOPE_CAP` (default `8`) is how many run at once per connection per worker process. On versions before that change the knob was `OL_LANE_REALTIME_SCOPE_CAP`, default `2` | Read [Throughput](#throughput-what-actually-limits-sync-speed) first, and check which lane your version puts these jobs in. Raising the connection's rate limit on its own will not help |
| Module install fails with "This functionality has been disabled" | PrestaShop is still in demo mode, or a leftover `/install` folder exists | Disable demo mode and remove the `/install` directory, then retry |
| Multi-shop install: "Configure webhooks" pushes config to the wrong shop scope | PrestaShop ≥8.2 multi-store may reject the plain config-write body OL sends; explicit shop-scope targeting isn't implemented yet | Known limitation for multi-store installs — configure the three module settings (Base URL, Connection ID, Webhook Secret) manually on the affected shop via the module's own admin page instead |
| Orders not appearing in OL | `OL_PRESTASHOP_POLL_SCHEDULER_ENABLED=false` and webhooks aren't configured | Set the scheduler flag to `true`, or complete §6 |
| Editing the OL Dynamic carrier in PS Admin seems to "lose" its ID | Expected PrestaShop behavior — editing a carrier duplicates the row and assigns a new `id_carrier` | No action needed; the module automatically detects this and stays in sync. Only relevant if you're editing the underlying database directly. |

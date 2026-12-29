# Getting Started

End-to-end walkthrough: from a clean machine to a fully-configured OpenLinker instance with PrestaShop and Allegro connected, catalog synced, and categories mapped — ready to start creating offers and ingesting orders.

> **Using WooCommerce instead of PrestaShop?** Both shop adapters are fully supported.
> See the **[WooCommerce Setup Guide](../libs/integrations/woocommerce/docs/setup-guide.md)** for a
> WooCommerce-specific walkthrough. The dev stack includes WooCommerce at **http://localhost:8082**
> — run `pnpm dev:stack:wc-credentials` after startup to get the API credentials.

## Prerequisites

- Docker + Docker Compose
- Node.js LTS, pnpm
- An Allegro sandbox account (https://apps.developer.allegro.pl.allegrosandbox.pl/)

## 1. Clean dev stack

Wipe any previous state and bring up Postgres, Redis, MySQL, and PrestaShop:

```bash
docker compose down -v
pnpm install
pnpm dev:stack:up
```

> **No demo shop needed?** For a marketplace-only setup (for example Allegro with no product catalogue), start only PostgreSQL and Redis with `docker compose up -d postgres redis`. Then skip the PrestaShop steps (the rest of §1 and §4), choose **No catalog** in §5.2, and skip §6 to §8. In §9, place the test order on an offer you listed on Allegro yourself, and check the order in OpenLinker only (§9.3 and the OpenLinker part of §9.4).

> **pnpm 11+ users:** After `pnpm install`, run `pnpm approve-builds` to allow lifecycle
> scripts required by some dependencies. pnpm 11 blocks these by default as a security
> measure; without this step some packages may silently skip their build phase, causing
> hard-to-diagnose failures later.

Wait until PrestaShop finishes its unattended install (~2–3 min). Check:

```bash
docker compose ps
curl -sI http://localhost:8080 | head -1   # expect 302 → /en/
```

The first `docker compose up` automatically renames the admin folder, sets PLN as the default currency, and seeds 6 fixtures sourced from real Allegro listings — the entrypoint wrapper polls for install completion and runs every script in `docker/prestashop/post-install/` in order:

- `10-rename-admin.sh` — renames the random `/admin{hash}/` folder to a stable `/admin-dev/`
- `20-set-default-currency.sh` — flips the shop's default currency to **PLN** (EUR / USD remain active)
- `25-activate-country-pl.sh` — activates the Poland (PL) country row, which PrestaShop ships inactive (order sync for a PL buyer address fails without it)
- `30-seed-test-products.sh` — replaces the upstream demo catalogue with **six fixtures** sourced from real Allegro listings (full table below)
- `40-configure-container-network.sh` — makes the shop reachable from the app-tier containers on the compose network

All five scripts are idempotent — restarting the container or re-running the wrapper is a no-op once each piece has been applied.

To **force a re-seed** (e.g. after manually breaking PS data during development), run:

```bash
pnpm dev:stack:seed-prestashop
```

> If you're upgrading from a pre-#525 dev stack, the entrypoint change requires a one-time `docker compose down && docker compose up -d prestashop` (Compose's `restart` doesn't recreate containers on entrypoint change).

Log in to the PrestaShop admin at **http://localhost:8080/admin-dev/** with the default credentials (set in `docker-compose.yml`):

- Email: `demo@prestashop.com`
- Password: `prestashop_demo`

> If you still see `/install` in the URL, the auto-install hasn't completed yet — wait another minute, or `docker compose logs -f prestashop` to watch progress. Lines tagged `* [ps-post-install]` are the wrapper's progress output.

### Dev fixture catalogue

The seed populates exactly these six products, covering the variant × EAN-coverage matrix our codebase exercises (offer linking by barcode, simple-product synthetic variants, partial barcode coverage, etc.):

| Reference | Shape | EAN coverage | Source |
|---|---|---|---|
| `OL-BOSCH-GSR12V15` | simple, no variants | yes (`3165140846264`) | Bosch Professional cordless drill — Allegro: Narzędzia / Wkrętarki |
| `OL-MUG-LIN-300` | simple, no variants | empty | Handmade ceramic mug — Allegro: Dom i Ogród / Kuchnia |
| `OL-ADIDAS-IA4845` | variants × 3 sizes (S/M/L) | per-variant EAN on every combination | adidas Adicolor 3-Stripes Tee — Allegro: Moda / Odzież męska |
| `OL-SOAP-NATURAL` | variants × 2 colours (Lavender/Rose) | partial — Lavender has EAN, Rose doesn't | Artisan cold-process soap — Allegro: Dom i Ogród / Wyposażenie |
| `OL-RING-RESIN` | variants × 3 sizes (16/18/20mm) | empty on every combination | Handmade resin ring — Allegro: Biżuteria / Pierścionki |
| `OL-CANON-SX740LE` | simple, no variants | yes (`4549292246117`) + MPN | Canon PowerShot SX740 HS Lite Edition, Polish-language copy — Allegro: Elektronika / Fotografia / Aparaty kompaktowe |

**Reference prefix convention:** the seed treats `OL-*` as fixtures it owns (never wiped on re-seed) and **`OP-*`** as operator-preserve — if you hand-add a product through the PS admin during testing and want it to survive `pnpm dev:stack:seed-prestashop` re-runs, prefix its reference with `OP-`. Anything else is treated as upstream demo data and wiped.

## 2. Environment, migrations & apps

Copy the example env file and adjust if needed (defaults match the dev stack):

```bash
cp apps/api/.env.example apps/api/.env.local
cp apps/worker/.env.example apps/worker/.env.local
```

Build the workspace, run migrations, then start the API and the web app (in separate terminals):

```bash
pnpm build
pnpm --filter @openlinker/api migration:run
pnpm start:dev:api       # http://localhost:3000
pnpm start:dev:web       # http://localhost:4173
pnpm start:dev:worker    # background sync jobs
```

Health check:

```bash
curl -s http://localhost:3000/v1/health/dev-stack | jq .
```

Once the worker is running (`pnpm start:dev:worker`), the **System Health** panel at **http://localhost:4173** (dashboard) will show four tiles: PostgreSQL, Redis, PrestaShop, and Worker. The Worker tile confirms the background sync worker is alive; if it remains red after the worker starts, check the worker logs for errors.

## 3. Admin user & login

Log in at **http://localhost:4173**.

On first boot the API seeds a default admin user if no users exist and prints the credentials to the log once:

```
[BootstrapAdminService] Default admin credentials: username=admin password=<generated>
```

Use those credentials on the login screen. The seed is idempotent — restarting the API will not overwrite a user that already exists.

### Password reset

Click **Forgot password?** on the login screen and enter the admin email (`admin@openlinker.local` by default). The API logs the reset link to the console:

```
[ConsolePasswordResetNotifierAdapter] [password-reset] user=admin email=admin@openlinker.local link=http://localhost:4173/reset-password/<token>
```

Open that link in your browser, enter a new password, and log in normally.

> The link always uses port **4173** (the Vite dev server). If you run the web app on a different port, set `WEB_URL=http://localhost:<port>` in `apps/api/.env.local`.

## 4. PrestaShop connection

### 4.1 Generate a PrestaShop webservice API key

1. Open the PrestaShop admin → **Advanced Parameters → Webservice**.
2. The webservice is already enabled by the dev stack. Click **Add new webservice key**.
3. In the key form:
   - **Description**: e.g. `OpenLinker dev`
   - **Permissions**:
     - Tick the **View (GET)** column header to grant read on all resources.
     - Also tick **Modify (PUT)** and **Add (POST)** on the **Configurations** row — OpenLinker writes to `ps_configuration` to push the webhook URL and shared secret when you click **Configure webhooks** on the connection detail page.
4. Save and copy the generated key.

> Ignore the "Webservice URL rewriting not functional" warning on the status panel — that check runs from inside the container against `localhost:8080` and is irrelevant for calls from the host.

### 4.2 Create the connection in OpenLinker

1. In the OpenLinker web app → **Add connection** → **Guided setup** → choose **PrestaShop**.
2. In the **Credentials** step, fill in:
   - **Connection name**: e.g. `Prestashop store`
   - **Shop URL**: `http://localhost:8080/`
   - **Webservice key**: the key from step 4.1
   - **Shop ID**: leave blank (single-shop install)
3. In **Verify credentials**, check the shop URL and the masked key.
4. In **Capabilities**, keep the suggested roles.
5. If the connection reads orders, choose where order sync starts in **Order history** (see §9.2).
6. In **Review & connect**, click **Create connection**. A **Connection created** screen opens. Click **Go to connection** to open the connection detail page.

### 4.3 Verify

Open the connection detail page. On the **Overview** tab you should see:

- The **Connection roles** panel. It lists every role the platform supports, for example **Product catalog**, **Stock levels**, **Order destination** and **Order source**. Each role has a toggle that shows if it is on or off.
- The **Connection details** card: platform **PrestaShop**, adapter `prestashop.webservice.v1`.

The **Config** tab shows the stored configuration, for example `{ "baseUrl": "http://localhost:8080/" }`.

To test the connection:

1. Open the **Actions** tab.
2. In **Test the connection**, click **Test**.

The result shows if the webservice key is valid and if it has every permission the enabled roles need.

## 5. Allegro connection (OAuth sandbox)

### 5.1 Register a sandbox application on Allegro

1. Sign in at https://apps.developer.allegro.pl.allegrosandbox.pl/ (use your real Allegro account — sandbox shares the auth).
2. **My applications → Register new application** → select **Application with user authorization (OAuth)**.
3. Fill in:
   - **Name**: e.g. `OpenLinker dev`
   - **Redirect URI**: `http://localhost:4173/integrations/allegro/connect/callback`
4. Save and copy the generated **Client ID** and **Client Secret**.

**Allegro API permissions (scopes).** You choose the scopes when you register the application, in the same form as the redirect URI. The consent screen later shows only the scopes the application has. Select these scopes:

| Scope | When you need it |
|---|---|
| `allegro:api:profile:read` | Always |
| `allegro:api:orders:read` | Always (order import) |
| `allegro:api:orders:write` | Always (shipping status, tracking, documents) |
| `allegro:api:sale:offers:read` | Always (offers) |
| `allegro:api:sale:offers:write` | Always (offer create, stock updates) |
| `allegro:api:sale:settings:read` | Always (delivery, return and warranty settings) |
| `allegro:api:payments:read` | Optional. Without it, OpenLinker does not see refunds made on Allegro. |
| `allegro:api:shipments:read` | Only for Allegro Delivery ("Wysyłam z Allegro") labels |
| `allegro:api:shipments:write` | Only for Allegro Delivery ("Wysyłam z Allegro") labels |

If you add a scope later, re-authenticate the connection so that Allegro issues a token with the new scope. To find a missing scope, open the connection's **Actions** tab and click **Test** in **Test the connection**. The result lists every missing scope that the connection's enabled roles need. A missing `allegro:api:payments:read` is shown as optional, not missing.

### 5.2 Create the connection in OpenLinker

In the OpenLinker web app → **Add connection** → **Guided setup** → choose **Allegro**. The wizard has six steps:

1. **Credentials.** Fill in the **Connection name** (e.g. `Allegro sandbox`), and the **Client ID** and **Client secret** from step 5.1.
2. **Environment.** Choose **Sandbox**. Sandbox credentials do not work in production, and production credentials do not work in sandbox.
3. **Product catalogue.** Choose **Linked to a catalog** or **No catalog**. See §5.3. With **Linked to a catalog**, select the PrestaShop connection from §4 as the **Product catalogue connection**.
4. **Sales documents.** Choose how delivery appears on receipts and invoices. See §5.4.
5. **Order history.** Choose **New orders only** or **Every order the shop has**. Allegro does not offer **Orders since a date**.
6. **Review & connect.** Check the summary and click **Connect with Allegro**. You are redirected to Allegro → authorize the app → redirected back to the OpenLinker web app. The connection should appear with status **active**.

> You may see a burst of `OAuth state not found or expired` warnings in the API log after a successful connect — the callback fires multiple times in dev and only the first exchange succeeds. Harmless; tracked in [#172](https://github.com/openlinker-project/openlinker/issues/172).

### 5.3 Product catalogue: linked or none

The **Product catalogue** step decides if OpenLinker matches Allegro orders and offers to products in a shop catalogue.

- **Linked to a catalog.** OpenLinker matches orders and offers to catalogue products by barcode (EAN). Stock is tracked, and you can create Allegro offers from catalogue products (§8). Use this when a shop (PrestaShop, WooCommerce, and others) holds your products.
- **No catalog.** Use this for a marketplace-only setup. If no connection has a product catalogue, the wizard selects this option for you.

With **No catalog**:

- OpenLinker imports orders. Each order line stays as Allegro sent it (offer, SKU, name, price). The line is not linked to a product.
- Stock is not tracked. Every order goes to packing as if the goods were in stock.
- You cannot create offers from OpenLinker, because there are no catalogue products to publish.
- Per-product reports do not include these lines.

You can change this choice later: open the connection and click **Edit connection**, then use **Product catalog**.

### 5.4 Sales documents

The **Sales documents** step decides how the delivery line appears on receipts and invoices. It applies only when a connection issues invoices or receipts (for example inFakt, KSeF or eparagony.pl). If you have no invoicing or receipt connection, this choice changes nothing, and **Use the suggested settings** is a safe choice. You can change it later in the connection, under **Mappings**, **Delivery on documents**.

### 5.5 Verify

Open the connection detail page. On the **Overview** tab you should see:

- The **Connection roles** panel, with the **Order source** and **Marketplace offers** toggles.
- The **Connection details** card: platform **Allegro**, adapter `allegro.publicapi.v1`.

To test the connection:

1. Open the **Actions** tab.
2. In **Test the connection**, click **Test**.

The result shows if the token is valid and lists every missing scope that the connection's enabled roles need (see §5.1).

> **Category Mappings** on the Allegro connection detail is hidden — category mapping is driven from the PrestaShop (source) side, see §7.

## 6. Initial catalog & inventory pull

**Products — automatic:** creating a PrestaShop connection (step 4) automatically
enqueues a one-shot `master.product.syncAll` job. Once the worker picks it up,
the source catalog is enumerated and a per-product sync job is fanned out for
every product. You should see products appear in OpenLinker within a minute or
two of the worker starting.

Recurring catalog re-sync runs every 20 minutes by default (configurable via
`OL_PRODUCT_SYNC_CRON` / `OL_PRODUCT_SYNC_ENABLED` in `apps/api/.env`).

**Products — manual:** on the connection detail page, click **Sync products now**
to enqueue a catalog discovery pass on demand. Safe to run anytime; subsequent
runs update existing projections rather than duplicating.

**Inventory:** the `OL_INVENTORY_SYNC_ENABLED` scheduler refreshes stock every
15 minutes for all products already discovered by the catalog sync above.

**Inventory levels:** once the inventory scheduler runs, open **Inventory** in the left nav (http://localhost:4173/inventory) to see available and reserved quantities per product.

If no products appear: confirm the worker is running (`pnpm start:dev:worker`)
and check the Jobs & Logs page for the `master.product.syncAll` job status.

## 7. Category & attribute mapping

Category mapping connects your PrestaShop categories to Allegro's category tree so offers can be created in the correct Allegro category.

### 7.1 Open the mapping page

1. In OpenLinker → **Connections** → click your **PrestaShop connection**.
2. Click **Category Mappings** in the connection detail page.
3. The page loads with:
   - **Left panel**: PrestaShop category tree
   - **Right panel**: Allegro category browser
   - **Marketplace connection** selector at the top (auto-picks your Allegro connection if only one exists)

> The **Category Mappings** entry is only shown on ProductMaster-capable connections (PrestaShop). It is hidden on Allegro connection detail pages.

### 7.2 Map a category

1. Click a PrestaShop category in the left panel — it highlights and the right panel activates.
2. Browse the Allegro category tree using **Browse** to drill into subcategories. Use the breadcrumb at the top to navigate back up.
3. When you find the right Allegro category, click **Select** — a blue preview bar appears at the top of the right panel showing your pick.
4. Click **Save mapping** to persist. The row in the left panel updates to show the mapped Allegro category name.

### 7.3 Change or remove a mapping

- To **change**: click the PS category again, pick a different Allegro category, click **Select** → **Save mapping**.
- To **remove**: click the PS category → click **Clear mapping** in the green bar at the top of the right panel.

Repeat for each category you intend to list products in on Allegro.

## 8. Create first Allegro offer

With a product synced from PrestaShop (§6) and a category mapped (§7), you can publish your first offer to Allegro.

### 8.1 Open the offer creation wizard

1. In the OpenLinker web app → **Listings** in the left nav.
2. Click **Create offer** (top-right button). The bulk offer wizard opens.

### 8.2 Select a product

The first step of the wizard shows your synced product catalog. Pick your first product.

Click **Next**.

### 8.3 Configure the offer

The wizard walks through several configuration panels:

- **Category** — the Allegro category for this offer. If a category mapping exists (§7), it is pre-filled. Browse or search to change.
- **Parameters** — category-specific attributes (brand, model, condition, etc.). Required parameters are marked; fill them in. For sandbox testing use realistic but fictional values.
- **Pricing** — set the unit price in PLN. For sandbox you can use any value.
- **Stock** — quantity to publish. The wizard pre-fills from the master inventory stock level synced from PrestaShop.
- **Description** — uses the product description from PrestaShop by default. You can also click **Generate with AI** if an AI provider is configured.
- **Shipping & policies** — select a delivery method and choose pre-configured seller policies from Allegro (implied policies work for sandbox).

Click **Submit** when all required fields are filled.

### 8.4 Watch the offer job

After submit, a `marketplace.offer.create` job is enqueued. Open **Jobs & Logs** to track it:

- Status `queued` → `running` → `succeeded` means the offer was published.
- If `dead`, click the job row to read the error (most common on sandbox: missing required parameter or category mismatch). Fix and use **Retry** on the offer record in the **Listings** page.

Once succeeded, open **Listings** in the left nav — the offer row shows its Allegro offer ID and publication status (`active`).

---

## 9. Watch an Allegro order land in PrestaShop

Your dev stack is running, connections are configured, and the catalog is syncing.

→ **[Operator Guide](./user-guide/README.md)** — tour of the admin UI, day-to-day usage, and diagnostics.

With both connections active, products discovered, and at least one category mapped, you're ready to:
With an active offer on Allegro sandbox (§8), you can place a test order and watch it flow end-to-end into PrestaShop.

### 9.1 (Optional) Configure webhooks for near-real-time ingestion

Without webhooks, OpenLinker polls Allegro for new orders every 10 minutes. To get near-real-time delivery:

1. Open the connection detail page for your Allegro connection.
2. Click **Configure webhooks** — this registers your OpenLinker instance as a webhook receiver with Allegro.

> Webhooks require your OpenLinker API to be reachable from the internet. In a local dev setup this usually isn't possible, so the polling path is the practical fallback. Skip this step if you're running locally behind NAT.

### 9.2 Place a test order on Allegro sandbox

> With **New orders only**, a new connection imports orders from the moment of its **first poll** (default ~10 minutes after you add it), not any earlier order. Place your test order AFTER that first poll has run. To import earlier orders too, choose **Every order the shop has** in the **Order history** step. Allegro does not offer **Orders since a date**.

Use the Allegro sandbox buyer account to place an order on the offer you published in §8:

1. Open the Allegro sandbox storefront (`https://salescenter.allegro.com.allegrosandbox.pl/my-assortment`).
2. Search for your offer by name or paste the offer URL from the connection detail page.
3. Proceed to checkout and complete the order. Use fictional shipping details — sandbox orders don't ship anywhere.

> Allegro sandbox's checkout flow is identical to production. You'll need a separate sandbox buyer login (different from your seller/developer account).

### 9.3 Watch the order appear in OpenLinker

Depending on whether webhooks are configured:

- **With webhooks**: The order appears within seconds. A `marketplace.order.sync` job is created immediately after Allegro delivers the webhook.
- **Without webhooks (polling)**: Wait up to 10 minutes for the `marketplace.orders.poll` job to fire. You can also manually trigger a poll: in **Jobs & Logs**, look for the most recent `marketplace.orders.poll` job, open it, and click **Run now** (if exposed) — or wait for the next scheduled run.

In **Jobs & Logs** (`http://localhost:4173/jobs-logs`):
1. Filter by job type `marketplace.order.sync`. A new row should appear with status `succeeded`.
2. Click the job row to see its payload — it shows the Allegro checkout-form ID and the resulting OpenLinker order ID.

### 9.4 Verify the order in OpenLinker and PrestaShop

**In OpenLinker:**
1. Open **Orders** (`http://localhost:4173/orders`). The order appears in the list.
2. Click the order row — the detail page shows the source (Allegro sandbox connection), status, line items, and the sync destination (PrestaShop order ID once created).

**In PrestaShop:**
1. Open the PrestaShop admin → **Orders → Orders**.
2. The Allegro order appears as a new order, created by the OpenLinker module's `importorder` front controller.
3. The order is linked to a guest customer (provisioned automatically by OpenLinker) and shows the correct line items, shipping method, and total.

---

## What's next

The **user guide** at [`docs/user-guide/README.md`](./user-guide/README.md) covers the full OpenLinker admin UI — Catalog, Invoices, fiscal receipts and sales-document routing, Listings, Orders, Diagnostics, Settings, and AI offer description generation — with screenshots of every surface.

The **Jobs & Logs** page (`http://localhost:4173/jobs-logs`) is the best place to watch sync activity and investigate stalled jobs. The **Webhooks** page shows every inbound event delivery. See [Diagnostics](./user-guide/08-diagnostics.md) in the user guide for details.

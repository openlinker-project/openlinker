/**
 * Playwright configuration
 *
 * Projects:
 *   - `setup`        — logs in once, writes `.auth/admin.json` (auth artifact).
 *   - `smoke`        — read-only substrate proof (health + login + connections).
 *   - `golden-path`  — the S1-S4 operator-setup flow; serial (`workers: 1`) so
 *                      the mutating steps don't interleave.
 *   - `full-flow`    — the attended S0-S9 full golden path across all 6 systems;
 *                      serial, `retries: 0` (a re-run would double-mutate), driven
 *                      headed in a coordinated operator session.
 *   - `access-control` — demo mode, registration, RBAC, and UI-reflection checks.
 *                      Self-configuring (asserts correct-for-mode, skips otherwise);
 *                      independent of the golden-path projects. `retries: 1`
 *                      (idempotent: each run provisions a fresh unique viewer).
 *   - `webhooks`     — fires a real signed inbound webhook at the receiver
 *                      (`POST /webhooks/:provider/:connectionId`) and asserts
 *                      verify -> record -> enqueue -> dedup. Self-configuring
 *                      (skips when no PrestaShop connection is present).
 *                      `retries: 0` (rotates the secret + enqueues a job).
 *   - `woocommerce-parity` — WC as master catalogue, order destination,
 *                      customer/address reuse, variant mapping, inbound
 *                      webhooks, fulfillment-status read-back, and config
 *                      validation (#1571). Fully unattended — orders are
 *                      seeded via WC REST, not a live marketplace purchase.
 *                      Self-configuring per test (skips when the stack has no
 *                      WooCommerce connection with the relevant capability).
 *                      `retries: 0` — mutates WC-native state (orders,
 *                      webhook secrets, order status).
 *   - `shipping`     — unattended InPost shipping coverage (#1572): courier +
 *                      paczkomat labels, COD, declared-value insurance,
 *                      dispatch protocol, cancellation, routing matrix,
 *                      tracking backfill, inbound ShipX webhook (env-gated).
 *                      Reuses an existing `ready` order (no marketplace
 *                      purchase) — self-configuring, skips per-scenario when
 *                      the stack lacks the order/connection a test needs.
 *                      `retries: 0` (each spec dispatches real ShipX calls).
 *   - `dhl`          - DHL Parcel Polska against the live DHL24 sandbox (#4512):
 *                      wizard, courier/service-point/COD labels, ZPL, protocol,
 *                      cancel, reconcile, preflight, tracking poll. Skips
 *                      without DHL_SANDBOX_* env. `retries: 0` (books real
 *                      sandbox shipments).
 *   - `invoicing`    — inFakt provider run, payment marking, bulk issue/resend/
 *                      e-mail, KOR corrections, FA(3) field parity + preview,
 *                      and Transfer bank accounts (#1573). Unattended — orders
 *                      are synthesized against PrestaShop's webservice, no
 *                      marketplace purchase. `retries: 0` (mutating).
 *   - `lifecycle`    — unattended order-lifecycle + inventory-resilience
 *                      coverage (#1574): webhook/poll idempotency, cross-
 *                      channel stock propagation + oversell safety, stale-
 *                      variant pruning (#1495). Self-configuring per spec.
 *                      `retries: 0` — the propagation/pruning specs mutate
 *                      real PrestaShop stock (propagation restores it in
 *                      `afterAll`; pruning is opt-in and irreversible).
 *   - `order-ingestion` - per-order ingestion behaviour against a real source
 *                      (#2277 currency). Mutating: synthesizes PrestaShop
 *                      orders through the webservice; `retries: 0`.
 *   - `orders`       - orders list/detail UI coverage (#2148). Read-only:
 *                      every spec narrows with URL params that cannot match and
 *                      asserts on copy and URL state. `retries: 1`.
 *   - `ui-cleanup`   - Start, orders and products cleanup (15.12 brainstorm):
 *                      broken-only connections, first steps, Help card,
 *                      payment-coloured totals, coloured stock, movable SKU.
 *                      READ-ONLY (edge states are patched responses).
 *   - `catalog-cleanup` - catalog and orders cleanup (#4566): list toolbar,
 *                      Views menu, field layout, products/bundles lists, peek,
 *                      product page, orders status popover, Help, connection
 *                      chip. Mutating (Postgres seed, one bundle definition,
 *                      both removed after); `retries: 0`.
 *   - `price-screens` - price changes, price rules, purchase costs and the bell
 *                      (#3152), desktop and phone. Seeds Postgres; run without a
 *                      worker. `retries: 0`.
 *   - `perf`         - resolve-step latency + progress measurement for the bulk
 *                      publish wizard (#2205). Every OL route the wizard touches
 *                      is stubbed in-test, so it needs no seeded catalogue and
 *                      runs on any stack. `retries: 1` (nothing is mutated).
 *   - `rich-text`    — adapter-declared description formats (#2201, ADR-046):
 *                      typing into a ProseMirror surface, paste-time schema
 *                      filtering, sanitized rendering, and one authored offer
 *                      published to the destination. The first three are
 *                      unreachable under jsdom AND happy-dom. Self-configuring;
 *                      `retries: 0` — the publish case creates a real offer.
 *   - `delivery-on-documents` - delivery line wording/rate on receipts and invoices
 *                      (#3912, ADR-082): settings tab, wizards, live eparagony
 *                      sandbox receipts, preview, visual parity. Own auth bootstrap.
 *                      `retries: 0` (registers real sandbox receipts).
 *   - `mailboxes`    - mailboxes (#4472): the Mailboxes page, the connection's
 *                      default mailbox and the rule's per-connection sender, with
 *                      a screenshot per step. Mutating, restored in `afterAll`.
 *                      Needs Mailpit as `mailpit:1025`. `retries: 0`.
 *   - `buyer-data`   - buyer data retention rules (#4289): the general settings
 *                      page, the new-connection wizard and the connection edit.
 *                      Mutating: switches the GLOBAL buyer data setting on and
 *                      the last test off again. Needs `E2E_DATABASE_URL` and the
 *                      setting OFF before the run. `retries: 0`.
 *   - `g11`          - G11 product and analytics suite (#3591): variant pictures,
 *                      cost price, margin, cost work list, CSV export. Mutating;
 *                      reads its stand from `E2E_G11_SETUP`. `retries: 0`.
 *   - `oms-onboarding-mockup` - the committed OMS onboarding wizard mockup,
 *                      one screenshot per state (#3458). Opens the file over
 *                      `file://`, needs no stack. `retries: 1`.
 *   - `oms-onboarding` - the live `/settings/packing` wizard against the
 *                      mockup, plus what packing does to orders (#3458).
 *                      Mutating parts are opt-in (`E2E_OMS_ONBOARDING_WALK`,
 *                      `E2E_ATTENDED`). `retries: 0`.
 *   - `wizard-blockers` - category-blocker states in the same wizard (#2240):
 *                      which cause is reported, where the fix lives, and what
 *                      the confirmation says about variants that will not be
 *                      listed. Stubbed the same way, screenshots attached per
 *                      state. `retries: 1` (nothing is mutated).
 *   - `oms-mvp-g10`  - batched sales-document issuing (#3585, mockup M15):
 *                      mockup baselines, the live screen in every M15 state
 *                      (reads stubbed), and a seeded golden path through a
 *                      real batch run. `retries: 0` (the golden path seeds).
 *
 * Reporters: html + list. Retries are per-project: read-only projects (setup,
 * smoke) retry once; the mutating golden-path project runs with `retries: 0` —
 * a silent retry would double-mutate the stack (publish twice, create offers
 * twice). Trace/video/screenshot retained on failure.
 *
 * @module playwright.config
 */
import { defineConfig, devices } from '@playwright/test';
import { resolveEnv } from './src/config/env';

const env = resolveEnv();

/** Shared browser session artifact written by the `setup` project. */
export const STORAGE_STATE = '.auth/admin.json';

/** Session artifact of the `delivery-on-documents-auth` bootstrap (kept apart from the shared one). */
export const DELIVERY_STORAGE_STATE = '.auth/delivery-admin.json';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    // #3365 - a run that executed NOTHING must not report success. Opt-in via
    // E2E_REQUIRE_EXECUTED; see the reporter's own header for why it is not
    // always on and why it does not police the skip ratio.
    ['./src/reporters/require-executed.reporter.ts'],
  ],
  // Backstop, not the primary bound. Specs here chain several individually
  // bounded waits — job pollers (120 s), order ingestion (180 s), regulatory
  // clearance (300 s) — and a 90 s ceiling sat BELOW those budgets, so a test
  // that legitimately used its own allowance was aborted with a bare "Test
  // timeout exceeded" instead of the poller's diagnostic. Some (e.g. the
  // two-order customer-reuse case, which spends 2 x 240 s) could never pass at
  // all. Responsiveness does not depend on this value: every UI wait is capped
  // by `expect.timeout` / `actionTimeout` below, and every backend wait carries
  // its own `timeoutMs`, so a broken test still fails at the responsible step.
  timeout: 600_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: env.webUrl,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
      retries: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'smoke',
      testMatch: /smoke\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Mutating project — never retried (a retry would double-mutate).
      name: 'golden-path',
      testMatch: /golden-path\/operator-setup\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Attended S0-S9 run. `retries: 0` — the flow mutates external systems, so
      // a silent retry would double-buy / double-issue. Run headed via
      // `--project=full-flow --headed`.
      name: 'full-flow',
      // One segment per file (`01-s0-…` … `16-…`), run in sorted path order by
      // the global `workers: 1` / `fullyParallel: false`. The numeric prefix —
      // not the S-number — is the running order: the purchase PAUSE sits
      // between S4 and S5, and the #1574 extensions follow S9.
      testMatch: /golden-path\/full-flow\/.*\.spec\.ts/,
      retries: 0,
      // The attended flow waits on worker jobs (up to 300 s), manual dashboard
      // checkpoints and the purchase pause — up to 2 hours PER purchase platform
      // (the `06-purchase-pause.spec.ts` segment), so a dual-purchase run can legitimately
      // sit for 4+ hours inside one test. No per-test timeout can bound that
      // without contradicting the checkpoint budgets, so the project runs
      // unbounded (attended semantics): every wait inside the test is itself
      // bounded — pollers, job waits, and each manualCheckpoint's timeoutMs —
      // so a hung run still fails at the responsible checkpoint, not silently.
      timeout: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Real signed inbound-webhook receiver path (#1512) — independent of the
      // golden-path/full-flow projects. Depends only on `setup` for the admin
      // storageState (the spec rotates the connection's webhook secret and fires
      // a signed delivery via the node API client). `retries: 0` — a retry would
      // rotate the secret again and enqueue a second downstream job.
      name: 'webhooks',
      testMatch: /webhooks\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // WooCommerce parity (#1571) — mutating (seeds WC-native orders,
      // rotates the WC webhook secret, may create+disable a throwaway
      // connection in the config-validation checks). Serial within the
      // project (`workers: 1` global default already enforces this) so the
      // order-destination tests' customer/address-reuse assumptions about
      // per-test ordering hold.
      name: 'woocommerce-parity',
      testMatch: /woocommerce-parity\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Order-lifecycle + inventory-resilience suite (#1574) — independent of
      // the golden-path/full-flow/webhooks projects. `retries: 0`: the
      // propagation spec mutates real PrestaShop stock (restored in
      // `afterAll`) and the pruning spec is destructive/irreversible by
      // design (opt-in via E2E_ALLOW_DESTRUCTIVE_PRUNE) — a silent retry
      // would double-mutate or attempt to re-delete an already-gone variant.
      name: 'lifecycle',
      testMatch: /lifecycle\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Subiekt GT: models as product variants, and images that load (#3365).
      // Opt-in via E2E_TEST_SUBIEKT, because the dependency is a live Subiekt
      // GT on Windows behind a hand-deployed bridge that no CI runner has -
      // the specs skip cleanly without it. `retries: 0`: the suite triggers a
      // real catalogue sweep, and a silent retry would run a second one over a
      // stack that is still draining the first.
      name: 'subiekt',
      testMatch: /subiekt\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Interface language (#3859): measures that controls still fit their
      // text in Polish and in the dev-only pseudo-language. Read-only, so
      // a retry is harmless.
      name: 'i18n',
      testMatch: /i18n\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      name: 'release-center',
      testMatch: /release-center\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Access-control coverage — independent of golden-path/full-flow. Depends
      // only on `setup` for the admin storageState the UI-reflection spec's
      // admin-session assertions consume; the viewer/guest browser cases build
      // their own fresh contexts. `retries: 1` is safe — every run provisions a
      // fresh, uniquely-named viewer (no double-mutation of shared state).
      name: 'access-control',
      testMatch: /access-control\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // UI cleanup from the 15.12 brainstorm: Start shows only what is broken,
      // four first steps on a fresh install and a Help card; orders lead with
      // products and colour the total by payment; products show stock as a
      // coloured number and a movable SKU. READ-ONLY: every edge state is a
      // patched API response, so a retry is harmless.
      name: 'ui-cleanup',
      testMatch: /tests\/ui-cleanup\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Sidebar and Start page (#4555). Touches only this browser's own
      // localStorage, so a retry is harmless.
      name: 'navigation',
      testMatch: /navigation\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Furgonetka broker against its live sandbox (#4502). `retries: 0`: every
      // case buys or cancels a real sandbox label.
      name: 'furgonetka',
      // Anchored on `tests/`: a checkout whose own path contains `furgonetka/`
      // would otherwise match every spec in the suite.
      testMatch: /tests\/furgonetka\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE, screenshot: 'on' },
    },
    {
      // Which delivery method a Shoper parcel carries, per carrier. `retries: 0`:
      // every case creates a Shoper order and buys a real sandbox label.
      name: 'shoper-parcels',
      testMatch: /tests\/shoper-parcels\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Unattended InPost shipping coverage (#1572) — independent of the
      // golden-path/full-flow projects. `retries: 0`: each spec dispatches a
      // real ShipX label/cancel/protocol call, and a silent retry would
      // double-dispatch against the shared sandbox order.
      name: 'shipping',
      testMatch: /shipping\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // DHL Parcel Polska against the live DHL24 sandbox (#4512). Opt-in: skips
      // without DHL_SANDBOX_* env. `retries: 0` - every case books, renders or
      // deletes a real sandbox shipment, so a retry would book a second one.
      name: 'dhl',
      testMatch: /dhl\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // KSeF legal completeness (#1578, DEF-01..39). Runs against KSeF TEST on
      // a cloned stack. `retries: 0`: every scenario issues or corrects a real
      // document, and a silent retry would issue a second one. `screenshot:
      // 'on'` plus the named `shot()` captures give a reviewer every state.
      name: 'ksef-legal',
      testMatch: /ksef-legal\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE, screenshot: 'on' },
    },
    {
      // Invoicing suite (#1573) — inFakt provider run, payment marking (both
      // directions), bulk issue/resend/e-mail, KOR corrections, FA(3) field
      // parity + rebuilt preview, and Transfer bank accounts. Fully unattended:
      // orders are synthesized directly against PrestaShop's webservice (no
      // marketplace purchase, no manual pause). `retries: 0` — every scenario
      // mutates (issues/corrects/marks invoices, synthesizes orders), and a
      // silent retry would double-issue or double-correct.
      name: 'invoicing',
      testMatch: /invoicing\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Orders list/detail UI coverage (#2148). Strictly READ-ONLY today — every
      // spec narrows with URL params that cannot match and asserts on copy and URL
      // state, so `retries: 1` is safe: a retry re-reads, it cannot re-apply an
      // effect. This project matches every `orders/*.spec.ts`, so a future spec
      // that mutates (dispatch, status change, …) must NOT be dropped in here
      // unmodified — give it its own project with `retries: 0`, matching the
      // `invoicing` project's precedent above.
      name: 'orders',
      testMatch: /orders\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Catalog and orders cleanup (#4566, epic #4556): list toolbar, Views
      // menu, personal field layout, products Filters panel and publish rule,
      // bundles list, product peek and page, orders status popover and views,
      // the Help page and the sandbox-free connection chip. MUTATING: seeds a
      // sandbox marketplace connection, an offer mapping and two orders in
      // Postgres (`support/catalog-cleanup-seed.ts`) and makes one product a
      // bundle through the API, all removed again in `afterAll`/`finally`.
      // `retries: 0`: a retry would re-seed mid-assertion.
      name: 'catalog-cleanup',
      testMatch: /catalog-cleanup\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Sales-document settings/order/panel states, end to end against the
      // real mockup + backend (#2563 M10). Seeds its own fixed set of
      // connections/orders/routing directly in Postgres (the ONE exception to
      // this package's HTTP-only rule — see `src/support/sales-document-*-seed.ts`),
      // so `retries: 0`: a retry would re-seed mid-run and could read a row
      // the previous attempt half-wrote.
      name: 'sales-documents',
      testMatch: /sales-documents\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // OMS MVP order screens (G03 #3536, G05 #3546): mockup baselines plus
      // golden paths. MUTATING - the G05 specs seed orders in Postgres and
      // cancel or edit a located order - so `retries: 0`: a retry would act
      // on an order the first attempt already changed.
      name: 'oms-mvp',
      testMatch: /oms-mvp\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Returns and complaints end to end (#4624): the RMA v2 mockup baselines,
      // the pixel-parity spec (live screens against the repo-committed mockup,
      // 1% budget) and the per-platform specs that prove each cell of the
      // evidence matrix on real sandboxes. MUTATING - the platform specs create
      // orders, returns, refunds and invoice corrections - so `retries: 0`: a
      // retry would refund or correct twice.
      name: 'rma',
      testMatch: /tests\/rma\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE, viewport: { width: 1440, height: 900 } },
    },
    {
      // Order-ingestion behaviour asserted against a real source (#2277 — the
      // per-order currency). MUTATING: each spec synthesizes PrestaShop orders
      // through the webservice (customer, address, cart, order), so `retries: 0`
      // — a silent retry would create a second order and assert against the
      // wrong one. Deliberately NOT folded into `orders` above, whose
      // strictly-read-only contract that project's comment states; its regex
      // does not reach this directory.
      name: 'order-ingestion',
      testMatch: /order-ingestion\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Resolve-step latency + progress measurement for the bulk publish wizard.
      // Read-only and non-mutating: the whole OL API surface the wizard touches
      // is stubbed in-test (`page.route`), with only `categories/resolve-stream`
      // carrying simulated latency derived from the production Allegro fan-out
      // cost model. Needs no Allegro connection and no seeded catalogue, so it
      // runs on any stack. `retries: 1` is safe (nothing is mutated), and the
      // longest scenario deliberately crosses the SPA's 30 s request timeout to
      // measure the retry amplification behind it.
      name: 'perf',
      testMatch: /perf\/.*\.spec\.ts/,
      retries: 1,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Rich-text description coverage (#2201, ADR-046). The only place typing
      // into a ProseMirror surface, paste-time schema filtering, and sanitized
      // rendering can be asserted at all - none of the three is reachable under
      // jsdom or happy-dom.
      //
      // `retries: 0`, following the `invoicing` precedent: the last case CREATES
      // AN OFFER on the destination, and a retry would create a second one. The
      // other cases are read-mostly (a description draft at most) and would be
      // safe to retry, but retry granularity is per project, and silently
      // duplicating a live listing is the worse failure - so the whole project
      // takes the strict setting rather than the convenient one.
      name: 'rich-text',
      testMatch: /rich-text\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Price changes, a channel's price rules, purchase costs and the bell
      // (#3152): every state, desktop and phone, each with a named screenshot.
      // Seeds its own rows in Postgres (`E2E_DATABASE_URL`) and removes them.
      // Run it without a worker: the seeded channels have no credentials, so a
      // worker would only fail their jobs mid-test. `retries: 0`: it mutates.
      name: 'price-screens',
      testMatch: /price-screens\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: STORAGE_STATE,
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      // One price followed from PrestaShop to a live Allegro offer, recorded at
      // every hop (net vs gross). Creates a PS product and a real sandbox offer,
      // so `retries: 0`.
      name: 'pricing',
      testMatch: /pricing\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // OMS onboarding mockup baselines (#3458): the repo-committed mockup over
      // `file://`, so no stack, no auth and no `setup` dependency. Read-only.
      name: 'oms-onboarding-mockup',
      testMatch: /tests\/oms-onboarding\/mockup-baselines\.spec\.ts/,
      retries: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // The live OMS onboarding wizard (#3458). `live-step-1` is read-only
      // (only the connections list is rewritten in the browser); `live-walk`
      // turns packing on and off and creates a packer; `golden-path` buys on
      // Allegro and synthesizes a PrestaShop order. `retries: 0`: a retry
      // would buy or create a second time.
      name: 'oms-onboarding',
      testMatch: /tests\/oms-onboarding\/(live-step-1|live-walk|golden-path)\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Live Erli sandbox (#4456/#4493): publishes real offers and reads their
      // status back after Erli's ~20 min lag. Opt-in (`E2E_TEST_ERLI_LIVE`),
      // never retried - a retry would publish a second set of offers.
      name: 'erli-live',
      testMatch: /erli\/.*\.spec\.ts/,
      retries: 0,
      timeout: 60 * 60_000,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Category-blocker states in the bulk publish wizard (#2240). Every OL
      // route the wizard touches is stubbed in-test, so it needs no seeded
      // catalogue and no Allegro connection. `retries: 1` (nothing is mutated).
      name: 'wizard-blockers',
      testMatch: /wizard-blockers\/.*\.spec\.ts/,
      retries: 1,
      // No `setup` dependency and no shared storage state: the spec stubs the
      // session bootstrap along with every other route, so it needs only a
      // served web app. The states it pins are decided by resolve outcomes and
      // connection config - a real session would add a stack dependency without
      // making any assertion more truthful.
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Label-download failure-class mapping on the /shipments row accordion
      // (#2671). Every OL route the page touches is stubbed in-test, following
      // the `wizard-blockers` shape - no seeded stack, no shared auth artifact,
      // just a served web app. `retries: 1` (nothing is mutated; the download
      // call always fails by design).
      name: 'label-download-errors',
      testMatch: /label-download-errors\/.*\.spec\.ts/,
      retries: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Demo-prep rough edges (#4462): before/after screenshots of four screens on
      // a real stack (failed label, Products sync, unconfirmed receipt, storefront
      // URL). Self-configuring via E2E_RE_* env; E2E_RE_BASELINE=1 captures without
      // asserting (the `main` run). `retries: 0` - it asks ShipX for a label and
      // edits a connection (restored in `finally`).
      name: 'integration-rough-edges',
      testMatch: /integration-rough-edges\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Analytics mockup-parity: screenshots + content assertions comparing the
      // real, running /analytics page against the repo-committed mockup
      // (docs/plans/mockups/analytics-display-currency-picker.html), state by
      // state (#2482). MUTATING: synthesizes PrestaShop orders and, for the
      // currency-mismatch states, temporarily flips the system-wide reporting
      // currency (restored in `afterAll`) — never run this against a shared
      // stack another session is reading `/analytics` on. `retries: 0`: a
      // silent retry could re-flip the reporting currency mid-run.
      name: 'analytics',
      testMatch: /analytics\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // G11 product and analytics (#3591): variant pictures, cost price,
      // margin, work list, CSV export. MUTATING: sets and clears variant costs,
      // creates PrestaShop/WooCommerce orders and writes two seeds straight to
      // Postgres (see `src/support/g11/db.ts`). Reads its stand from the setup
      // file at `E2E_G11_SETUP`, logs in per role itself, so it needs neither
      // the `setup` project nor a shared storage state. `retries: 0`: a retry
      // would create a second order and move every delta the scenarios assert.
      // Runs alone with `--project=g11` or `--grep @g11`.
      name: 'g11',
      testMatch: /oms-mvp\/g11\/.*\.spec\.ts/,
      retries: 0,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      // G06 sales documents and buyer emails (#3556). Mutating: arms seeded
      // automation rules, edits a connection's `config.buyerEmails` and buys
      // labels, restoring what it changed in `finally` - so `retries: 0`, a
      // retry would re-dispatch. Screenshots land in `screenshots/g06/`.
      name: 'oms-mvp-g06',
      testMatch: /oms-mvp\/g06\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Pack bench + Assign Packing Work (#3342/#3343) — mockup parity for
      // both OMS staffing screens. MUTATING: seeds `fulfillment_works` rows
      // directly via Postgres (see `support/bench-seed.ts`'s header for why)
      // and provisions throwaway `packer` accounts through the real
      // register+approve flow. `retries: 0`: a silent retry would
      // re-provision a packer and re-seed mid-assertion.
      name: 'bench',
      testMatch: /bench\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // Own minimal auth bootstrap, NOT the shared `setup` project: that one also
      // runs the connection-topology preflight, which fails a near-empty stack
      // ("No active connection enables ProductMaster") - exactly the stack this
      // project is meant to run on, since it seeds its own connections.
      name: 'delivery-on-documents-auth',
      testMatch: /delivery-on-documents\/auth\.bootstrap\.ts/,
      retries: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Delivery line on sales documents (#3912, ADR-082): the Mappings tab, the
      // connection wizards, live eparagony receipts and visual parity with the
      // committed mockup. Seeds its own order-source connection and PL/CZ/HU
      // orders directly in Postgres (see `support/delivery-on-documents-seed.ts`).
      // `retries: 0`: the live spec registers real receipts on a fiscal device
      // sandbox, and a retry would register a second one.
      name: 'delivery-on-documents',
      testMatch: /delivery-on-documents\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['delivery-on-documents-auth'],
      use: { ...devices['Desktop Chrome'], storageState: DELIVERY_STORAGE_STATE },
    },
    {
      // Mailboxes (#4472): the Mailboxes page (add with a provider preset or
      // another server, test send, account-email pick, refused delete), the
      // connection's default mailbox card, and the per-connection sender in a
      // rule's send-email step. Saves a screenshot of every step into
      // `E2E_SHOTS_DIR` when set. MUTATING: adds mailboxes and changes the
      // Allegro default and one rule, all put back in `afterAll`. Needs an SMTP
      // catcher the api reaches as `mailpit:1025` (Mailpit). `retries: 0`.
      name: 'mailboxes',
      testMatch: /mailboxes\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      // 1440x900 matches the mockup's screenshots, so the two compare 1:1.
      use: {
        ...devices['Desktop Chrome'],
        storageState: STORAGE_STATE,
        locale: 'pl-PL',
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      // Buyer data retention rules (#4289). MUTATING: the first test turns the
      // GLOBAL setting on and the last one switches it off again, so run it on a
      // stack you control with the setting off. `E2E_DATABASE_URL` must point at
      // the stack's Postgres (connection cleanup goes through it). `retries: 0`:
      // a retry would start from a setting the failed run left switched on.
      name: 'buyer-data',
      testMatch: /buyer-data\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    // Amazon (#4262, layer 1: fake SP-API). One project per SP-API region; the
    // specs read the region from the project name. MUTATING (creates Amazon
    // connections, enqueues jobs against the fake), `retries: 0`, one worker.
    // Needs the isolated stack in `amazon-stack/` and `E2E_DATABASE_URL`.
    {
      name: 'amazon-auth',
      testMatch: /amazon\/amazon-auth\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    ...(['eu', 'na', 'fe'] as const).map((region) => ({
      name: `amazon-${region}`,
      testMatch: /amazon\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['amazon-auth'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    })),
    {
      // G10 batched sales-document issuing (#3585, mockup M15). Mockup
      // baselines read the committed file; the live-state spec stubs the
      // screen's reads; the golden path seeds Postgres (the
      // `sales-document-*-seed.ts` exception) and runs a real batch through
      // the worker. MUTATING, so `retries: 0`: a retry would re-seed mid-run.
      // Scoped to `g10/` only - the sibling `oms-mvp/g03/` specs belong to
      // their own epic and are not adopted here.
      name: 'oms-mvp-g10',
      testMatch: /oms-mvp\/g10\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
    },
    {
      // One status word on orders and shipments (#4661, mockup in
      // docs/plans/mockups/order-shipment-status/). Seeds the mockup's orders
      // into `E2E_DATABASE_URL` and removes them again. `live.spec.ts` buys a
      // real sandbox label and runs only with `E2E_OSS_LIVE_ORDER_ID`.
      // MUTATING, `retries: 0`: a retry would re-seed mid-run.
      name: 'order-shipment-status',
      testMatch: /order-shipment-status\/.*\.spec\.ts/,
      retries: 0,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: STORAGE_STATE,
        locale: 'pl-PL',
        timezoneId: 'Europe/Warsaw',
        viewport: { width: 1440, height: 1000 },
      },
    },
  ],
});

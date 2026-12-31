/**
 * Worker Plugins
 *
 * Declares the integration plugins enabled by `apps/worker`. Composed by
 * `PluginRegistryModule.forRoot({ plugins: workerPlugins })` inside
 * `apps/worker/src/app.module.ts`.
 *
 * To enable a third-party plugin in the worker:
 *
 *   1. `pnpm add @third-party/openlinker-plugin-<name>` in `apps/worker`.
 *   2. Import its module here.
 *   3. Add it to the `workerPlugins` array below.
 *
 * `AiIntegrationModule` is registered here (#737) because the bulk-flow
 * `marketplace.offer.create` handler calls `ContentSuggestionService` for
 * per-job AI description generation. Without this, `AI_COMPLETION_PORT_TOKEN`
 * is unresolved in the worker's DI scope.
 *
 * `InpostIntegrationModule` is registered here (#772) so the worker can resolve
 * the InPost `ShippingProviderManager` adapter when executing the
 * `marketplace.shipment.statusSync` job for InPost connections. (The worker runs
 * no SchedulerService, so InPost's scheduler task registers but never fires
 * here — it is drained only by the api.)
 *
 * See `docs/architecture-overview.md` § *Adapter Registry (Code-Level)* for
 * the conceptual model.
 *
 * @module apps/worker/src
 */
import type { PluginEntry } from '@openlinker/core/integrations';
import { PrestashopIntegrationModule } from '@openlinker/integrations-prestashop';
import { AllegroIntegrationModule } from '@openlinker/integrations-allegro';
import { AiIntegrationModule } from '@openlinker/integrations-ai';
import { InpostIntegrationModule } from '@openlinker/integrations-inpost';
import { WooCommerceIntegrationModule } from '@openlinker/integrations-woocommerce';
import { DhlIntegrationModule } from '@openlinker/integrations-dhl-parcel';
import { DpdIntegrationModule } from '@openlinker/integrations-dpd-polska';
import { ErliIntegrationModule } from '@openlinker/integrations-erli';
import { KsefIntegrationModule } from '@openlinker/integrations-ksef';
import { SubiektIntegrationModule } from '@openlinker/integrations-subiekt';
import { SubiektIntegrationModule as SubiektNexoIntegrationModule } from '@openlinker/integrations-subiekt-nexo';
import { FakturowniaIntegrationModule } from '@openlinker/integrations-fakturownia';
import { InfaktIntegrationModule } from '@openlinker/integrations-infakt';
import { EparagonyIntegrationModule } from '@openlinker/integrations-eparagony';
import { ShoperIntegrationModule } from '@openlinker/integrations-shoper';
import { AmazonIntegrationModule } from '@openlinker/integrations-amazon';
import { ShopifyIntegrationModule } from '@openlinker/integrations-shopify';
import { FurgonetkaIntegrationModule } from '@openlinker/integrations-furgonetka';
import { VonHalskyIntegrationModule } from '@openlinker/integrations-inpost-vonhalsky';
import { FxIntegrationModule } from '@openlinker/integrations-fx';
import { OmsModule } from '@openlinker/oms';

export const workerPlugins: PluginEntry[] = [
  PrestashopIntegrationModule,
  AllegroIntegrationModule,
  AiIntegrationModule.register(),
  InpostIntegrationModule,
  WooCommerceIntegrationModule,
  // #965: resolve the DPD `ShippingProviderManager` adapter when the worker
  // runs `marketplace.shipment.statusSync` for DPD connections (tracking via
  // SOAP DPDInfoServices, ADR-022). Scheduler runs api-side; worker only drains.
  DpdIntegrationModule,
  DhlIntegrationModule,
  ErliIntegrationModule,
  KsefIntegrationModule,
  // #753: resolve the Subiekt GT 'Invoicing' capability when issuance is
  // driven from the worker (mirrors WooCommerce/InPost dual registration).
  // Subiekt GT and Subiekt nexo are two separate products with two separate
  // bridges and two separate wire contracts; each registers its own module.
  SubiektIntegrationModule,
  // Subiekt nexo (Sfera bridge) 'Invoicing' capability, resolved from the
  // worker for the same reason as the line above. NOT the same product as
  // Subiekt GT — must never share an identifier with it.
  SubiektNexoIntegrationModule,
  // #1281: resolve the Infakt 'Invoicing' capability when issuance/reconcile
  // jobs run from the worker (mirrors Subiekt/KSeF dual registration).
  InfaktIntegrationModule,
  // #4702: Fakturownia invoicing adapter (KSeF sent by Fakturownia).
  FakturowniaIntegrationModule,
  // #1908 / ADR-042: resolve the 'Fiscalization' capability when a fiscal
  // registration is driven from the worker (mirrors the invoicing adapters'
  // dual registration).
  EparagonyIntegrationModule,
  // #3639: Shoper shop platform, registered worker-side so its sync jobs
  // (catalogue, stock, orders, publish) and auth failure classifier run here.
  ShoperIntegrationModule,
  // #3741: Amazon SP-API, registered worker-side so its capability jobs
  // (orders, offers, catalogue, stock, returns) and its retry and auth-failure
  // classifiers run here.
  AmazonIntegrationModule,
  // #3974: Shopify, registered worker-side so its capability jobs (catalogue,
  // stock, orders, returns, publish) and its retry and auth-failure
  // classifiers run here.
  ShopifyIntegrationModule,
  // #4498: Furgonetka.pl shipping broker - OAuth connection with a rotating,
  // single-use refresh token (refreshed under a lock), tester and classifiers.
  // The shipping capability joins with its adapter.
  FurgonetkaIntegrationModule,
  // #4689: InPost Von Halsky marketplace, registered worker-side so its retry
  // and auth-failure classifiers run here. NOT the ShipX plugin above.
  VonHalskyIntegrationModule,
  // #2123: reference exchange-rate providers (NBP, ECB), registered into the
  // core currency registry at boot. Load-bearing here: order ingestion and the
  // FX retry / reconcile-sweep handlers are worker-side. NOT a plugin - no
  // manifest, no capability, no getCapabilityAdapter path.
  FxIntegrationModule,
  // #2405 / ADR-055: OpenLinker's own OMS, registered through the same seam as
  // any third-party plugin — no privileged path in core. Its manifest declares
  // `requiresCredentials: false`, which is what lets an operator create the
  // credential-less connection ADR-055 specifies; the row is created on enable
  // and is NEVER seeded by a migration, because a seeded row would enter every
  // existing install's authority candidate sets and flip previously-single
  // candidate selections to `ambiguous`. `.register()` (the shipped
  // `AiIntegrationModule` shape) keeps `OmsModule` a named class while handing
  // back the descriptor-backed DynamicModule.
  OmsModule.register(),
];

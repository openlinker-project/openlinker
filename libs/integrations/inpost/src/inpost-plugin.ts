/**
 * InPost Plugin Descriptor (#593)
 *
 * Framework-neutral `AdapterPlugin` for the InPost ShipX v1 integration. Holds
 * the static manifest, the config-shape validator side-registration, and the
 * per-connection `createCapabilityAdapter` factory (which resolves credentials
 * + builds the shipping adapter, then dispatches by capability name).
 *
 * InPost needs no plugin-specific NestJS providers (no repository, no
 * token-refresh service), so the host wires it via `createNestAdapterModule`
 * — see `inpost-integration.module.ts`.
 *
 * @module libs/integrations/inpost/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { createInpostShippingAdapter } from './application/inpost-adapter.factory';
import { InpostAuthFailureClassifierAdapter } from './infrastructure/adapters/inpost-auth-failure-classifier.adapter';
import { InpostRetryClassifierAdapter } from './infrastructure/adapters/inpost-retry-classifier.adapter';
import { InpostConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/inpost-connection-config-shape-validator.adapter';
import { InpostConnectionTesterAdapter } from './infrastructure/adapters/inpost-connection-tester.adapter';
import { InpostInboundWebhookDecoderAdapter } from './infrastructure/adapters/inpost-inbound-webhook-decoder.adapter';
import { InpostWebhookEventTranslatorAdapter } from './infrastructure/adapters/inpost-webhook-event-translator.adapter';
import { buildInpostSchedulerTasks } from './infrastructure/scheduler/inpost-scheduler-tasks';

/**
 * Static plugin manifest (#575). Exported as a top-level `const` so host-side
 * tooling can read `adapterKey` / `supportedCapabilities` / `version` without
 * instantiating the plugin. `createInpostPlugin().manifest` returns the same
 * reference, so static and runtime views can't drift.
 */
export const inpostAdapterManifest: AdapterMetadata = {
  adapterKey: 'inpost.shipx.v1',
  platformType: 'inpost',
  supportedCapabilities: ['ShippingProviderManager'],
  displayName: 'InPost ShipX v1',
  // InPost Buy links only these labels to its orders (#4739).
  labelCarrier: 'inpost',
  version: '1.0.0',
  isDefault: true,
  // Deliberately NO `defaultRateLimit` (#1810 Phase 5). PrestaShop's 60/4 — the
  // only manifest default in the repo — is calibrated for an operator's OWN shop
  // webserver (#1815), which is both the throughput bottleneck and busy serving
  // customers. ShipX is a carrier platform whose quota OL has no documented
  // figure for, and `requestsPerMinute` is minimum-interval spacing (capacity
  // ~1, no burst) — so a guessed 60 would put a hard 1 req/s ceiling on bulk
  // dispatch (N<=25, sequential, on the interactive request path) and on the
  // per-shipment status sweep, where today there is none. A real carrier-side
  // limit is still respected reactively via
  // the transport's `Retry-After` feedback, and an operator who hits one sets
  // `config.rateLimit` explicitly. Add a default here only with a documented
  // ShipX quota to calibrate it against.
};

/** Short brand label for domain-exception prefixes (manifest.displayName is too long). */
const INPOST_BRAND = 'InPost';

export function createInpostPlugin(): AdapterPlugin {
  return {
    manifest: inpostAdapterManifest,

    register(host: HostServices): void {
      host.connectionConfigShapeValidatorRegistry.register(
        inpostAdapterManifest.adapterKey,
        new InpostConnectionConfigShapeValidatorAdapter(INPOST_BRAND),
      );
      // No credentials-shape validator: the `{ apiToken }` shape is enforced
      // at adapter construction time by the factory (deeper than this boundary).

      // #771 — connection-test probe. Makes `POST /connections/:id/test`
      // meaningful for InPost (it 400s without a registered tester): a cheap
      // authenticated `GET /v1/points` probe validates the stored token.
      host.connectionTesterRegistry.register(
        inpostAdapterManifest.adapterKey,
        new InpostConnectionTesterAdapter(host.http),
      );

      // Auth-failure classifier (#819 / #1103): a non-retryable 401/403 from the
      // ShipX client flips the connection to `needs_reauth` on the SyncJobRunner
      // path (e.g. the shipment-status poll below).
      host.authFailureClassifierRegistry.register(
        inpostAdapterManifest.adapterKey,
        new InpostAuthFailureClassifierAdapter(),
      );

      // #3469 IMPORTANT-1 review — InPost registered no RetryClassifierPort
      // at all before this, so every InPost failure (including an ambiguous
      // write InpostHttpClient had already refused to retry internally) was
      // retryable by default at the job level.
      host.retryClassifierRegistry.register(
        inpostAdapterManifest.adapterKey,
        new InpostRetryClassifierAdapter(),
      );

      // #768 / ADR-021 — third-party-native webhook ingress. The decoder
      // (provider-keyed) authenticates + decodes InPost's `Shipment.Tracking`
      // webhook at the host ingress; the translator (adapterKey-keyed) maps the
      // decoded event onto the `shipment` inbound domain downstream.
      host.inboundWebhookDecoderRegistry.register(
        inpostAdapterManifest.platformType,
        new InpostInboundWebhookDecoderAdapter(),
      );
      host.webhookEventTranslatorRegistry.register(
        inpostAdapterManifest.adapterKey,
        new InpostWebhookEventTranslatorAdapter(),
      );

      // #772 — schedule the carrier-generic shipment-status poll (#838) for
      // InPost connections (webhook fallback). Drained only by the api's
      // SchedulerService; the worker registers it too (no SchedulerService
      // there) but never fires it.
      for (const task of buildInpostSchedulerTasks()) {
        host.schedulerTaskRegistry.register(task);
      }
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      const adapter = await createInpostShippingAdapter(
        connection,
        host.credentialsResolver,
        host.http.forConnection(connection),
      );
      return dispatchCapability<T>(
        capability,
        { ShippingProviderManager: () => adapter },
        INPOST_BRAND,
      );
    },
  };
}

/**
 * DPD Polska Plugin Descriptor (#593)
 *
 * Framework-neutral `AdapterPlugin` for the DPD Polska DPDServices REST
 * integration. Holds the static manifest, the config-shape validator
 * side-registration, and the per-connection `createCapabilityAdapter` factory
 * (which resolves credentials + builds the shipping adapter, then dispatches by
 * capability name).
 *
 * DPD needs no plugin-specific NestJS providers (no repository, no token
 * refresh), so the host wires it via `createNestAdapterModule` — see
 * `dpd-integration.module.ts`.
 *
 * @module libs/integrations/dpd-polska/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { createDpdShippingAdapter } from './application/dpd-adapter.factory';
import { DpdAuthFailureClassifierAdapter } from './infrastructure/adapters/dpd-auth-failure-classifier.adapter';
import { DpdConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/dpd-connection-config-shape-validator.adapter';
import { DpdConnectionTesterAdapter } from './infrastructure/adapters/dpd-connection-tester.adapter';
import { buildDpdSchedulerTasks } from './infrastructure/scheduler/dpd-scheduler-tasks';

/**
 * Static plugin manifest (#575). Exported as a top-level `const` so host-side
 * tooling can read `adapterKey` / `supportedCapabilities` / `version` without
 * instantiating the plugin. `createDpdPlugin().manifest` returns the same
 * reference, so static and runtime views can't drift.
 */
export const dpdAdapterManifest: AdapterMetadata = {
  adapterKey: 'dpd.polska.rest.v1',
  platformType: 'dpd',
  supportedCapabilities: ['ShippingProviderManager'],
  displayName: 'DPD Polska REST v1',
  labelCarrier: 'dpd',
  version: '1.0.0',
  isDefault: true,
  // No `defaultRateLimit` (#1810 §1). PrestaShop is the ONLY adapter that ships
  // one, and deliberately so: a manifest default is for merchant-hosted
  // platforms, where the remote is the operator's own often-shared-hosting box
  // (the #1772 incident). DPD Polska is a national carrier's API — third-party
  // infrastructure with no limit we can cite. WooCommerce, InPost, Allegro and
  // Erli all declare none for the same reason; an earlier revision of this file
  // claimed the opposite and was wrong.
  //
  // Carrier-specific reason to leave this unset for now: both clients arm a 30 s
  // `REQUEST_TIMEOUT_MS` (the tester 10 s) BEFORE the transport's queue wait, and
  // the transport does not thread `init.signal` into the limiter — so a cap tight
  // enough to queue past that budget aborts pre-flight, and `fetchOnce`'s catch
  // reports that as a network error. On the non-idempotent `generatePackagesNumbers`
  // create that is the terminal "may have reached DPD" branch, for a request that
  // never left the process. Fixing that is a shared-transport change (bounding the
  // queue wait by the caller's signal + a never-transmitted discriminator), not a
  // DPD one; until it lands, a cap here must be a deliberate operator choice via
  // `config.rateLimit`, never an adapter default.
};

/** Short brand label for the config-validator's error prefix. */
const DPD_BRAND = 'DPD Polska';

export function createDpdPlugin(): AdapterPlugin {
  return {
    manifest: dpdAdapterManifest,

    register(host: HostServices): void {
      host.connectionConfigShapeValidatorRegistry.register(
        dpdAdapterManifest.adapterKey,
        new DpdConnectionConfigShapeValidatorAdapter(DPD_BRAND),
      );
      // No credentials-shape validator: the `{ login, password }` shape is
      // enforced at adapter construction time by the factory.

      // Connection tester (#1732): a cheap auth-only probe so the connection
      // detail "Test connection" action verifies stored credentials instead of
      // reporting "not supported".
      host.connectionTesterRegistry.register(
        dpdAdapterManifest.adapterKey,
        new DpdConnectionTesterAdapter(host.http),
      );

      // Auth-failure classifier (#819 / #1103): a non-retryable 401/403 from
      // either DPD client flips the connection to `needs_reauth` on the
      // SyncJobRunner path (e.g. the shipment-status poll below).
      host.authFailureClassifierRegistry.register(
        dpdAdapterManifest.adapterKey,
        new DpdAuthFailureClassifierAdapter(),
      );

      // Shipment-status poll (#965, ADR-022) — the only DPD tracking path
      // (no DPD webhook). Env-gated; takes effect worker-side via the scheduler.
      for (const task of buildDpdSchedulerTasks()) {
        host.schedulerTaskRegistry.register(task);
      }
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      const adapter = await createDpdShippingAdapter(
        connection,
        host.credentialsResolver,
        // No manifest default is passed — DPD declares none (see the manifest
        // note above), so the policy is the operator's `config.rateLimit`.
        host.http.forConnection(connection),
      );
      return dispatchCapability<T>(capability, { ShippingProviderManager: () => adapter }, DPD_BRAND);
    },
  };
}

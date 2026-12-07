/**
 * Furgonetka Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for the Furgonetka.pl REST API, a shipping
 * broker with many carriers behind one account and one balance. This is the
 * connection foundation (#4498): OAuth completion, the token refresh runtime,
 * the connection tester, config + credentials shape validators, and the retry
 * and auth-failure classifiers. `supportedCapabilities` is empty until the
 * shipping adapter lands: a capability name enters the manifest together with
 * the adapter that delivers it (the #980 rule), and the dispatch table below
 * is the seam it plugs into.
 *
 * No manifest `defaultRateLimit`: Furgonetka documents no limit and the
 * sandbox showed no 429 at ~80 req/s, so a guessed figure would only slow bulk
 * dispatch. A 429 is honoured through the retry classifier's deferral, and an
 * operator who meets one can set `config.rateLimit`.
 *
 * Furgonetka documents no session revoke endpoint, so no archive hook is
 * registered (see the README on the 20-session cap).
 *
 * @module libs/integrations/furgonetka/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';

import { FURGONETKA_ADAPTER_KEY, FURGONETKA_BRAND, FURGONETKA_PLATFORM_TYPE } from './furgonetka.constants';
import type { FurgonetkaClientRuntime } from './infrastructure/http/furgonetka-client.builder';
import { FurgonetkaAuthFailureClassifierAdapter } from './infrastructure/adapters/furgonetka-auth-failure-classifier.adapter';
import { FurgonetkaConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/furgonetka-connection-config-shape-validator.adapter';
import { FurgonetkaConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/furgonetka-connection-credentials-shape-validator.adapter';
import { FurgonetkaConnectionTesterAdapter } from './infrastructure/adapters/furgonetka-connection-tester.adapter';
import { FurgonetkaOAuthCompletionAdapter } from './infrastructure/adapters/furgonetka-oauth-completion.adapter';
import { FurgonetkaRetryClassifierAdapter } from './infrastructure/adapters/furgonetka-retry-classifier.adapter';

/** Static plugin manifest (#575); `createFurgonetkaPlugin().manifest` returns this same reference. */
export const furgonetkaAdapterManifest: AdapterMetadata = {
  adapterKey: FURGONETKA_ADAPTER_KEY,
  platformType: FURGONETKA_PLATFORM_TYPE,
  supportedCapabilities: [],
  displayName: 'Furgonetka.pl',
  version: '1.0.0',
  isDefault: true,
};

export interface CreateFurgonetkaPluginDeps {
  /** The lock and credentials writer a token refresh needs; supplied by `FurgonetkaIntegrationModule`. */
  readonly runtime?: FurgonetkaClientRuntime;
}

export function createFurgonetkaPlugin(deps: CreateFurgonetkaPluginDeps = {}): AdapterPlugin {
  const runtime: FurgonetkaClientRuntime = deps.runtime ?? {};
  return {
    manifest: furgonetkaAdapterManifest,

    register(host: HostServices): void {
      host.connectionTesterRegistry.register(
        FURGONETKA_ADAPTER_KEY,
        new FurgonetkaConnectionTesterAdapter(host.http, runtime),
      );
      host.connectionConfigShapeValidatorRegistry.register(
        FURGONETKA_ADAPTER_KEY,
        new FurgonetkaConnectionConfigShapeValidatorAdapter(FURGONETKA_BRAND),
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        FURGONETKA_ADAPTER_KEY,
        new FurgonetkaConnectionCredentialsShapeValidatorAdapter(FURGONETKA_BRAND),
      );
      host.retryClassifierRegistry.register(FURGONETKA_ADAPTER_KEY, new FurgonetkaRetryClassifierAdapter());
      host.authFailureClassifierRegistry.register(
        FURGONETKA_ADAPTER_KEY,
        new FurgonetkaAuthFailureClassifierAdapter(),
      );
      host.oauthCompletionRegistry.register(FURGONETKA_ADAPTER_KEY, new FurgonetkaOAuthCompletionAdapter());
    },

    createCapabilityAdapter<T>(_connection: Connection, capability: string, _host: HostServices): Promise<T> {
      // The shipping adapter adds `ShippingProviderManager` here, building its
      // client with `buildFurgonetkaClient(connection, host.credentialsResolver,
      // host.http.forConnection(connection), runtime)`.
      try {
        return dispatchCapability<Promise<T>>(capability, {}, FURGONETKA_BRAND);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}

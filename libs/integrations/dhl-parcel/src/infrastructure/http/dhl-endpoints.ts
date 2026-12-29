/**
 * DHL24 WebAPI v2 Endpoints
 *
 * DHL uses the same URL as both the service endpoint and the SOAP target
 * namespace, and a namespace from the other environment fails with
 * "Procedure 'X' not present". Both are therefore read from this one map,
 * keyed by the connection's single `environment` value: there is no way to
 * build a request that mixes the two.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/http
 */
import type { DhlEnvironment } from '../../domain/types/dhl-config.types';

const DHL_ENDPOINTS: Readonly<Record<DhlEnvironment, string>> = {
  sandbox: 'https://sandbox.dhl24.com.pl/webapi2/provider/service.html?ws=1',
  production: 'https://dhl24.com.pl/webapi2/provider/service.html?ws=1',
};

/** Endpoint URL and SOAP namespace for an environment - always the same string. */
export function getDhlEndpoint(environment: DhlEnvironment): { url: string; namespace: string } {
  const url = DHL_ENDPOINTS[environment];
  return { url, namespace: url };
}

/**
 * DHL Parcel Polska Adapter Factory
 *
 * Builds a per-connection `DhlShippingAdapter`: reads and defensively checks
 * the connection config, resolves the API key pair through the host
 * `CredentialsResolverPort`, and wires the SOAP client onto the
 * connection-bound transport. Config SHAPE is enforced earlier by the
 * config-shape validator; these checks are the runtime safety net.
 *
 * @module libs/integrations/dhl-parcel/src/application
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';
import { DhlConfigException } from '../domain/exceptions/dhl-config.exception';
import {
  DhlEnvironmentValues,
  DhlLabelTypeValues,
  type DhlConnectionConfig,
  type DhlEnvironment,
  type DhlLabelType,
} from '../domain/types/dhl-config.types';
import type { DhlCredentials } from '../domain/types/dhl-credentials.types';
import { DhlShippingAdapter } from '../infrastructure/adapters/dhl-shipping.adapter';
import { DhlSoapClient } from '../infrastructure/http/dhl-soap-client';

export async function createDhlShippingAdapter(
  connection: Connection,
  credentialsResolver: CredentialsResolverPort,
  fetchImpl: FetchLike,
): Promise<DhlShippingAdapter> {
  const config = extractConfig(connection);
  const credentials = await resolveCredentials(connection, credentialsResolver);
  return new DhlShippingAdapter(
    new DhlSoapClient(config.environment, credentials, undefined, fetchImpl),
    config,
  );
}

function extractConfig(connection: Connection): DhlConnectionConfig {
  const raw = (connection.config ?? {}) as Record<string, unknown>;
  const { environment, accountNumber, senderAddress, labelType } = raw;

  if (typeof environment !== 'string' || !DhlEnvironmentValues.includes(environment as DhlEnvironment)) {
    throw new DhlConfigException(`Connection ${connection.id} has an invalid or missing DHL environment`, connection.id);
  }
  if (typeof accountNumber !== 'string' || !/^\d{7}$/.test(accountNumber)) {
    throw new DhlConfigException(
      `Connection ${connection.id} has an invalid or missing accountNumber (7-digit DHL SAP number)`,
      connection.id,
    );
  }
  if (typeof senderAddress !== 'object' || senderAddress === null) {
    throw new DhlConfigException(`Connection ${connection.id} is missing senderAddress`, connection.id);
  }
  if (labelType !== undefined && !DhlLabelTypeValues.includes(labelType as DhlLabelType)) {
    throw new DhlConfigException(`Connection ${connection.id} has an unsupported labelType`, connection.id);
  }

  return {
    environment: environment as DhlEnvironment,
    accountNumber,
    senderAddress: senderAddress as DhlConnectionConfig['senderAddress'],
    labelType: labelType as DhlLabelType | undefined,
  };
}

async function resolveCredentials(
  connection: Connection,
  credentialsResolver: CredentialsResolverPort,
): Promise<DhlCredentials> {
  if (!connection.credentialsRef) {
    throw new DhlConfigException(`Connection ${connection.id} has no credentialsRef`, connection.id);
  }
  const credentials = await credentialsResolver.get<DhlCredentials>(connection.credentialsRef);
  if (!credentials?.username || !credentials?.password) {
    throw new DhlConfigException(`Connection ${connection.id} credentials are missing username/password`, connection.id);
  }
  return { username: credentials.username, password: credentials.password };
}

/**
 * DHL Parcel Polska Connection Tester Adapter
 *
 * Implements `ConnectionTesterPort` in two steps:
 *  1. `getVersion` - takes no credentials, so it proves only that the
 *     environment's endpoint answers.
 *  2. `getPostalCodeServices` - a side-effect-free read BEHIND the auth
 *     boundary, so a wrong key name or password surfaces as fault 100
 *     ("unauthorized") instead of a green test followed by a failed label.
 *  3. `getPrice` - a read-only quote billed to `config.accountNumber`. Steps
 *     1-2 never look at the customer number, so a foreign one passed green
 *     and failed at the first label; DHL answers fault 128 for a number not
 *     assigned to this key, which is reported as a missing permission (#4459).
 *     Skipped when no customer number is configured.
 *
 * Contract services (COD, Saturday delivery...) cannot be checked: `getPrice`
 * quotes even a product the account does not have, so they are `unchecked`.
 *
 * Never throws: every failure becomes a UI-safe `ConnectionTestResult`. The
 * messages are built from DHL's fault text and the HTTP status only, never
 * from the request, which carries the credentials.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters
 * @implements {ConnectionTesterPort}
 */
import {
  buildPermissionReport,
  selectRequiredPermissions,
  withPermissionReport,
  type ConnectionTesterPort,
  type ConnectionTestOutcome,
  type ConnectionTestResult,
  type CredentialsResolverPort,
  type RequiredPermission,
  type UncheckedPermission,
} from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { DhlNetworkException } from '../../domain/exceptions/dhl-network.exception';
import { DhlSoapFaultException } from '../../domain/exceptions/dhl-soap-fault.exception';
import { DhlUnauthorizedException } from '../../domain/exceptions/dhl-unauthorized.exception';
import {
  DhlEnvironmentValues,
  type DhlConnectionConfig,
  type DhlSenderContact,
} from '../../domain/types/dhl-config.types';
import type { DhlCredentials } from '../../domain/types/dhl-credentials.types';
import { DHL_FAULT_CODE, DHL_PRODUCT } from '../../domain/types/dhl-soap.types';
import { DhlSoapClient } from '../http/dhl-soap-client';
import { el, escapeXml, wrap } from '../http/dhl-xml';
import { toDhlPostcode } from '../mappers/dhl-shipment.mapper';
import { warsawDate } from '../time/warsaw-time';

/** Any valid Polish postcode works for the auth probe; used when the config has none. */
const FALLBACK_POSTCODE = '00001';

/**
 * What DHL must grant this key. Shipments are billed to the customer number
 * ("Nr klienta" in the DHL24 panel), so a number not assigned to the key
 * refuses every label.
 */
export const DHL_REQUIRED_PERMISSIONS: readonly RequiredPermission[] = [
  { code: 'customer-number', label: 'Numer klienta', access: 'write', capabilities: ['ShippingProviderManager'] },
];

const DHL_UNCHECKED_PERMISSIONS: readonly UncheckedPermission[] = [{ kind: 'contract-services' }];

/** A fixed domestic receiver for the quote; the price itself is never read. */
const PRICE_RECEIVER: DhlSenderContact = {
  name: 'OpenLinker',
  street: 'Rynek Glowny',
  houseNumber: '1',
  city: 'Krakow',
  postalCode: '30001',
  phone: '',
};

export class DhlConnectionTesterAdapter implements ConnectionTesterPort {
  constructor(
    private readonly http: HttpTransportFactoryPort,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  async test(
    connection: Connection,
    credentialsResolver: CredentialsResolverPort,
  ): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    const config = (connection.config ?? {}) as Partial<DhlConnectionConfig>;
    const environment = config.environment;
    if (typeof environment !== 'string' || !DhlEnvironmentValues.includes(environment)) {
      return this.fail('Connection is missing a valid DHL environment', startedAt, 'misconfigured');
    }
    if (!connection.credentialsRef) {
      return this.fail('Connection has no stored credentials', startedAt, 'misconfigured');
    }

    try {
      const credentials = await credentialsResolver.get<DhlCredentials>(connection.credentialsRef);
      if (!credentials?.username || !credentials?.password) {
        return this.fail('Stored credentials are missing username/password', startedAt, 'misconfigured');
      }
      const client = new DhlSoapClient(
        environment,
        { username: credentials.username, password: credentials.password },
        { maxRetries: 0 },
        this.http.forConnection(connection),
      );

      await client.call('getVersion', '', { auth: 'none', idempotent: true });
      const postcode = config.senderAddress?.postalCode
        ? toDhlPostcode(config.senderAddress.postalCode)
        : FALLBACK_POSTCODE;
      await client.call(
        'getPostalCodeServices',
        el('postCode', postcode) + el('pickupDate', warsawDate(this.now())),
        { idempotent: true },
      );
      const passed = (): ConnectionTestResult => ({
        success: true,
        message: 'OK',
        latencyMs: Date.now() - startedAt,
        outcome: 'ok',
      });

      const accountNumber = config.accountNumber;
      const applicable = selectRequiredPermissions(DHL_REQUIRED_PERMISSIONS, connection.enabledCapabilities);
      if (!accountNumber || !config.senderAddress || applicable.length === 0) {
        return passed();
      }
      const granted = await this.customerNumberGranted(client, accountNumber, config.senderAddress);
      const report = buildPermissionReport(
        DHL_REQUIRED_PERMISSIONS,
        connection.enabledCapabilities,
        () => granted,
        DHL_UNCHECKED_PERMISSIONS,
      );
      const result = withPermissionReport(passed(), report);
      return granted
        ? result
        : {
            ...result,
            message: `${result.message}. DHL refused customer number ${accountNumber} for this API key (fault 128)`,
          };
    } catch (error) {
      if (error instanceof DhlUnauthorizedException) {
        return this.fail(
          'DHL rejected the credentials - check the API key name (case-sensitive) and password',
          startedAt,
          'unauthorized',
        );
      }
      if (error instanceof DhlNetworkException) {
        return this.fail(`DHL could not be reached: ${error.message}`, startedAt, 'unreachable');
      }
      return this.fail(error instanceof Error ? error.message : 'DHL probe failed', startedAt);
    }
  }

  /** False only for fault 128; every other failure propagates and fails the test as before. */
  private async customerNumberGranted(
    client: DhlSoapClient,
    accountNumber: string,
    sender: DhlSenderContact,
  ): Promise<boolean> {
    try {
      await client.call('getPrice', buildGetPriceBody(accountNumber, sender), { idempotent: true });
      return true;
    } catch (error) {
      if (
        error instanceof DhlSoapFaultException &&
        error.faultCode === DHL_FAULT_CODE.UnauthorizedCustomerNumber
      ) {
        return false;
      }
      throw error;
    }
  }

  private fail(message: string, startedAt: number, outcome?: ConnectionTestOutcome): ConnectionTestResult {
    return { success: false, message, latencyMs: Date.now() - startedAt, outcome };
  }
}

function priceAddressXml(tag: 'shipper' | 'receiver', address: DhlSenderContact): string {
  return wrap(
    tag,
    el('country', 'PL') +
      el('name', address.company || address.name) +
      el('postalCode', toDhlPostcode(address.postalCode)) +
      el('city', address.city) +
      el('street', address.street) +
      el('houseNumber', address.houseNumber) +
      // Always present: the sandbox answers HTTP 500 CException when it is omitted.
      wrap('apartmentNumber', escapeXml(address.apartmentNumber ?? '')),
  );
}

/** The `<shipment>` body of a read-only `getPrice` quote for one small AH parcel. */
export function buildGetPriceBody(accountNumber: string, sender: DhlSenderContact): string {
  return wrap(
    'shipment',
    wrap('payment', el('accountNumber', accountNumber) + el('payerType', 'SHIPPER')) +
      priceAddressXml('shipper', sender) +
      priceAddressXml('receiver', PRICE_RECEIVER) +
      wrap('service', el('product', DHL_PRODUCT.Courier)) +
      wrap(
        'pieceList',
        wrap(
          'item',
          el('type', 'PACKAGE') +
            el('width', 20) +
            el('height', 15) +
            el('length', 30) +
            el('weight', 1) +
            el('quantity', 1) +
            el('nonStandard', false),
        ),
      ),
  );
}

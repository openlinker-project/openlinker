/**
 * DPD PackageObjServices SOAP Client (#831)
 *
 * Native-`fetch` SOAP transport for the courier-pickup operations of
 * DPDPackageObjServices (`getCourierOrderAvailabilityV1`,
 * `packagesPickupCallV4`), the same hand-built-envelope + `fast-xml-parser`
 * shape as `DpdInfoSoapClient`. Auth is `authDataV1 { login, masterFid,
 * password }` in the body, so the body is never logged.
 *
 * Retry asymmetry, as in the REST client: the availability read retries
 * transient failures; the pickup call never does, because DPD accepts no
 * client reference and a resent INSERT could book a second courier. A lost
 * answer to a write surfaces as `DpdNetworkException` (core keeps the pickup
 * `failed`: in doubt, never shown as a refusal).
 *
 * Nothing here has been run against the DPD demo host; envelope and response
 * shapes follow the public WSDL/XSD only.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/http
 */
import { XMLParser } from 'fast-xml-parser';
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';
import type { FetchLike } from '@openlinker/shared/http';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';
import { DpdNetworkException } from '../../domain/exceptions/dpd-network.exception';
import { DpdUnauthorizedException } from '../../domain/exceptions/dpd-unauthorized.exception';
import type {
  DpdCourierAvailabilityReturn,
  DpdPickupCallParams,
  DpdPickupCallReturn,
  DpdSenderPlace,
} from '../../domain/types/dpd-pickup.types';
import type { IDpdPackageSoapClient } from './dpd-package-soap-client.interface';

export interface DpdPackageSoapAuth {
  login: string;
  password: string;
  /** `authDataV1.masterFid` (xs:int), digits. */
  masterFid: string;
}

const SOAP_NS = 'http://dpdservices.dpd.com.pl/';
const REQUEST_TIMEOUT_MS = 30_000;
const READ_RETRIES = 3;
const READ_RETRY_DELAY_MS = 500;

class RetryableSoapError extends Error {}

type XmlValue = string | number | boolean | undefined | { [key: string]: XmlValue };

interface SoapParsed {
  // `Fault` or `{operation}Response`, keyed by element name.
  Envelope?: { Body?: Record<string, { return?: unknown; faultstring?: string } | undefined> };
}

export class DpdPackageSoapClient implements IDpdPackageSoapClient {
  private readonly logger = new Logger(DpdPackageSoapClient.name);
  private readonly parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: true,
    // Order numbers and postcodes are digit strings; keep them text.
    parseTagValue: false,
    trimValues: true,
    isArray: (name): boolean => name === 'ranges' || name === 'errorDetails',
  });

  /** `fetchImpl` is required so calls go through the connection-bound transport (#1810). */
  constructor(
    private readonly endpoint: string,
    private readonly auth: DpdPackageSoapAuth,
    private readonly fetchImpl: FetchLike,
    private readonly retryDelayMs: number = READ_RETRY_DELAY_MS,
  ) {}

  async getCourierOrderAvailability(place: DpdSenderPlace): Promise<DpdCourierAvailabilityReturn> {
    const envelope = this.envelope('getCourierOrderAvailabilityV1', { senderPlaceV1: { ...place } });
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.send('getCourierOrderAvailabilityV1', envelope)) as DpdCourierAvailabilityReturn;
      } catch (error) {
        if (!(error instanceof RetryableSoapError)) throw error;
        if (attempt >= READ_RETRIES) throw new DpdNetworkException(error.message, error);
        this.logger.warn(`DPD getCourierOrderAvailabilityV1 failed (attempt ${attempt + 1}); retrying`);
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** attempt));
      }
    }
  }

  async packagesPickupCall(params: DpdPickupCallParams): Promise<DpdPickupCallReturn> {
    const envelope = this.envelope('packagesPickupCallV4', { dpdPickupParamsV3: { ...params } });
    try {
      return (await this.send('packagesPickupCallV4', envelope)) as DpdPickupCallReturn;
    } catch (error) {
      if (error instanceof RetryableSoapError) {
        throw new DpdNetworkException(
          `DPD packagesPickupCallV4 ${params.operationType} outcome unknown (${error.message}); not resent`,
          error,
        );
      }
      throw error;
    }
  }

  /** One round-trip to the operation's `return` element. A SOAP fault may come on HTTP 200 or 500. */
  private async send(operation: string, envelope: string): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '' },
        body: envelope,
        signal: controller.signal,
      });
    } catch (error) {
      if (isRateLimitWaitError(error)) {
        throw error;
      }
      throw new RetryableSoapError(`DPD ${operation} network error: ${(error as Error).message}`);
    } finally {
      clearTimeout(timeout);
    }

    const text = await response.text();
    let parsed: SoapParsed | null;
    try {
      parsed = this.parser.parse(text) as SoapParsed;
    } catch {
      parsed = null;
    }

    const fault = parsed?.Envelope?.Body?.Fault;
    if (fault) {
      const faultstring = fault.faultstring ?? 'unknown SOAP fault';
      if (/denied|authoriz|authentic|login|password/i.test(faultstring)) {
        throw new DpdUnauthorizedException(`DPD ${operation} auth failed: ${faultstring}`);
      }
      throw new ShippingProviderRejectionException('dpd', 'pickup.refused', `DPD ${operation}: ${faultstring}`);
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new DpdUnauthorizedException(`DPD ${operation} returned ${response.status}`);
      }
      if (response.status === 429 || response.status >= 500) {
        throw new RetryableSoapError(`DPD ${operation} returned ${response.status}`);
      }
      throw new ShippingProviderRejectionException(
        'dpd',
        `api.http-${response.status}`,
        `DPD ${operation} returned ${response.status}`,
      );
    }
    const ret = parsed?.Envelope?.Body?.[`${operation}Response`]?.return;
    if (!ret || typeof ret !== 'object') {
      throw new DpdNetworkException(`DPD ${operation} returned an unreadable response body`);
    }
    return ret;
  }

  private envelope(operation: string, payload: Record<string, XmlValue>): string {
    const auth: Record<string, XmlValue> = {
      login: this.auth.login,
      masterFid: this.auth.masterFid,
      password: this.auth.password,
    };
    return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:dpd="${SOAP_NS}">
  <soapenv:Header/>
  <soapenv:Body>
    <dpd:${operation}>${toXml(payload)}<authDataV1>${toXml(auth)}</authDataV1></dpd:${operation}>
  </soapenv:Body>
</soapenv:Envelope>`;
  }
}

/** Unqualified child elements (XSD `elementFormDefault="unqualified"`), in key order; undefined is skipped. */
export function toXml(value: Record<string, XmlValue>): string {
  return Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .map(([key, v]) => `<${key}>${typeof v === 'object' ? toXml(v) : escapeXml(String(v))}</${key}>`)
    .join('');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

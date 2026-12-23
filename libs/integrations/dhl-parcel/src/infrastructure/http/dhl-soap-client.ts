/**
 * DHL24 WebAPI v2 SOAP Client
 *
 * Native-`fetch` transport for DHL24 WebAPI v2 (SOAP 1.1, document/literal).
 * Builds the envelope by hand, sets `SOAPAction: "<ns>#<method>"`, injects
 * `authData`, and parses the reply with `fast-xml-parser`.
 *
 * Decoding guards:
 *  - `parseTagValue: false` - shipment ids, SAP numbers and postcodes like
 *    `02495` are digit strings; numeric coercion would corrupt them.
 *  - `isArray('item')` - DHL wraps every list in `<item>`; a single entry
 *    would otherwise collapse to an object.
 *  - Faults arrive as HTTP 500 + `SOAP-ENV:Fault`, so the body is inspected
 *    for a fault before the HTTP status is trusted.
 *
 * The request body carries the credentials, so neither the body nor the
 * envelope is ever logged or put in an exception message - only method,
 * status and latency.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/http
 */
import { XMLParser } from 'fast-xml-parser';
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import type { FetchLike } from '@openlinker/shared/http';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';
import { Logger } from '@openlinker/shared/logging';
import { DhlAmbiguousWriteException } from '../../domain/exceptions/dhl-ambiguous-write.exception';
import { DhlNetworkException } from '../../domain/exceptions/dhl-network.exception';
import { toDhlFaultException } from '../../domain/exceptions/dhl-soap-fault.exception';
import { DhlUnauthorizedException } from '../../domain/exceptions/dhl-unauthorized.exception';
import type { DhlEnvironment } from '../../domain/types/dhl-config.types';
import type { DhlCredentials } from '../../domain/types/dhl-credentials.types';
import { DHL_FAULT_CODE, type DhlSoapMethod } from '../../domain/types/dhl-soap.types';
import type { DhlCallOptions, DhlAuthPlacement, IDhlSoapClient } from './dhl-soap-client.interface';
import { getDhlEndpoint } from './dhl-endpoints';
import { buildDhlEnvelope, el, wrap } from './dhl-xml';

interface RetryConfig {
  maxRetries: number;
  initialDelayMs: number;
  backoffMultiplier: number;
  maxDelayMs: number;
}

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelayMs: 500,
  backoffMultiplier: 2,
  maxDelayMs: 8000,
};

const REQUEST_TIMEOUT_MS = 30_000;

/** Internal marker for a transient failure that an idempotent call may retry. */
class RetryableSoapError extends Error {}

interface SoapParsed {
  Envelope?: {
    Body?: Record<string, unknown> & {
      Fault?: { faultcode?: string; faultstring?: string };
    };
  };
}

export class DhlSoapClient implements IDhlSoapClient {
  private readonly logger = new Logger(DhlSoapClient.name);
  private readonly retryConfig: RetryConfig;
  private readonly url: string;
  private readonly namespace: string;
  private readonly parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: true,
    parseTagValue: false,
    trimValues: true,
    isArray: (name: string): boolean => name === 'item',
  });

  /**
   * `fetchImpl` is required on purpose: an optional `globalThis.fetch`
   * default would silently bypass the connection-bound rate limiter (#1810).
   */
  constructor(
    environment: DhlEnvironment,
    private readonly credentials: DhlCredentials,
    retryConfig: Partial<RetryConfig> | undefined,
    private readonly fetchImpl: FetchLike,
  ) {
    const endpoint = getDhlEndpoint(environment);
    this.url = endpoint.url;
    this.namespace = endpoint.namespace;
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...retryConfig };
  }

  async call<T>(method: DhlSoapMethod, body: string, options: DhlCallOptions = {}): Promise<T> {
    const envelope = buildDhlEnvelope(
      this.namespace,
      method,
      withAuth(body, options.auth ?? 'method', this.credentials),
    );
    let delay = this.retryConfig.initialDelayMs;

    for (let attempt = 0; ; attempt++) {
      try {
        const parsed = await this.fetchOnce(method, envelope);
        return this.extractResult<T>(method, parsed);
      } catch (error) {
        if (!(error instanceof RetryableSoapError)) {
          throw error;
        }
        if (!options.idempotent) {
          // No retry: DHL does not deduplicate, so a re-send could create a
          // second shipment. The caller reconciles by reference instead.
          throw new DhlAmbiguousWriteException(
            `DHL ${method} failed and may or may not have reached DHL: ${error.message}`,
            error,
          );
        }
        if (attempt >= this.retryConfig.maxRetries) {
          throw new DhlNetworkException(`DHL ${method} failed: ${error.message}`, error);
        }
        const waitMs = Math.round(delay * (0.5 + Math.random() * 0.5));
        this.logger.warn(
          `DHL ${method} failed (attempt ${attempt + 1}/${this.retryConfig.maxRetries + 1}); retrying in ${waitMs}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        delay = Math.min(delay * this.retryConfig.backoffMultiplier, this.retryConfig.maxDelayMs);
      }
    }
  }

  private async fetchOnce(method: DhlSoapMethod, envelope: string): Promise<SoapParsed> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const startedAt = Date.now();
    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: `"${this.namespace}#${method}"`,
        },
        body: envelope,
        signal: controller.signal,
      });
      text = await response.text();
    } catch (error) {
      if (isRateLimitWaitError(error)) {
        throw error;
      }
      throw new RetryableSoapError(`network error: ${(error as Error).message}`);
    } finally {
      clearTimeout(timeout);
    }
    this.logger.debug(`DHL ${method} -> HTTP ${response.status} in ${Date.now() - startedAt}ms`);

    let parsed: SoapParsed | null;
    try {
      parsed = this.parser.parse(text) as SoapParsed;
    } catch {
      parsed = null;
    }

    const fault = parsed?.Envelope?.Body?.Fault;
    if (fault) {
      const faultCode = String(fault.faultcode ?? '');
      const faultString = String(fault.faultstring ?? 'unknown SOAP fault');
      if (faultCode === DHL_FAULT_CODE.BadCredentials) {
        throw new DhlUnauthorizedException(
          `DHL rejected the API credentials (fault 100): ${faultString}`,
        );
      }
      throw toDhlFaultException(faultCode, faultString);
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new DhlUnauthorizedException(`DHL returned HTTP ${response.status} for ${method}`);
      }
      if (response.status === 429 || response.status >= 500) {
        throw new RetryableSoapError(`HTTP ${response.status}`);
      }
      throw new ShippingProviderRejectionException(
        'dhl',
        `api.http-${response.status}`,
        `DHL returned HTTP ${response.status} for ${method}`,
      );
    }
    if (!parsed) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'command.unparseable-response',
        `DHL returned an unparseable response for ${method}`,
      );
    }
    return parsed;
  }

  private extractResult<T>(method: DhlSoapMethod, parsed: SoapParsed): T {
    const response = parsed.Envelope?.Body?.[`${method}Response`];
    if (response === undefined || response === null || typeof response !== 'object') {
      throw new ShippingProviderRejectionException(
        'dhl',
        'command.unparseable-response',
        `DHL response is missing ${method}Response`,
      );
    }
    return (response as Record<string, unknown>)[`${method}Result`] as T;
  }
}

function withAuth(body: string, placement: DhlAuthPlacement, credentials: DhlCredentials): string {
  if (placement === 'none') {
    return body;
  }
  const auth = wrap(
    'authData',
    el('username', credentials.username) + el('password', credentials.password),
  );
  return placement === 'method' ? auth + body : wrap(placement.wrapper, auth + body);
}

/**
 * WooCommerce HTTP Client
 *
 * Native-`fetch` transport for the WooCommerce REST API v3. Attaches Basic
 * Auth credentials (consumer key + consumer secret, Base64-encoded) on every
 * request, serialises optional query params, and enforces a request timeout
 * via `AbortController`.
 *
 * Retry loop: exponential backoff for 429 and 5xx responses. Non-retryable
 * status codes (401, 403, 404) throw typed domain exceptions immediately.
 *
 * **Retry asymmetry (guards duplicate writes, #3469).** `429` always
 * retries — WooCommerce did NOT process the request. An ambiguous `5xx` or a
 * network/timeout error retries only when the call is idempotent: `GET` /
 * `PUT` / `DELETE` always are; `POST` is only when the caller opts in via
 * `WooCommerceRequestOptions.idempotent` (unused by any call site today —
 * every `post` is a genuine create, e.g. order create, and a blind retry
 * after a committed-but-lost response would book it twice).
 *
 * SSRF redirect guard (#969): the config-time `IsSsrfSafeUrlConstraint` only
 * validates the configured `siteUrl`. `fetch` follows redirects by default, so
 * a validated https store URL could be 302'd to `http://10.0.0.5` at request
 * time. We therefore use `redirect: 'manual'` and re-check every 3xx
 * `Location` with the SAME canonical host-safety predicate before following
 * it — a private/link-local/cleartext target is rejected, not followed.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/http
 */
import type { RetryConfig } from './woocommerce-http-client.types';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';
import type { IWooCommerceHttpClient, WooCommerceRequestOptions } from './woocommerce-http-client.interface';
import {
  clearRequestNotSent,
  isProvablyUnsentTransportError,
  markRequestNotSent,
  type FetchLike,
} from '@openlinker/shared/http';
import { WooCommerceUnauthorizedException } from '../../domain/exceptions/woocommerce-unauthorized.exception';
import { WooCommerceNetworkException } from '../../domain/exceptions/woocommerce-network.exception';
import { WooCommerceHttpResponseException } from './woocommerce-http-response.exception';
import { WooCommerceAmbiguousWriteException } from '../../domain/exceptions/woocommerce-ambiguous-write.exception';
import { isUrlSsrfSafe } from './woocommerce-url-safety';
import { missingPermissionErrorText } from '@openlinker/core/integrations';
import { WooCommerceMissingPermissionException } from '../../domain/exceptions/woocommerce-missing-permission.exception';
import { findWooCommercePermissionForPath } from '../../domain/types/woocommerce-required-permissions.types';

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelayMs: 500,
  backoffMultiplier: 2,
  maxDelayMs: 8000,
};

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Hard cap on redirect-follow depth — bounds a redirect loop and matches the
 * browser/Node default (20). WC stores legitimately redirect at most once or
 * twice (e.g. http→https upgrade handled upstream, trailing-slash canonicalise).
 */
const MAX_REDIRECTS = 5;

export class WooCommerceHttpClient implements IWooCommerceHttpClient {
  private readonly siteUrl: string;
  private readonly retryConfig: RetryConfig;
  private readonly fetchImpl: FetchLike;

  /**
   * `fetchImpl` is **required**, deliberately (mirrors AllegroHttpClient,
   * #1968 review). An optional `fetchImpl ?? globalThis.fetch` default would
   * make a forgotten wiring silently issue full-speed, unrated traffic — and
   * neither guard would notice: `no-restricted-globals` flags the bare
   * identifier `fetch`, not the `globalThis.fetch` member expression, and
   * `check-outbound-http.mjs` matches a `fetch(` call, not a reference.
   * Since #1810's whole premise is that a connection's `config.rateLimit`
   * cannot be silently bypassed, the compiler enforces the wiring instead.
   * Every construction site (the plugin, the connection tester, the webhook
   * provisioner) already resolves one from `host.http.forConnection(...)`.
   *
   * It precedes `retryConfig` because TypeScript forbids an optional
   * parameter ahead of a required one.
   */
  constructor(
    siteUrl: string,
    private readonly consumerKey: string,
    private readonly consumerSecret: string,
    fetchImpl: FetchLike,
    retryConfig?: Partial<RetryConfig>,
  ) {
    this.siteUrl = siteUrl.replace(/\/+$/, '');
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...retryConfig };
    this.fetchImpl = fetchImpl;
  }

  async get<T>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
    const qs = params
      ? new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
      : '';
    const separator = qs ? (path.includes('?') ? '&' : '?') : '';
    const url = `${this.siteUrl}${path}${separator}${qs}`;
    // GET is idempotent by HTTP semantics — always safe to retry.
    return this.request<T>('GET', url, undefined, 0, true);
  }

  async post<T>(path: string, body: unknown, options?: WooCommerceRequestOptions): Promise<T> {
    const url = `${this.siteUrl}${path}`;
    return this.request<T>('POST', url, body, 0, options?.idempotent === true);
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    const url = `${this.siteUrl}${path}`;
    // PUT is idempotent by HTTP semantics — always safe to retry.
    return this.request<T>('PUT', url, body, 0, true);
  }

  async delete<T>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
    const qs = params
      ? new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
      : '';
    const separator = qs ? (path.includes('?') ? '&' : '?') : '';
    const url = `${this.siteUrl}${path}${separator}${qs}`;
    // DELETE is idempotent by HTTP semantics — always safe to retry.
    return this.request<T>('DELETE', url, undefined, 0, true);
  }

  /**
   * @param idempotent - Whether an ambiguous 5xx or network/timeout error is
   *   safe to auto-retry (#3469). `429` is always retried regardless — see
   *   the class-level docblock.
   */
  private async request<T>(
    method: string,
    url: string,
    body: unknown,
    redirectCount: number,
    idempotent: boolean,
  ): Promise<T> {
    let delay = this.retryConfig.initialDelayMs;
    // True only while every attempt so far failed before the request was
    // written (DNS / refused). A response, a timeout or any other transport
    // error may mean WooCommerce received it, so one such attempt makes the
    // final failure ambiguous for good (#4041).
    let everyAttemptUnsent = true;

    for (let attempt = 0; attempt <= this.retryConfig.maxRetries; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const headers: Record<string, string> = {
          Authorization: this.buildAuthHeader(),
          Accept: 'application/json',
        };
        if (body !== undefined) {
          headers['Content-Type'] = 'application/json';
        }

        const response = await this.fetchImpl(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
          // Do NOT auto-follow — re-check each redirect target for SSRF (#969).
          redirect: 'manual',
        });

        everyAttemptUnsent = false;

        // 3xx with a Location — SSRF-guard the target before following it.
        if (response.status >= 300 && response.status < 400) {
          // Not awaited inside this try on purpose: a redirect failure must keep
          // bypassing the retry catch below, as it did before. The first hop was
          // answered, so a later hop never connecting does not prove the
          // request was not processed.
          return this.followRedirect<T>(
            response,
            method,
            url,
            body,
            redirectCount,
            idempotent,
          ).catch((redirectError: unknown) => {
            throw clearRequestNotSent(redirectError);
          });
        }

        if (response.ok) {
          return (await response.json()) as T;
        }

        // Read the machine-readable WC error code (e.g. product_invalid_sku)
        // so adapters can map known codes to domain exceptions.
        const envelope = await this.readErrorEnvelope(response);
        const errorCode = envelope.code;

        // Never retry auth errors or not-found. A refused permission is told
        // apart from a bad key by the body code (#4459), so it never reaches the
        // auth-failure classifier and never flags the connection needs_reauth.
        if (response.status === 401 || response.status === 403) {
          if (isPermissionRefusal(response.status, envelope)) {
            const permission = findWooCommercePermissionForPath(url);
            throw new WooCommerceMissingPermissionException(
              missingPermissionErrorText(
                permission,
                `WooCommerce refused ${method} (HTTP ${response.status} ${errorCode ?? ''})`.trim() +
                  (envelope.message ? `: ${envelope.message}` : ''),
              ),
              permission.code,
              method === 'GET' ? 'read' : 'write',
              response.status,
              errorCode,
            );
          }
          throw new WooCommerceUnauthorizedException(
            `WooCommerce authentication failed (HTTP ${response.status})`,
          );
        }

        if (response.status === 404) {
          throw new WooCommerceHttpResponseException(
            response.status,
            `WooCommerce returned HTTP ${response.status}: ${url}`,
            errorCode,
            envelope.message,
          );
        }

        // 429 (rate limit) always retries — WooCommerce did not process the
        // request. An ambiguous 5xx (may have committed server-side) retries
        // only when the call is idempotent (#3469).
        const isRetryable =
          response.status === 429 || (response.status >= 500 && idempotent);
        if (isRetryable && attempt < this.retryConfig.maxRetries) {
          await this.sleep(Math.min(delay, this.retryConfig.maxDelayMs));
          delay *= this.retryConfig.backoffMultiplier;
          continue;
        }

        // Distinguish "retries exhausted" (we actually retried) from a
        // non-retryable error that failed on the first attempt — the message
        // must not claim retries that did not happen.
        const message = isRetryable
          ? `WooCommerce returned HTTP ${response.status} after ${this.retryConfig.maxRetries} retries`
          : `WooCommerce returned HTTP ${response.status}: ${url}`;

        // An ambiguous (>=500, non-idempotent) failure is raised as
        // WooCommerceAmbiguousWriteException, not the bare
        // WooCommerceHttpResponseException (#3469 IMPORTANT-1 review):
        // refusing to retry HERE only stops this client from re-sending the
        // request — the failure still propagates out of whatever job called
        // it, and SyncJobRunner retries a job-level failure by default
        // unless a registered classifier says otherwise. A deterministic
        // 4xx (never ambiguous — WooCommerce's own answer says nothing was
        // created) keeps the plain WooCommerceHttpResponseException.
        if (!idempotent && response.status >= 500) {
          throw new WooCommerceAmbiguousWriteException(message, method, url, response.status);
        }
        throw new WooCommerceHttpResponseException(response.status, message, errorCode, envelope.message);
      } catch (err) {
        if (
          err instanceof WooCommerceUnauthorizedException ||
          err instanceof WooCommerceMissingPermissionException ||
          err instanceof WooCommerceHttpResponseException ||
          err instanceof WooCommerceNetworkException ||
          err instanceof WooCommerceAmbiguousWriteException ||
          isRateLimitWaitError(err)
        ) {
          throw err;
        }

        if ((err as { name?: string }).name === 'AbortError') {
          throw new WooCommerceNetworkException('WooCommerce request timed out', err as Error);
        }

        everyAttemptUnsent = everyAttemptUnsent && isProvablyUnsentTransportError(err);

        // A network error is ambiguous — the request may have reached
        // WooCommerce and committed. Retry only when the call is idempotent
        // (#3469); a non-idempotent POST/PATCH surfaces immediately instead
        // of blindly re-sending a create that may have already succeeded.
        if (idempotent && attempt < this.retryConfig.maxRetries) {
          await this.sleep(Math.min(delay, this.retryConfig.maxDelayMs));
          delay *= this.retryConfig.backoffMultiplier;
          continue;
        }

        // Raised as WooCommerceAmbiguousWriteException for a non-idempotent
        // call (#3469 IMPORTANT-1 review) — see the 5xx branch above for why.
        if (!idempotent) {
          const ambiguous = new WooCommerceAmbiguousWriteException(
            `WooCommerce network error (not retried — non-idempotent call): ${(err as Error).message}`,
            method,
            url,
            undefined,
            err,
          );
          throw everyAttemptUnsent ? markRequestNotSent(ambiguous) : ambiguous;
        }

        const exhausted = new WooCommerceNetworkException(
          `WooCommerce network error after ${this.retryConfig.maxRetries} retries`,
          err as Error,
        );
        throw everyAttemptUnsent ? markRequestNotSent(exhausted) : exhausted;
      } finally {
        clearTimeout(timeout);
      }
    }

    // Unreachable — loop always throws or returns
    throw new WooCommerceNetworkException('WooCommerce request failed');
  }

  /**
   * Validates a 3xx redirect target and re-issues the request against it.
   * Rejects (does not follow) a `Location` that is missing, exceeds the
   * redirect cap, is not https (cleartext would leak Basic-Auth credentials),
   * or whose host is SSRF-unsafe (private / link-local / cloud-metadata).
   */
  private async followRedirect<T>(
    response: Response,
    method: string,
    fromUrl: string,
    body: unknown,
    redirectCount: number,
    idempotent: boolean,
  ): Promise<T> {
    const location = response.headers.get('location');
    if (!location) {
      throw new WooCommerceNetworkException(
        `WooCommerce redirect (HTTP ${response.status}) had no Location header: ${fromUrl}`,
      );
    }
    if (redirectCount >= MAX_REDIRECTS) {
      throw new WooCommerceNetworkException(
        `WooCommerce exceeded ${MAX_REDIRECTS} redirects starting from ${fromUrl}`,
      );
    }

    // Resolve relative redirects against the current URL.
    let target: URL;
    try {
      target = new URL(location, fromUrl);
    } catch {
      throw new WooCommerceNetworkException(
        `WooCommerce redirect Location is not a valid URL: ${location}`,
      );
    }

    if (target.protocol !== 'https:') {
      throw new WooCommerceNetworkException(
        `WooCommerce redirect to a non-https target is blocked (would leak credentials): ${target.toString()}`,
      );
    }
    if (!isUrlSsrfSafe(target.toString())) {
      throw new WooCommerceNetworkException(
        `WooCommerce redirect to a private or internal address is blocked: ${target.toString()}`,
      );
    }

    return this.request<T>(method, target.toString(), body, redirectCount + 1, idempotent);
  }

  /**
   * Reads the WC REST error envelope `{ code, message, data }`. Best-effort: a
   * non-JSON or bodyless error response yields an empty envelope rather than
   * throwing.
   */
  private async readErrorEnvelope(response: Response): Promise<WooCommerceErrorEnvelope> {
    try {
      const parsed: unknown = await response.json();
      if (typeof parsed === 'object' && parsed !== null) {
        const { code, message } = parsed as { code?: unknown; message?: unknown };
        return {
          code: typeof code === 'string' ? code : undefined,
          message: typeof message === 'string' ? message : undefined,
        };
      }
    } catch {
      // Non-JSON / empty body - no code to extract.
    }
    return {};
  }

  private buildAuthHeader(): string {
    return 'Basic ' + Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString('base64');
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

interface WooCommerceErrorEnvelope {
  code?: string;
  message?: string;
}

/**
 * True when a 401/403 means "the key works but may not do this" (#4459):
 * - `woocommerce_rest_authentication_error` "...does not have read/write
 *   permissions": the key's own permission level;
 * - 403 `woocommerce_rest_cannot_*`: the WordPress user behind the key lacks
 *   the capability. The same code with 401 means no user was authenticated,
 *   i.e. an unknown key, so it stays an auth failure.
 * Anything else (e.g. "Consumer secret is invalid", an empty body) is a bad key.
 */
function isPermissionRefusal(status: number, envelope: WooCommerceErrorEnvelope): boolean {
  if (envelope.code === 'woocommerce_rest_authentication_error') {
    return /does not have \w+ permissions/i.test(envelope.message ?? '');
  }
  return status === 403 && (envelope.code?.startsWith('woocommerce_rest_cannot_') ?? false);
}

/**
 * Allegro HTTP Client
 *
 * HTTP client implementation for Allegro Public API. Uses native fetch
 * (Node 18+) for framework-agnostic HTTP requests. Handles authentication,
 * request building, response parsing, retries with backoff, rate limiting,
 * and error handling.
 *
 * Token state (accessToken, expiresAt, single-flight refresh, cooldown) is
 * owned by `AllegroConnectionTokenState` so multiple clients per connection
 * (e.g., the api host + the upload host) can share one refresh path.
 *
 * @module libs/integrations/allegro/src/infrastructure/http
 * @implements {IAllegroHttpClient}
 * @see {@link AllegroConnectionTokenState} — owns the per-connection token
 */
import type {
  IAllegroHttpClient,
  AllegroBinaryResponse,
  AllegroHttpRequestOptions,
  AllegroHttpResponse,
  AllegroMultipartPart,
} from './allegro-http-client.interface';
import type { AllegroConnectionTokenState } from './allegro-connection-token-state';
import { AllegroApiException } from '../../domain/exceptions/allegro-api.exception';
import { AllegroAmbiguousWriteException } from '../../domain/exceptions/allegro-ambiguous-write.exception';
import { AllegroAuthenticationException } from '../../domain/exceptions/allegro-authentication.exception';
import { AllegroNetworkException } from '../../domain/exceptions/allegro-network.exception';
import { AllegroRateLimitException } from '../../domain/exceptions/allegro-rate-limit.exception';
import { parseAllegroErrorBody } from './parse-allegro-error-body';
import { Logger, formatBodyForLog } from '@openlinker/shared/logging';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';
import type { FetchLike } from '@openlinker/shared/http';
import { randomUUID } from 'crypto';

/**
 * Retry configuration
 */
interface RetryConfig {
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
}

/**
 * How the request body / response body deviate from the JSON default.
 * Replaces trailing positional flags on the private request path so adding a
 * mode is a named field, not another positional boolean.
 */
interface RequestMode {
  /** MIME type for a raw-bytes request body (e.g. image upload). When set, the
   *  body is sent as `Uint8Array` with this `Content-Type` instead of JSON. */
  requestContentType?: string;
  /** Read the SUCCESS response as raw bytes (`arrayBuffer`) instead of JSON.
   *  Error responses are still parsed as the JSON Allegro error envelope. */
  expectBinaryResponse?: boolean;
}

/**
 * Default retry configuration
 */
const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelayMs: 1000,
  maxDelayMs: 30000,
  backoffMultiplier: 2,
};

/**
 * Token refreshed error
 *
 * Internal error used to signal that token was refreshed and request should be retried.
 * This is not a real error - it's a control flow mechanism.
 */
class TokenRefreshedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenRefreshedError';
  }
}

/**
 * Allegro HTTP Client
 *
 * Implements HTTP client for Allegro Public API using native fetch.
 */
export class AllegroHttpClient implements IAllegroHttpClient {
  private readonly logger = new Logger(AllegroHttpClient.name);
  private readonly baseUrl: string;
  private readonly retryConfig: RetryConfig;
  private readonly connectionId: string;
  private readonly tokenState: AllegroConnectionTokenState;
  private readonly fetchImpl: FetchLike;

  /**
   * `fetchImpl` is **required**, deliberately (#1968 review). An optional
   * `fetchImpl ?? globalThis.fetch` default would make a forgotten wiring
   * silently issue full-speed, unrated traffic — and neither guard would
   * notice: `no-restricted-globals` flags the bare identifier `fetch`, not
   * the `globalThis.fetch` member expression, and `check-outbound-http.mjs`
   * matches a `fetch(` call, not a reference. Since #1810's whole premise is
   * that a connection's `config.rateLimit` cannot be silently bypassed, the
   * compiler enforces the wiring instead. Every construction site (the
   * adapter factory's two clients, the connection tester) already resolves
   * one from `host.http.forConnection(...)`.
   *
   * It precedes `retryConfig` because TypeScript forbids an optional
   * parameter ahead of a required one — keeping the old order would have
   * forced every caller that wants default retries to pass an explicit
   * `undefined` placeholder.
   */
  constructor(
    connectionId: string,
    baseUrl: string,
    tokenState: AllegroConnectionTokenState,
    fetchImpl: FetchLike,
    retryConfig?: Partial<RetryConfig>
  ) {
    this.connectionId = connectionId;
    // Normalize baseUrl (remove trailing slash)
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.tokenState = tokenState;
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...retryConfig };
    this.fetchImpl = fetchImpl;
  }

  async get<T = unknown>(
    path: string,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    return this.request<T>('GET', path, undefined, options);
  }

  async post<T = unknown>(
    path: string,
    body?: Record<string, unknown> | string,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    return this.request<T>('POST', path, body, options);
  }

  async put<T = unknown>(
    path: string,
    body?: Record<string, unknown> | string,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    return this.request<T>('PUT', path, body, options);
  }

  async patch<T = unknown>(
    path: string,
    body?: Record<string, unknown> | string,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    return this.request<T>('PATCH', path, body, options);
  }

  async postBinary<T = unknown>(
    path: string,
    contentType: string,
    body: Uint8Array,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    return this.request<T>('POST', path, body, options, { requestContentType: contentType });
  }

  async putBinary<T = unknown>(
    path: string,
    contentType: string,
    body: Uint8Array,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    return this.request<T>('PUT', path, body, options, { requestContentType: contentType });
  }

  async postMultipart<T = unknown>(
    path: string,
    parts: AllegroMultipartPart[],
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroHttpResponse<T>> {
    const boundary = `----OpenLinkerFormBoundary${randomUUID().replace(/-/g, '')}`;
    const body = buildMultipartBody(parts, boundary);
    const contentType = `multipart/form-data; boundary=${boundary}`;
    return this.request<T>('POST', path, body, options, { requestContentType: contentType });
  }

  async postExpectingBinary(
    path: string,
    body?: Record<string, unknown> | string,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>
  ): Promise<AllegroBinaryResponse> {
    // Reuse the full retry + token-refresh machinery; only the success-branch
    // body reading differs (arrayBuffer, not JSON). The response carries the
    // bytes as `data` and the content-type in `headers['content-type']`.
    const response = await this.request<Uint8Array>('POST', path, body, options, {
      expectBinaryResponse: true,
    });
    return {
      data: response.data,
      contentType: response.headers['content-type'] ?? '',
      status: response.status,
      headers: response.headers,
    };
  }

  /**
   * Make HTTP request with retry logic
   *
   * @param method - HTTP method
   * @param path - API path
   * @param body - Request body (optional). When `mode.requestContentType` is
   *   set the body is treated as raw `Uint8Array` bytes.
   * @param options - Request options
   * @param mode - Deviations from the JSON-in/JSON-out default (raw request
   *   body content-type, binary response). Defaults to JSON both ways.
   * @returns Response data
   */
  private async request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: Record<string, unknown> | string | Uint8Array,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>,
    mode: RequestMode = {}
  ): Promise<AllegroHttpResponse<T>> {
    let lastError: Error | null = null;
    let delay = this.retryConfig.initialDelayMs;
    const maxRetries = options?.maxRetries ?? this.retryConfig.maxRetries;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await this.executeRequest<T>(method, path, body, options, mode);
      } catch (error: unknown) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // Handle token refresh - retry immediately with new token
        if (error instanceof TokenRefreshedError) {
          this.logger.debug(`Token refreshed, retrying request (attempt ${attempt + 1})`);
          continue; // Retry immediately with new token
        }

        // Don't retry on authentication errors (401) unless token was refreshed
        if (error instanceof AllegroAuthenticationException) {
          throw error;
        }

        if (isRateLimitWaitError(error)) {
          throw error;
        }

        // Handle rate limit (429) - respect Retry-After header
        if (error instanceof AllegroRateLimitException) {
          if (attempt < maxRetries) {
            const retryAfter = error.retryAfter || delay;
            this.logger.warn(
              `Rate limit exceeded (attempt ${attempt + 1}/${maxRetries + 1}), retrying after ${retryAfter}ms`
            );
            await this.sleep(retryAfter);
            delay = Math.min(
              delay * this.retryConfig.backoffMultiplier,
              this.retryConfig.maxDelayMs
            );
            continue;
          }
          throw error;
        }

        // Don't retry on client errors (4xx) except 429
        if (error instanceof AllegroApiException) {
          const statusCode = error.statusCode;
          if (
            statusCode !== undefined &&
            statusCode >= 400 &&
            statusCode < 500 &&
            statusCode !== 429
          ) {
            throw error; // Don't retry client errors (except 429)
          }

          // The remaining AllegroApiException shapes are all AMBIGUOUS —
          // an ambiguous 5xx, a network/timeout error (statusCode
          // undefined), or a malformed body after a 2xx — any of which may
          // have already committed server-side. Auto-retrying one on a
          // non-idempotent call (an unmarked POST/PATCH — e.g.
          // `POST /sale/product-offers`) mints a duplicate; the caller must
          // opt in via `idempotent: true` (#3469). 429 is handled above and
          // is unaffected — Allegro did not process that request at all.
          //
          // Raised as AllegroAmbiguousWriteException, not the bare error
          // (#3469 IMPORTANT-1 review): gating the retry HERE stops this
          // client from re-sending the request, but the failure still
          // propagates out of whatever job called it, and SyncJobRunner
          // retries a job-level failure by default. A plain
          // AllegroApiException reads as an ordinary retryable transport
          // failure to AllegroRetryClassifierAdapter, so the runner would
          // re-run the whole job and the same non-idempotent POST would go
          // out again — the duplicate this exists to stop, one layer up.
          if (!isRetryableAttempt(method, options)) {
            throw new AllegroAmbiguousWriteException(
              error.message,
              method,
              path,
              error.statusCode,
              error.responseBody,
              error.url,
              error.allegroErrors,
            );
          }
        }

        // Retry on server errors (5xx) or network errors
        if (attempt < maxRetries) {
          this.logger.warn(
            `Request failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms: ${lastError.message}`
          );
          await this.sleep(delay);
          delay = Math.min(delay * this.retryConfig.backoffMultiplier, this.retryConfig.maxDelayMs);
        }
      }
    }

    // All retries exhausted
    throw lastError || new Error('Request failed after retries');
  }

  /**
   * Execute HTTP request
   *
   * @param method - HTTP method
   * @param path - API path
   * @param body - Request body (optional)
   * @param options - Request options
   * @param mode - JSON-default deviations (raw request content-type, binary response)
   * @returns Response data
   */
  private async executeRequest<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: Record<string, unknown> | string | Uint8Array,
    options?: Omit<AllegroHttpRequestOptions, 'method' | 'body'>,
    mode: RequestMode = {}
  ): Promise<AllegroHttpResponse<T>> {
    const { requestContentType, expectBinaryResponse } = mode;
    const startTime = Date.now();
    const traceId = randomUUID();

    // Proactively refresh the token before building Authorization if we're
    // inside the refresh window. No-op when no callback or no expiresAt,
    // preserving behavior for connections without expiry metadata.
    await this.tokenState.ensureFreshToken(traceId, this.logger);

    // Build URL with query parameters
    const url = new URL(path, this.baseUrl);
    if (options?.queryParams) {
      Object.entries(options.queryParams).forEach(([key, value]) => {
        url.searchParams.set(key, String(value));
      });
    }

    // Build headers.
    // Order: defaults → caller overrides → structural (immutable).
    // Structural headers land last because Authorization is owned by the token-refresh
    // flow and X-Trace-Id must match the log correlation ID — neither is a caller concern.
    const headers = new Headers();
    if (requestContentType !== undefined) {
      headers.set('Content-Type', requestContentType);
    } else {
      headers.set('Content-Type', 'application/vnd.allegro.public.v1+json');
    }
    headers.set('Accept', 'application/vnd.allegro.public.v1+json');
    // #436 — Allegro newer endpoints (`/sale/products`, `/sale/responsible-producers`)
    // gate on `Accept-Language` and 422 with `UnsupportedLanguageInAcceptLanguageHeader`
    // when the header is missing or carries a value outside their accepted set
    // (`en-US, pl-PL, uk-UA, cs-CZ, sk-SK, hu-HU`). Default to `pl-PL` because
    // OpenLinker's Allegro market is PL-first and operator-facing `userMessage`
    // strings localize accordingly. Caller-supplied `Accept-Language` (below) wins.
    headers.set('Accept-Language', 'pl-PL');

    if (options?.headers) {
      for (const [key, value] of Object.entries(options.headers)) {
        headers.set(key, value);
      }
    }

    headers.set('Authorization', `Bearer ${this.tokenState.getAccessToken()}`);
    headers.set('X-Trace-Id', traceId);

    // Convert Headers to plain object for fetch (Node.js fetch may have issues with Headers object)
    const headersObject: Record<string, string> = {};
    headers.forEach((value, key) => {
      headersObject[key] = value;
    });

    // Prepare request body. Binary bodies (Uint8Array) flow through to fetch
    // unchanged; the JSON path stringifies plain objects.
    let requestBody: string | Uint8Array | undefined;
    if (body !== undefined) {
      if (requestContentType !== undefined) {
        // Caller supplied a Content-Type — body must be raw bytes.
        requestBody = body as Uint8Array;
      } else {
        requestBody = typeof body === 'string' ? body : JSON.stringify(body);
      }
    }

    // Create AbortController for timeout
    const controller = new AbortController();
    const timeoutMs = 30000; // 30 seconds default
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      this.logger.debug(
        `[${traceId}] ${method} ${url.pathname}${url.search} (connection: ${this.connectionId})`
      );

      const response = await this.fetchImpl(url.toString(), {
        method,
        headers: headersObject,
        body: requestBody,
        signal: controller.signal,
      });

      if (!response || !response.headers) {
        throw new Error('Invalid response from fetch: missing response or headers');
      }

      const duration = Date.now() - startTime;
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key.toLowerCase()] = value;
      });

      this.logger.debug(
        `[${traceId}] Response: ${response.status} (${duration}ms) - ${method} ${url.pathname}`
      );

      // Error handling runs FIRST and always reads the body as text, so the
      // Allegro JSON error envelope (`userMessage`, structured `errors[]`) is
      // parsed by `handleError` on every failed call — including binary ones.
      // Only a SUCCESS response is read as bytes. Never feed error bytes to a
      // binary consumer or success JSON to the error parser.
      if (!response.ok) {
        const errorBody = await response.text();
        await this.handleError(
          response.status,
          errorBody,
          url.toString(),
          responseHeaders,
          traceId
        );
      }

      // Success + binary expected: read raw bytes, skip JSON parsing entirely.
      if (expectBinaryResponse) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          data: bytes as unknown as T,
          status: response.status,
          headers: responseHeaders,
        };
      }

      const responseBody = await response.text();

      // Parse JSON response
      let data: T;
      try {
        data = responseBody ? (JSON.parse(responseBody) as T) : ({} as T);
      } catch (parseError) {
        this.logger.error(
          `[${traceId}] Failed to parse JSON response: ${(parseError as Error).message}`
        );
        // Pass full body to the exception (#409) — `parseAllegroErrors`
        // and similar downstream parsers need the complete payload, not
        // a truncated half-message.
        throw new AllegroApiException(
          `Invalid JSON response from Allegro API: ${url.toString()}`,
          response.status,
          responseBody,
          url.toString()
        );
      }

      return {
        data,
        status: response.status,
        headers: responseHeaders,
      };
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AllegroApiException(
          `Request timeout after ${timeoutMs}ms: ${url.toString()}`,
          undefined,
          undefined,
          url.toString()
        );
      }
      if (
        error instanceof AllegroApiException ||
        error instanceof AllegroAuthenticationException ||
        error instanceof AllegroNetworkException ||
        error instanceof AllegroRateLimitException ||
        isRateLimitWaitError(error) ||
        // TokenRefreshedError is an internal control-flow signal for request()
        // to retry immediately with the new access token. Without this re-throw
        // it would get wrapped in AllegroApiException("Network error: ...") and
        // the `continue` branch in request() would never match.
        error instanceof TokenRefreshedError
      ) {
        throw error;
      }
      const errorMessage: string = error instanceof Error ? error.message : String(error);
      throw new AllegroApiException(
        `Network error: ${errorMessage}`,
        undefined,
        undefined,
        url.toString()
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Handle HTTP error responses
   *
   * For 401 errors, attempts token refresh via `tokenState.refreshOnUnauthorized`.
   * Otherwise, throws AllegroAuthenticationException.
   */
  private async handleError(
    statusCode: number,
    body: string,
    url: string,
    headers: Record<string, string>,
    traceId: string
  ): Promise<never> {
    if (statusCode === 401) {
      // Check if this is a token expiry (vs invalid token)
      const bodyLower = body.toLowerCase();
      const isTokenExpired =
        bodyLower.includes('expired') ||
        bodyLower.includes('token') ||
        bodyLower.includes('invalid_token') ||
        bodyLower.includes('access_token');

      if (isTokenExpired) {
        const outcome = await this.tokenState.refreshOnUnauthorized(traceId, this.logger);
        if (outcome.ok) {
          // Signal caller to retry with the freshly-rotated token.
          throw new TokenRefreshedError('Token refreshed, retry request');
        }
        // #499: distinguish transient network failure from genuine credential
        // rejection. The runner classifies `AllegroAuthenticationException`
        // as non-retryable (job marked dead immediately). A 1-second blip on
        // `auth.allegro.pl` should not have that effect — surface it as
        // `AllegroNetworkException` so the runner retries with backoff.
        if (outcome.reason === 'network-failure') {
          this.logger.warn(
            `[${traceId}] Token refresh failed due to network error — surfacing as transient: ${outcome.cause?.message ?? 'unknown'}`
          );
          throw new AllegroNetworkException(
            `Allegro token refresh failed due to network error: ${outcome.cause?.message ?? 'unknown'}`,
            url,
            { cause: outcome.cause }
          );
        }
        // 'no-callback' or 'credential-rejected' — fall through to auth exception.
      }

      this.logger.error(`[${traceId}] Authentication failed: Invalid or expired access token`);
      throw new AllegroAuthenticationException(
        `Authentication failed: Invalid or expired access token for ${url}`,
        statusCode,
        url
      );
    }

    if (statusCode === 429) {
      // Extract Retry-After header (seconds)
      const retryAfterHeader = headers['retry-after'];
      const retryAfter = retryAfterHeader ? parseInt(retryAfterHeader, 10) * 1000 : undefined; // Convert to milliseconds

      this.logger.warn(
        `[${traceId}] Rate limit exceeded (429)${retryAfter ? `, retry after ${retryAfter}ms` : ''}`
      );
      throw new AllegroRateLimitException(`Rate limit exceeded: ${url}`, retryAfter, url);
    }

    if (statusCode >= 500) {
      this.logger.error(`[${traceId}] Allegro API server error (${statusCode}): ${url}`);
      // Full body on the exception (#409); the operator-visible log line
      // above stays terse since callers don't read multi-KB scroll-back.
      // 5xx bodies rarely contain the structured `errors[]` shape, but we
      // parse anyway so consumers don't have to special-case the status.
      const allegroErrors = parseAllegroErrorBody(body, this.logger);
      throw new AllegroApiException(
        `Allegro API server error (${statusCode}): ${url}`,
        statusCode,
        body,
        url,
        allegroErrors.length > 0 ? allegroErrors : undefined
      );
    }

    // Other client errors (4xx)
    this.logger.error(
      `[${traceId}] Allegro API error (${statusCode}): ${url} - ${formatBodyForLog(body)}`
    );
    // Parse the structured `errors[]` once at the chokepoint (#486). Every
    // downstream consumer (offer-create, content-publish, offer-update) then
    // reads `error.allegroErrors` directly. Empty array → undefined so a
    // caller can use `error.allegroErrors?.length` cleanly without checking
    // for a sentinel empty array.
    const allegroErrors = parseAllegroErrorBody(body, this.logger);
    throw new AllegroApiException(
      `Allegro API error (${statusCode}): ${url}`,
      statusCode,
      body,
      url,
      allegroErrors.length > 0 ? allegroErrors : undefined
    );
  }

  /**
   * Sleep utility for retry delays
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Build a `multipart/form-data` body from ordered parts.
 *
 * Each part is emitted as
 *
 *   --{boundary}\r\n
 *   Content-Disposition: form-data; name="{name}"[; filename="{fileName}"]\r\n
 *   Content-Type: {contentType}\r\n
 *   \r\n
 *   {bytes}\r\n
 *
 * followed by the closing `--{boundary}--\r\n`. Headers are
 * UTF-8-encoded; `bytes` are concatenated as-is. The `boundary` string
 * is the caller's responsibility — pick something with the
 * `----` prefix recommended by RFC 7578 §4.1 and embed enough entropy
 * (e.g. a UUID) to avoid colliding with anything that could appear in
 * the bytes payload.
 */
/**
 * Whether an ambiguous failure (network/timeout, ambiguous 5xx, malformed
 * body after a 2xx) is safe to auto-retry for this call. `GET`/`PUT`/`DELETE`
 * are idempotent by HTTP semantics; `POST`/`PATCH` need an explicit
 * `options.idempotent` opt-in (#3469 — DPD/KSeF precedent). `429` is handled
 * separately and is always retryable.
 */
function isRetryableAttempt(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  options?: Pick<AllegroHttpRequestOptions, 'idempotent'>
): boolean {
  return method === 'GET' || method === 'PUT' || method === 'DELETE' || options?.idempotent === true;
}

function buildMultipartBody(parts: AllegroMultipartPart[], boundary: string): Uint8Array {
  const CRLF = '\r\n';
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    const disposition = part.fileName
      ? `Content-Disposition: form-data; name="${part.name}"; filename="${part.fileName}"`
      : `Content-Disposition: form-data; name="${part.name}"`;
    const header = `--${boundary}${CRLF}${disposition}${CRLF}Content-Type: ${part.contentType}${CRLF}${CRLF}`;
    chunks.push(new TextEncoder().encode(header));
    chunks.push(part.bytes);
    chunks.push(new TextEncoder().encode(CRLF));
  }
  chunks.push(new TextEncoder().encode(`--${boundary}--${CRLF}`));

  const totalLength = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

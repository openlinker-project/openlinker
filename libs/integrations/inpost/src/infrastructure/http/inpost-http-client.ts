/**
 * InPost ShipX HTTP Client
 *
 * Native-`fetch` transport for the ShipX REST API (mirrors `AllegroHttpClient`
 * — the established in-tree precedent; no axios). Attaches the static Bearer
 * API token, applies a jittered retry loop, enforces a request timeout, and
 * maps ShipX error bodies to domain exceptions. Non-retryable `4xx` (401 →
 * unauthorized, 403 → forbidden, other → `ShippingProviderRejectionException`) throw
 * immediately; retryable failures that exhaust the budget surface as
 * `InpostNetworkException`.
 *
 * **Retry asymmetry (guards double-label, #3469).** `429` always retries —
 * ShipX did NOT process the request. An ambiguous `5xx` or a network/timeout
 * error retries only when the call is idempotent: `GET`/`DELETE` always are;
 * `POST` is only when the caller opts in via `options.idempotent` (true for
 * no call site today — `generateLabel`'s `POST /shipments` never opts in,
 * since ShipX has no idempotency key and a blind retry after a
 * committed-but-lost response would mint a second paid label; the job layer's
 * `ShipmentReferenceReconciler.findShipmentByReference` is the lost-response
 * recovery path instead, #1917).
 *
 * @module libs/integrations/inpost/src/infrastructure/http
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@openlinker/shared/logging';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';
import type { FetchLike } from '@openlinker/shared/http';
import { ShippingProviderRejectionException } from '@openlinker/core/shipping';
import type { ShipXErrorBody } from '../../domain/types/inpost-shipx.types';
import { InpostUnauthorizedException } from '../../domain/exceptions/inpost-unauthorized.exception';
import { InpostForbiddenException } from '../../domain/exceptions/inpost-forbidden.exception';
import { InpostNetworkException } from '../../domain/exceptions/inpost-network.exception';
import { InpostAmbiguousWriteException } from '../../domain/exceptions/inpost-ambiguous-write.exception';
import type {
  IInpostHttpClient,
  InpostBinaryResponse,
  InpostRequestOptions,
} from './inpost-http-client.interface';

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

/** Caps the raw ShipX `message` echoed into the no-details warn log (#2805 review). */
const WARN_LOG_MESSAGE_MAX_LENGTH = 200;

/**
 * Internal marker for retryable transport failures (429 / 5xx / network).
 * Never escapes the client — the retry loop converts it to
 * `InpostNetworkException` once the budget is exhausted.
 */
class RetryableHttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'RetryableHttpError';
  }
}

export class InpostHttpClient implements IInpostHttpClient {
  private readonly logger = new Logger(InpostHttpClient.name);
  private readonly retryConfig: RetryConfig;
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly baseUrl: string,
    private readonly apiToken: string,
    fetchImpl: FetchLike,
    retryConfig?: Partial<RetryConfig>,
  ) {
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...retryConfig };
    this.fetchImpl = fetchImpl;
  }

  async request<T>(options: InpostRequestOptions): Promise<T> {
    return this.withRetry(options, (opts) => this.executeOnce<T>(opts));
  }

  async requestBinary(options: InpostRequestOptions): Promise<InpostBinaryResponse> {
    return this.withRetry(options, (opts) => this.executeBinaryOnce(opts));
  }

  /**
   * Shared retry loop: runs `exec` up to `maxRetries + 1` times, retrying only
   * on the internal `RetryableHttpError` marker (429 / 5xx / network), honoring
   * `Retry-After`, and converting an exhausted budget to `InpostNetworkException`.
   */
  private async withRetry<R>(
    options: InpostRequestOptions,
    exec: (options: InpostRequestOptions) => Promise<R>,
  ): Promise<R> {
    const requestId = randomUUID();
    let delay = this.retryConfig.initialDelayMs;

    for (let attempt = 0; attempt <= this.retryConfig.maxRetries; attempt++) {
      try {
        return await exec(options);
      } catch (error) {
        if (!(error instanceof RetryableHttpError)) {
          throw error;
        }
        if (attempt === this.retryConfig.maxRetries) {
          throw new InpostNetworkException(error.message, error);
        }
        const waitMs = error.retryAfterMs ?? this.jitter(delay);
        this.logger.warn(
          `ShipX ${options.method} ${options.path} failed (attempt ${attempt + 1}/${this.retryConfig.maxRetries + 1}); retrying in ${waitMs}ms [requestId=${requestId}]`,
        );
        await this.sleep(waitMs);
        delay = Math.min(delay * this.retryConfig.backoffMultiplier, this.retryConfig.maxDelayMs);
      }
    }

    // Unreachable: the final attempt either returns or throws above.
    throw new InpostNetworkException('ShipX request exhausted its retry budget');
  }

  private async executeOnce<T>(options: InpostRequestOptions): Promise<T> {
    const response = await this.fetchOnce(options);

    // Error handling runs FIRST (throws on !ok) so a binary call never feeds
    // bytes to the error parser and a JSON call never parses an error body as data.
    await this.throwIfNotOk(response, options);

    if (response.status === 204) {
      return undefined as T;
    }
    const text = await response.text();
    if (!text) {
      return undefined as T;
    }
    try {
      const data: unknown = JSON.parse(text);
      return data as T;
    } catch (error) {
      throw new InpostNetworkException('ShipX returned an unparseable response body', error);
    }
  }

  private async executeBinaryOnce(options: InpostRequestOptions): Promise<InpostBinaryResponse> {
    const response = await this.fetchOnce(options);
    await this.throwIfNotOk(response, options);

    const body = new Uint8Array(await response.arrayBuffer());
    return {
      body,
      contentType: response.headers.get('content-type')?.toLowerCase() ?? '',
    };
  }

  private async fetchOnce(options: InpostRequestOptions): Promise<Response> {
    const url = this.buildUrl(options.path, options.query);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      return await this.fetchImpl(url, {
        method: options.method,
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (isRateLimitWaitError(error)) {
        throw error;
      }
      const message = `ShipX network error: ${(error as Error).message}`;
      // A committed-but-lost response is indistinguishable from a real
      // failure here, so a non-idempotent call (an unmarked POST) must not
      // retry — see the class-level docblock (#3469).
      if (isRetryableAttempt(options)) {
        throw new RetryableHttpError(message);
      }
      // Raised as InpostAmbiguousWriteException, not the bare
      // InpostNetworkException (#3469 IMPORTANT-1 review): this client
      // refusing to retry only stops IT from re-sending the request — the
      // failure still propagates out of whatever job called it, and
      // SyncJobRunner retries a job-level failure by default when no
      // registered classifier says otherwise. InPost registered none, so an
      // ambiguous generateLabel failure used to be retried at the job level
      // and minted a second paid label — the duplicate #3469 exists to stop.
      throw new InpostAmbiguousWriteException(message, options.method, options.path, undefined, error);
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Map a non-ok ShipX response to the right domain exception. No-op on ok. */
  private async throwIfNotOk(response: Response, options: InpostRequestOptions): Promise<void> {
    if (response.ok) {
      return;
    }

    const errorBody = await this.safeParseError(response);
    const message =
      errorBody?.message ?? `ShipX ${options.method} ${options.path} failed (${response.status})`;

    if (response.status === 403) {
      // A valid token without access to this resource: kept distinct from a
      // bad token so it does not flag the connection for re-auth (#4459).
      throw new InpostForbiddenException(message);
    }
    if (response.status === 401) {
      throw new InpostUnauthorizedException(message);
    }
    if (response.status === 429) {
      // ShipX rejected the request without processing it — always retryable,
      // regardless of method or idempotency.
      throw new RetryableHttpError(
        message,
        response.status,
        parseRetryAfterMs(response.headers.get('retry-after')),
      );
    }
    if (response.status >= 500) {
      // Ambiguous — the request may have committed server-side. Retry only
      // when the call is idempotent (#3469).
      if (isRetryableAttempt(options)) {
        throw new RetryableHttpError(message, response.status);
      }
      // See the generateLabel-path comment above (#3469 IMPORTANT-1 review) —
      // InpostAmbiguousWriteException, not InpostNetworkException, so a
      // registered classifier can keep the job from retrying and re-sending
      // this same non-idempotent POST.
      throw new InpostAmbiguousWriteException(message, options.method, options.path, response.status);
    }
    const flatDetails = flattenShipXFieldErrors(errorBody?.details);
    // ShipX's `details` map is the primary classifier (it names the offending
    // FIELD). When it's empty — no field-level info at all, e.g. a purged/
    // unfetchable label document — fall back to ShipX's own short `error`
    // code, namespaced `shipx.{code}` (#2805 review) so this tier is
    // distinguishable from a field name at the value alone and can never
    // collide with one — a distinct tier from a field name so the caller
    // still gets a stable, non-null `providerCode` instead of `null` with
    // nothing but the carrier's generic prose message (#2804). `errorBody`
    // is an untrusted cast (`safeParseError`), so a non-string or blank
    // `error` is rejected rather than passed through as a code. The
    // namespace matches no `deriveRetryabilityClass` family convention
    // (`preflight.*` / `command.*` / `api.http-NNN`), so it classifies
    // `'unknown'` — unchanged from the pre-fallback `null` case.
    const shipxErrorCode =
      typeof errorBody?.error === 'string' && errorBody.error.trim().length > 0
        ? `shipx.${errorBody.error.trim()}`
        : null;
    const providerCode = firstDetailKey(flatDetails) ?? shipxErrorCode;
    if (Object.keys(flatDetails).length === 0) {
      // No field-level classifier available — log the resolved fallback (or
      // its absence) at warn so a `providerCode: null` case still leaves a
      // record of what ShipX actually said (#2804 review; mirrors the DPD
      // `dpd-shipping.adapter.ts` precedent for an unclassifiable rejection).
      // Never logs `errorBody.details` itself — it can echo a rejected
      // address fragment; `message` is truncated for the same reason, since
      // it sits one field over in the same untrusted body and can carry the
      // same kind of content for some ShipX validation shapes (#2805 review).
      this.logger.warn(
        `ShipX ${options.method} ${options.path} failed (${response.status}) with no field-level details; resolved providerCode=${String(providerCode)}, message=${message.slice(0, WARN_LOG_MESSAGE_MAX_LENGTH)}`,
      );
    }
    throw new ShippingProviderRejectionException(
      'inpost',
      providerCode,
      message,
      Object.keys(flatDetails).length > 0 ? { fieldErrors: flatDetails } : undefined,
    );
  }

  private buildUrl(path: string, query?: InpostRequestOptions['query']): string {
    const url = new URL(path, this.baseUrl);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined) {
          continue;
        }
        if (Array.isArray(value)) {
          // ShipX list params use the Rails bracket form (`shipment_ids[]=1`).
          for (const item of value) {
            url.searchParams.append(`${key}[]`, String(item));
          }
        } else {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  private async safeParseError(response: Response): Promise<ShipXErrorBody | undefined> {
    try {
      const text = await response.text();
      if (!text) {
        return undefined;
      }
      const data: unknown = JSON.parse(text);
      return data as ShipXErrorBody;
    } catch {
      return undefined;
    }
  }

  private jitter(delayMs: number): number {
    return Math.round(delayMs * (0.5 + Math.random() * 0.5));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const seconds = Number(header);
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

/**
 * Whether an ambiguous failure (network/timeout, ambiguous 5xx) is safe to
 * auto-retry for this call. `GET`/`DELETE` are idempotent by HTTP semantics;
 * `POST` needs an explicit `options.idempotent` opt-in (#3469 — DPD/KSeF
 * precedent). `429` is handled separately and is always retryable.
 */
function isRetryableAttempt(options: InpostRequestOptions): boolean {
  return options.method === 'GET' || options.method === 'DELETE' || options.idempotent === true;
}

/**
 * Pick the first field key from a (flattened) ShipX per-field error map to use
 * as the rejection's `providerCode`. The closest thing ShipX surfaces to a
 * typed error code is the field that triggered the rejection (e.g.
 * `'target_point'`, `'sender'`, `'parcels'`). Returns `null` when no details
 * are available.
 *
 * `providerCode` therefore carries one of two distinct tiers depending on
 * which classifier answered: a ShipX FIELD NAME from this function, or a
 * `shipx.`-namespaced ShipX ERROR CODE (e.g. `'shipx.not_found'`,
 * `'shipx.validation_failed'`) from the `errorBody.error` fallback in
 * `throwIfNotOk` when no field-level details exist (#2804, namespaced per
 * #2805 review). The namespace is what makes the tier readable from the
 * value alone — a consumer matching on `providerCode` can distinguish a
 * bare field name from a `shipx.*` error code, and the prefix rules out a
 * collision with a ShipX field name at the same key.
 */
function firstDetailKey(
  details: Record<string, readonly string[]> | undefined,
): string | null {
  if (!details) return null;
  const keys = Object.keys(details);
  return keys.length > 0 ? keys[0] : null;
}

/**
 * Normalise ShipX's `details` map to a single flat, leaf-keyed
 * `{ field: string[] }` shape. ShipX uses two shapes depending on the
 * rejected field (confirmed live against the sandbox, #1807):
 *
 * - flat, for simple top-level fields: `{ name: ["required"] }`
 * - nested, for compound/array request fields: `{ custom_attributes: [{
 *   target_point: ["does_not_exist"] }] }` — a paczkomat rejection surfaces
 *   this way because `target_point` lives inside `custom_attributes` on the
 *   wire (`buildLockerRequest`).
 *
 * Without this normalisation, `firstDetailKey` picked the *outer* key
 * (`'custom_attributes'`) instead of the actual offending field
 * (`'target_point'`), which broke the `target_point` → "pick another locker"
 * re-tag in `InpostShippingAdapter.generateLabel` (#885) for exactly the case
 * it was built for.
 *
 * Messages for a repeated leaf key (the same field rejected across multiple
 * array items, or a flat top-level key that also appears nested) are merged
 * rather than overwritten, so the FE's `StructuredErrorList` (#1812) shows
 * every rejected sub-field instead of just the last one seen.
 *
 * Nesting is flattened exactly one level deep — the only two shapes ShipX is
 * confirmed to emit live (#1807). A hypothetical doubly-nested `details`
 * (`{ a: [{ b: [{ c: [...] }] }] }`) is a conscious non-goal: the inner value
 * is an array of objects, fails the string-array guard, and is dropped rather
 * than recursed, so no unproven shape is over-generalised for.
 */
function flattenShipXFieldErrors(
  details: ShipXErrorBody['details'],
): Record<string, readonly string[]> {
  if (!details) return {};
  const flat: Record<string, string[]> = {};
  const mergeInto = (fieldKey: string, messages: readonly string[]): void => {
    flat[fieldKey] = [...(flat[fieldKey] ?? []), ...messages];
  };
  for (const [key, value] of Object.entries(details)) {
    if (!Array.isArray(value)) {
      continue;
    }
    if (value.every((item): item is string => typeof item === 'string')) {
      mergeInto(key, value);
      continue;
    }
    for (const item of value) {
      if (item === null || typeof item !== 'object') {
        continue;
      }
      const nestedFieldErrors = item as Record<string, unknown>;
      for (const [nestedKey, nestedValue] of Object.entries(nestedFieldErrors)) {
        if (Array.isArray(nestedValue) && nestedValue.every((m) => typeof m === 'string')) {
          mergeInto(nestedKey, nestedValue as readonly string[]);
        }
      }
    }
  }
  return flat;
}

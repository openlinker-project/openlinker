/**
 * Furgonetka HTTP Client
 *
 * The REST transport for one connection, over the connection-bound `fetch`
 * from `host.http.forConnection` (so `config.rateLimit` applies). Every call
 * sends the bearer token and `Accept: application/vnd.furgonetka.v1+json`;
 * `Content-Type` of the same value is sent ONLY with a body (a bodiless GET
 * carrying it gets 400 "JSON decode error"); `X-Company-Id` is sent when the
 * connection names a company.
 *
 * Errors:
 *   - 401 "Error company authentication" -> `FurgonetkaCompanyMismatchException`
 *     (a config error; no refresh is spent on it);
 *   - any other 401 -> one forced token refresh and one retry (safe even for a
 *     write: a 401 means nothing was processed), then
 *     `FurgonetkaUnauthorizedException`;
 *   - 429 -> `FurgonetkaRateLimitException` with `Retry-After`;
 *   - 5xx or no answer on a write not marked idempotent ->
 *     `FurgonetkaAmbiguousWriteException` (it may have committed; never retried);
 *   - other non-2xx -> `FurgonetkaApiException` with the parsed `errors[]`;
 *   - no answer on a GET / DELETE / idempotent write -> `FurgonetkaNetworkException`.
 *
 * No inline retries: transient failures are retried by the job runner, which
 * the retry classifier tells which ones are safe.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/http
 */
import type { FetchLike } from '@openlinker/shared/http';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';

import { FURGONETKA_MEDIA_TYPE } from '../../furgonetka.constants';
import { FurgonetkaAmbiguousWriteException } from '../../domain/exceptions/furgonetka-ambiguous-write.exception';
import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaCompanyMismatchException } from '../../domain/exceptions/furgonetka-company-mismatch.exception';
import { FurgonetkaNetworkException } from '../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaRateLimitException } from '../../domain/exceptions/furgonetka-rate-limit.exception';
import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';
import {
  describeFurgonetkaErrors,
  isFurgonetkaCompanyAuthRefusal,
  parseFurgonetkaErrors,
} from '../../domain/policies/furgonetka-error-body.policy';
import type {
  FurgonetkaBinaryResponse,
  FurgonetkaWriteOptions,
  IFurgonetkaHttpClient,
} from './furgonetka-http-client.interface';

export const FURGONETKA_REQUEST_TIMEOUT_MS = 30_000;

/** What the client needs from the token provider. */
export interface FurgonetkaTokenSource {
  get(): Promise<string>;
  renewAfterRejection(rejectedToken: string): Promise<string>;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface Call {
  readonly method: Method;
  readonly path: string;
  readonly body?: unknown;
  readonly idempotent: boolean;
}

export class FurgonetkaHttpClient implements IFurgonetkaHttpClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tokens: FurgonetkaTokenSource,
    private readonly fetchImpl: FetchLike,
    private readonly companyId: number | null,
    private readonly connectionId?: string,
  ) {}

  async get<T>(path: string): Promise<T> {
    return this.json<T>(await this.send({ method: 'GET', path, idempotent: true }));
  }

  async post<T>(path: string, body: unknown, options?: FurgonetkaWriteOptions): Promise<T> {
    return this.json<T>(await this.send({ method: 'POST', path, body, idempotent: options?.idempotent === true }));
  }

  async put<T>(path: string, body: unknown, options?: FurgonetkaWriteOptions): Promise<T> {
    return this.json<T>(await this.send({ method: 'PUT', path, body, idempotent: options?.idempotent === true }));
  }

  async delete(path: string): Promise<void> {
    await this.send({ method: 'DELETE', path, idempotent: true });
  }

  async getBinary(path: string): Promise<FurgonetkaBinaryResponse> {
    return this.binary(await this.send({ method: 'GET', path, idempotent: true }));
  }

  async postBinary(path: string, body: unknown, options?: FurgonetkaWriteOptions): Promise<FurgonetkaBinaryResponse> {
    return this.binary(await this.send({ method: 'POST', path, body, idempotent: options?.idempotent === true }));
  }

  /** Sends the call and returns a 2xx response; everything else becomes an exception. */
  private async send(call: Call): Promise<Response> {
    const token = await this.tokens.get();
    let response = await this.fetchOnce(call, token);
    if (response.status === 401) {
      await this.throwIfCompanyRefusal(response);
      response = await this.fetchOnce(call, await this.tokens.renewAfterRejection(token));
      if (response.status === 401) {
        await this.throwIfCompanyRefusal(response);
        throw new FurgonetkaUnauthorizedException(
          `Furgonetka refused the access token for ${call.method} ${call.path} after a refresh`,
          this.connectionId,
        );
      }
    }
    if (response.ok) {
      return response;
    }
    const text = await response.text().catch(() => '');
    const errors = parseFurgonetkaErrors(text);
    const detail = describeFurgonetkaErrors(errors);
    const message = `Furgonetka ${call.method} ${call.path} answered HTTP ${response.status}${detail ? `: ${detail}` : ''}`;
    const retryAfter = parseRetryAfterSeconds(response.headers.get('retry-after'));
    if (response.status === 429) {
      throw new FurgonetkaRateLimitException(message, retryAfter, errors);
    }
    if (response.status >= 500 && !call.idempotent) {
      throw new FurgonetkaAmbiguousWriteException(message, call.method, call.path, response.status);
    }
    throw new FurgonetkaApiException(response.status, errors, message, retryAfter);
  }

  private async fetchOnce(call: Call, token: string): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: FURGONETKA_MEDIA_TYPE,
    };
    const hasBody = call.body !== undefined;
    if (hasBody) {
      headers['Content-Type'] = FURGONETKA_MEDIA_TYPE;
    }
    if (this.companyId !== null) {
      headers['X-Company-Id'] = String(this.companyId);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FURGONETKA_REQUEST_TIMEOUT_MS);
    try {
      return await this.fetchImpl(`${this.baseUrl}${call.path}`, {
        method: call.method,
        headers,
        body: hasBody ? JSON.stringify(call.body) : undefined,
        signal: controller.signal,
      });
    } catch (error) {
      if (isRateLimitWaitError(error)) {
        throw error;
      }
      const reason = controller.signal.aborted
        ? `timed out after ${FURGONETKA_REQUEST_TIMEOUT_MS}ms`
        : error instanceof Error
          ? error.message
          : String(error);
      const message = `Furgonetka ${call.method} ${call.path} got no answer: ${reason}`;
      if (!call.idempotent) {
        throw new FurgonetkaAmbiguousWriteException(message, call.method, call.path, null, error);
      }
      throw new FurgonetkaNetworkException(message, error);
    } finally {
      clearTimeout(timer);
    }
  }

  private async throwIfCompanyRefusal(response: Response): Promise<void> {
    const text = await response.text().catch(() => '');
    if (isFurgonetkaCompanyAuthRefusal(parseFurgonetkaErrors(text))) {
      throw new FurgonetkaCompanyMismatchException(this.companyId, this.connectionId);
    }
  }

  private async json<T>(response: Response): Promise<T> {
    const text = await response.text();
    if (response.status === 204 || text.length === 0) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new FurgonetkaNetworkException('Furgonetka answered with an unreadable JSON body', error);
    }
  }

  private async binary(response: Response): Promise<FurgonetkaBinaryResponse> {
    return {
      status: response.status,
      contentType: response.headers.get('content-type')?.toLowerCase() ?? '',
      bytes: response.status === 204 ? new Uint8Array(0) : new Uint8Array(await response.arrayBuffer()),
    };
  }
}

function parseRetryAfterSeconds(header: string | null): number | null {
  if (header === null) {
    return null;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds;
  }
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - Date.now()) / 1000)) : null;
}

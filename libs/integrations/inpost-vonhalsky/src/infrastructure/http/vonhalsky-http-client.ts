/**
 * InPost Von Halsky HTTP Client
 *
 * The API transport of one connection, over the connection-bound `fetch`, so
 * `config.rateLimit` applies.
 *
 * Errors:
 *   - 401: one new login and one more try, also for a write, because a 401
 *     means that nothing was processed. A second 401 is
 *     `VonHalskyAuthenticationException`;
 *   - 403 without a body on an organization path:
 *     `VonHalskyOrganizationAccessException`;
 *   - 403 `FORBIDDEN`: `VonHalskyMissingScopeException`;
 *   - 5xx, a lost answer or an unreadable answer on a write that is not marked
 *     `idempotent`: `VonHalskyAmbiguousWriteException`;
 *   - any other refusal: `VonHalskyApiException`, with `Retry-After`.
 *
 * Only a read is repeated here, and only after a network failure, 500, 502 or
 * 504. A 429 and a 503 leave at once, so the job runner can wait without
 * blocking a worker.
 *
 * Never call `/organizations` without an id: with this login it answers 401,
 * which would look like rejected keys.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */
import { isRequestNotSentError, type FetchLike } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyAmbiguousWriteException } from '../../domain/exceptions/vonhalsky-ambiguous-write.exception';
import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyMissingScopeException } from '../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyNetworkException } from '../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyOrganizationAccessException } from '../../domain/exceptions/vonhalsky-organization-access.exception';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  describeVonHalskyErrorBody,
  parseVonHalskyErrorBody,
} from '../../domain/policies/vonhalsky-error-body.policy';
import { requiredVonHalskyScope } from '../../domain/policies/vonhalsky-scope.policy';
import type { VonHalskyTokenSource } from './vonhalsky-access-token.provider';
import { fetchVonHalsky, type VonHalskyRawAnswer } from './vonhalsky-fetch';
import type {
  IVonHalskyHttpClient,
  VonHalskyPatchOptions,
  VonHalskyQuery,
  VonHalskyReadOptions,
  VonHalskyWriteOptions,
} from './vonhalsky-http-client.interface';

export const VONHALSKY_REQUEST_TIMEOUT_MS = 30_000;

/** Waits before the second and the third try of a read. */
export const VONHALSKY_READ_RETRY_DELAYS_MS: readonly number[] = [300, 1_200];

const REPEATABLE_READ_STATUSES: ReadonlySet<number> = new Set([500, 502, 504]);

export interface VonHalskyHttpClientSettings {
  readonly connectionId: string;
  readonly apiBaseUrl: string;
  readonly organizationId: string;
  /** Empty turns repeated reads off. */
  readonly readRetryDelaysMs?: readonly number[];
}

interface Call {
  readonly method: 'GET' | 'POST' | 'PATCH';
  readonly path: string;
  readonly query?: VonHalskyQuery;
  readonly body?: unknown;
  readonly contentType?: string;
  /** Sending it twice is safe. Always true for a read. */
  readonly repeatable: boolean;
}

export class VonHalskyHttpClient implements IVonHalskyHttpClient {
  private readonly logger = new Logger(VonHalskyHttpClient.name);
  private readonly readRetryDelaysMs: readonly number[];

  constructor(
    private readonly settings: VonHalskyHttpClientSettings,
    private readonly tokens: VonHalskyTokenSource,
    private readonly fetchImpl: FetchLike,
  ) {
    this.readRetryDelaysMs = settings.readRetryDelaysMs ?? VONHALSKY_READ_RETRY_DELAYS_MS;
  }

  async get(
    path: string,
    query?: VonHalskyQuery,
    { retry = true }: VonHalskyReadOptions = {},
  ): Promise<unknown> {
    const call: Call = { method: 'GET', path, query, repeatable: true };
    for (const delayMs of retry ? this.readRetryDelaysMs : []) {
      try {
        return await this.send(call);
      } catch (error) {
        if (!isRepeatableReadFailure(error)) {
          throw error;
        }
        this.logger.warn(
          `${describeCall(call)} failed, next try in ${delayMs}ms ` +
            `[connectionId=${this.settings.connectionId}]: ${error.message}`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    return this.send(call);
  }

  post(path: string, body: unknown, options: VonHalskyWriteOptions = {}): Promise<unknown> {
    return this.send({
      method: 'POST',
      path,
      body,
      contentType: 'application/json',
      repeatable: options.idempotent === true,
    });
  }

  patch(path: string, body: unknown, options: VonHalskyPatchOptions = {}): Promise<unknown> {
    return this.send({
      method: 'PATCH',
      path,
      body,
      contentType: options.mergePatch === true ? 'application/merge-patch+json' : 'application/json',
      repeatable: options.idempotent === true,
    });
  }

  private async send(call: Call): Promise<unknown> {
    const token = await this.tokens.get();
    let answer = await this.attempt(call, token);
    if (answer.status === 401) {
      this.tokens.invalidate(token);
      answer = await this.attempt(call, await this.tokens.get());
    }
    if (!answer.ok) {
      throw this.toException(call, answer);
    }
    if (answer.text.trim().length === 0) {
      return undefined;
    }
    try {
      return JSON.parse(answer.text) as unknown;
    } catch {
      if (!call.repeatable) {
        throw new VonHalskyAmbiguousWriteException(
          `${describeCall(call)} was accepted, but its answer cannot be read`,
          answer.status,
        );
      }
      throw new VonHalskyUnreadableAnswerException(`${describeCall(call)} did not return JSON`);
    }
  }

  private async attempt(call: Call, token: string): Promise<VonHalskyRawAnswer> {
    try {
      return await fetchVonHalsky(
        this.fetchImpl,
        this.buildUrl(call),
        {
          method: call.method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'Accept-Language': 'pl',
            ...(call.contentType === undefined ? {} : { 'Content-Type': call.contentType }),
          },
          body: call.body === undefined ? undefined : JSON.stringify(call.body),
        },
        VONHALSKY_REQUEST_TIMEOUT_MS,
        describeCall(call),
      );
    } catch (error) {
      if (
        error instanceof VonHalskyNetworkException &&
        !call.repeatable &&
        !isRequestNotSentError(error)
      ) {
        throw new VonHalskyAmbiguousWriteException(error.message, null, error.timedOut, error);
      }
      throw error;
    }
  }

  /** Plain concatenation: `new URL('/v1/...', base)` would drop the base's `/inpsa` prefix. */
  private buildUrl(call: Call): string {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(call.query ?? {})) {
      if (value !== undefined) {
        query.set(name, String(value));
      }
    }
    const suffix = query.toString();
    return `${this.settings.apiBaseUrl}${call.path}${suffix.length > 0 ? `?${suffix}` : ''}`;
  }

  private toException(call: Call, answer: VonHalskyRawAnswer): Error {
    const { status } = answer;
    const body = parseVonHalskyErrorBody(answer.text);
    const said = describeVonHalskyErrorBody(body);
    const message = `${describeCall(call)} answered HTTP ${status}${said.length > 0 ? `: ${said}` : ''}`;

    if (status === 401) {
      return new VonHalskyAuthenticationException(
        `InPost Von Halsky refused a token it had just issued. ${message}`,
      );
    }
    if (status === 403 && body.empty && this.isOrganizationPath(call.path)) {
      return new VonHalskyOrganizationAccessException(this.settings.organizationId);
    }
    if (status === 403 && body.code === 'FORBIDDEN') {
      return new VonHalskyMissingScopeException(message, requiredVonHalskyScope(call.method, call.path));
    }
    if (status >= 500 && !call.repeatable) {
      return new VonHalskyAmbiguousWriteException(message, status);
    }
    return new VonHalskyApiException(status, message, {
      errorCode: body.code,
      details: body.details,
      retryAfterSeconds: answer.retryAfterSeconds,
    });
  }

  private isOrganizationPath(path: string): boolean {
    return path.includes(`/organizations/${encodeURIComponent(this.settings.organizationId)}`);
  }
}

/** Method and path only. A query can hold an id or a date the log does not need. */
function describeCall(call: Pick<Call, 'method' | 'path'>): string {
  return `InPost Von Halsky ${call.method} ${call.path.split('?')[0]}`;
}

function isRepeatableReadFailure(
  error: unknown,
): error is VonHalskyNetworkException | VonHalskyApiException {
  return (
    error instanceof VonHalskyNetworkException ||
    (error instanceof VonHalskyApiException && REPEATABLE_READ_STATUSES.has(error.statusCode))
  );
}

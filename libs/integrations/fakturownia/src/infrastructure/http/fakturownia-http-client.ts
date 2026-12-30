/**
 * Fakturownia HTTP Client
 *
 * Fetch wrapper for one account's REST API. The token goes in the
 * `Authorization` header, never in the URL, and neither the token nor a request
 * or response body is ever logged. Redirects are not followed: Fakturownia
 * answers 302 for a KSeF file that does not exist yet, and following it would
 * return an HTML page as if it were the file.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/http
 * @implements {IFakturowniaHttpClient}
 */
import type { LoggerPort } from '@openlinker/shared/logging';
import { isProvablyUnsentTransportError, type FetchLike } from '@openlinker/shared/http';
import { FakturowniaApiError } from '../../domain/exceptions/fakturownia-api.error';
import { fakturowniaBaseUrl } from '../../domain/policies/fakturownia-subdomain.policy';
import type {
  FakturowniaBinaryResponse,
  IFakturowniaHttpClient,
} from './fakturownia-http-client.interface';

/**
 * Per request. An ambiguous create is followed by one lookup, so two of these
 * must stay under core's 120 s ceiling for one provider call.
 */
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BINARY_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_FIELDS_IN_REASON = 5;

export interface FakturowniaHttpClientConfig {
  subdomain: string;
  apiToken: string;
}

/**
 * The field names a 422 refused, e.g. `buyer_tax_no`. Only KEYS are read:
 * messages may echo submitted values, keys are Fakturownia's own schema.
 */
export function fakturowniaRejectedFields(body: unknown): string[] {
  const message = isObject(body) ? body.message : undefined;
  if (!isObject(message)) return [];
  return Object.keys(message).filter((key) => /^[A-Za-z0-9_.]+$/.test(key));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectionReason(status: number, body: unknown): string | undefined {
  if (status === 401) {
    return 'Fakturownia refused the API token. Check the token and the account subdomain on the connection.';
  }
  if (status !== 422) return undefined;
  const fields = fakturowniaRejectedFields(body)
    .slice(0, MAX_FIELDS_IN_REASON)
    .map((field) =>
      // "tax id" is the wording core recognises as a buyer tax id problem.
      field === 'buyer_tax_no' ? 'buyer_tax_no (buyer tax id)' : field
    );
  return fields.length > 0 ? `Fakturownia refused these fields: ${fields.join(', ')}.` : undefined;
}

export class FakturowniaHttpClient implements IFakturowniaHttpClient {
  private readonly baseUrl: string;

  constructor(
    private readonly config: FakturowniaHttpClientConfig,
    private readonly logger: LoggerPort,
    private readonly fetchImpl: FetchLike
  ) {
    this.baseUrl = fakturowniaBaseUrl(config.subdomain);
  }

  async get<T>(path: string, query?: Record<string, string>): Promise<T> {
    return this.requestJson<T>('GET', path, { query });
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return this.requestJson<T>('POST', path, { body });
  }

  async getBinary(
    path: string,
    query?: Record<string, string>
  ): Promise<FakturowniaBinaryResponse | null> {
    return this.send('GET', path, { query }, async (res) => {
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        return null;
      }
      if (!res.ok) throw this.toApiError('GET', path, res.status, await this.readJson(res));
      return {
        data: await this.readCapped(res, path),
        contentType: res.headers.get('content-type') ?? 'application/octet-stream',
      };
    });
  }

  private async requestJson<T>(
    method: string,
    path: string,
    options: { query?: Record<string, string>; body?: unknown }
  ): Promise<T> {
    return this.send(method, path, options, async (res) => {
      const body = await this.readJson(res);
      if (!res.ok) throw this.toApiError(method, path, res.status, body);
      if (body === undefined) {
        throw new FakturowniaApiError(
          `Fakturownia ${method} ${path} answered ${res.status} without JSON`,
          res.status,
          // The write may have happened; only the answer is unreadable.
          { failureMode: 'in-doubt' }
        );
      }
      return body as T;
    });
  }

  /** The timeout covers the body read too, so it is cleared only after `read`. */
  private async send<R>(
    method: string,
    path: string,
    options: { query?: Record<string, string>; body?: unknown },
    read: (res: Response) => Promise<R>
  ): Promise<R> {
    const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}${query}`, {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.config.apiToken}`,
          Accept: 'application/json',
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      return await read(res);
    } catch (error) {
      if (error instanceof FakturowniaApiError) throw error;
      const timedOut = controller.signal.aborted;
      this.logger.warn(`Fakturownia ${method} ${path} ${timedOut ? 'timed out' : 'failed'}`);
      throw new FakturowniaApiError(
        `Fakturownia ${method} ${path} ${timedOut ? 'timed out' : 'did not complete'}`,
        null,
        {
          failureMode: isProvablyUnsentTransportError(error) ? 'rejected' : 'in-doubt',
          cause: error,
        }
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private toApiError(
    method: string,
    path: string,
    status: number,
    body: unknown
  ): FakturowniaApiError {
    this.logger.warn(`Fakturownia ${method} ${path} -> ${status}`);
    return new FakturowniaApiError(
      `Fakturownia ${method} ${path} failed with status ${status}`,
      status,
      { responseBody: body, reason: rejectionReason(status, body) }
    );
  }

  private async readJson(res: Response): Promise<unknown> {
    try {
      return JSON.parse(await res.text()) as unknown;
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  private async readCapped(res: Response, path: string): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BINARY_RESPONSE_BYTES) {
        await reader.cancel();
        throw new FakturowniaApiError(
          `Fakturownia GET ${path} exceeds the ${MAX_BINARY_RESPONSE_BYTES}-byte cap`,
          res.status
        );
      }
      chunks.push(value);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
}

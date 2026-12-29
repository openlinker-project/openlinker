/**
 * Infakt HTTP Client
 *
 * Thin fetch wrapper for Infakt REST API v3. Attaches the `X-inFakt-ApiKey`
 * header on every request. Throws `InfaktApiError` on non-2xx responses so the
 * adapter can distinguish transport errors from provider rejections.
 *
 * @module libs/integrations/infakt/src/infrastructure/http
 * @implements {IInfaktHttpClient}
 */
import { missingPermissionErrorText } from '@openlinker/core/integrations';
import type { LoggerPort } from '@openlinker/shared/logging';
import type { FetchLike } from '@openlinker/shared/http';
import { InfaktApiError } from '../../domain/exceptions/infakt-api.error';
import { INFAKT_DEFAULT_BASE_URL } from '../../domain/policies/infakt-base-url.policy';
import type { IInfaktHttpClient, InfaktBinaryResponse } from './infakt-http-client.interface';

/**
 * inFakt's own name for each API resource the adapters call, keyed by the
 * first path segment (#4459). A 403 on one of them names the resource, so the
 * Health tab can say which area the account withholds.
 */
export const INFAKT_RESOURCE_LABELS: Readonly<Record<string, string>> = {
  clients: 'Kontrahenci',
  invoices: 'Faktury',
  corrective_invoices: 'Faktury korygujące',
  bank_accounts: 'Rachunki bankowe',
};

/** The error message for a failed call; a 403 on a known resource leads with the withheld permission. */
export function infaktErrorMessage(path: string, status: number, detail: string): string {
  if (status !== 403) return detail;
  const code = path.replace(/^\//, '').replace(/^async\//, '').split(/[/.?]/)[0];
  const label = INFAKT_RESOURCE_LABELS[code];
  return label === undefined ? detail : missingPermissionErrorText({ label, code }, detail);
}

/**
 * The field names inFakt refused in a 4xx validation body (#4624), e.g.
 * `{"errors": {"services": [{"tax_symbol": ["..."]}]}}` gives
 * `services.tax_symbol`. Only KEYS are read: messages can echo submitted
 * values (a buyer's tax id or address), keys are inFakt's own schema.
 * Array positions are dropped, duplicates removed, at most five names.
 */
export function infaktRejectedFields(body: unknown): string[] {
  const errors = typeof body === 'object' && body !== null ? (body as { errors?: unknown }).errors : undefined;
  const found = new Set<string>();
  const walk = (node: unknown, path: string): void => {
    if (found.size >= 5) return;
    if (Array.isArray(node)) {
      if (node.every((item) => typeof item === 'string')) {
        if (path !== '') found.add(path);
        return;
      }
      for (const item of node) walk(item, path);
      return;
    }
    if (typeof node === 'object' && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (/^[A-Za-z0-9_]+$/.test(key)) walk(value, path === '' ? key : `${path}.${key}`);
      }
      return;
    }
    if (path !== '') found.add(path);
  };
  walk(errors, '');
  return [...found];
}

/** The InfaktApiError for a non-2xx JSON answer, naming refused fields when inFakt listed them. */
function apiError(path: string, status: number, body: unknown, detail: string): InfaktApiError {
  const fields = status >= 400 && status < 500 && status !== 403 && status !== 429 ? infaktRejectedFields(body) : [];
  if (fields.length === 0) {
    return new InfaktApiError(infaktErrorMessage(path, status, detail), status, body);
  }
  return new InfaktApiError(
    infaktErrorMessage(path, status, detail),
    status,
    body,
    `inFakt refused these fields: ${fields.join(', ')}.`,
    undefined,
    true,
  );
}

export interface InfaktHttpClientConfig {
  apiKey: string;
  baseUrl?: string;
}

/**
 * Cap on a binary response body (e.g. an invoice PDF). Mirrors the KSeF HTTP
 * client's `MAX_BINARY_RESPONSE_BYTES` — the running total is enforced as
 * chunks stream in, so an oversized or mendacious `Content-Length` can't
 * drive an unbounded buffered read into memory.
 */
const MAX_BINARY_RESPONSE_BYTES = 10 * 1024 * 1024;

export class InfaktHttpClient implements IInfaktHttpClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  /**
   * `fetchImpl` is **required**, deliberately (mirrors AllegroHttpClient /
   * KsefHttpClient, #1810 follow-up). An optional `fetchImpl ?? globalThis.fetch`
   * default would satisfy the type checker but reintroduce an unmetered escape
   * hatch the moment a caller forgets to pass one — silently bypassing the
   * connection-bound rate limiter. Every production call site (the adapter
   * factory, the connection tester) already injects a transport; only tests
   * need to pass a fake explicitly.
   */
  constructor(
    private readonly config: InfaktHttpClientConfig,
    private readonly logger: LoggerPort,
    fetchImpl: FetchLike,
  ) {
    this.baseUrl = config.baseUrl?.replace(/\/$/, '') ?? INFAKT_DEFAULT_BASE_URL;
    this.fetchImpl = fetchImpl;
  }

  async get<T>(path: string, query?: Record<string, string>): Promise<T> {
    const url = this.buildUrl(path, query);
    const res = await this.fetchImpl(url, { headers: this.headers() });
    return this.parse<T>(res, 'GET', path);
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    const url = this.buildUrl(path);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return this.parse<T>(res, 'POST', path);
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    const url = this.buildUrl(path);
    const res = await this.fetchImpl(url, {
      method: 'PUT',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return this.parse<T>(res, 'PUT', path);
  }

  /**
   * POST that triggers a provider-side effect with no meaningful response
   * body to deserialize (#1797) — e.g. `deliver_via_email.json`, a
   * fire-and-forget async trigger that replies `202 Accepted` with an empty
   * body. Unlike `post<T>()`, this never attempts to JSON-parse a successful
   * response (whatever shape/emptiness it has), so `IInfaktHttpClient`'s
   * typed `get`/`post`/`put` keep their honest `Promise<T>` (never
   * `undefined`) contract for endpoints that really do return content. A
   * non-2xx response still throws `InfaktApiError` with the same shape
   * `parse()` produces (JSON body when parseable, else the raw text).
   */
  async postForEffect(path: string, body: unknown): Promise<void> {
    const url = this.buildUrl(path);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return;
    }
    const text = await res.text();
    let parsedBody: unknown = text;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      // Keep the raw text — Infakt error bodies aren't guaranteed JSON.
    }
    // Don't log the response body — see the same note in `parse()`.
    this.logger.warn(`Infakt API POST ${path} → ${res.status}`);
    throw apiError(path, res.status, parsedBody, `Infakt API POST ${path} failed with status ${res.status}`);
  }

  async getBinary(path: string, query?: Record<string, string>): Promise<InfaktBinaryResponse> {
    const url = this.buildUrl(path, query);
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) {
      const text = await res.text();
      this.logger.warn(`Infakt API GET ${path} → ${res.status}`);
      throw new InfaktApiError(
        infaktErrorMessage(path, res.status, `Infakt API GET ${path} failed with status ${res.status}`),
        res.status,
        text,
      );
    }
    const data = await this.readBinaryBodyCapped(res, url);
    return { data, contentType: res.headers.get('content-type') ?? '' };
  }

  private async readBinaryBodyCapped(res: Response, url: string): Promise<Uint8Array> {
    const body = res.body;
    if (!body) {
      return new Uint8Array(0);
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BINARY_RESPONSE_BYTES) {
        await reader.cancel();
        throw new InfaktApiError(
          `Infakt binary response for ${url} exceeds the ${MAX_BINARY_RESPONSE_BYTES}-byte cap`,
          res.status,
          null,
        );
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }

  private buildUrl(path: string, query?: Record<string, string>): string {
    const base = `${this.baseUrl}/${path.replace(/^\//, '')}`;
    if (!query || Object.keys(query).length === 0) return base;
    return `${base}?${new URLSearchParams(query).toString()}`;
  }

  private headers(): Record<string, string> {
    return { 'X-inFakt-ApiKey': this.config.apiKey };
  }

  private async parse<T>(res: Response, method: string, path: string): Promise<T> {
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new InfaktApiError(
        infaktErrorMessage(path, res.status, `Infakt API ${method} ${path} returned non-JSON (${res.status})`),
        res.status,
        text,
      );
    }
    if (!res.ok) {
      // Don't log the response body — Infakt error payloads can echo back
      // buyer PII (name, NIP, address) submitted in the request. The full
      // body still reaches the caller via InfaktApiError.responseBody.
      this.logger.warn(`Infakt API ${method} ${path} → ${res.status}`);
      throw apiError(path, res.status, json, `Infakt API ${method} ${path} failed with status ${res.status}`);
    }
    return json as T;
  }
}

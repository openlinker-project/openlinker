/**
 * Fake Fakturownia HTTP Client
 *
 * In-memory `IFakturowniaHttpClient` for the adapter specs: answers are queued
 * per `METHOD path` and every call is recorded.
 *
 * @module libs/integrations/fakturownia/src/testing
 */
import type {
  FakturowniaBinaryResponse,
  IFakturowniaHttpClient,
} from '../infrastructure/http/fakturownia-http-client.interface';

export interface RecordedCall {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

export class FakeFakturowniaHttpClient implements IFakturowniaHttpClient {
  readonly calls: RecordedCall[] = [];
  private readonly answers = new Map<string, unknown[]>();

  /** Queue an answer; an `Error` rejects. */
  on(method: 'GET' | 'POST' | 'BINARY', path: string, answer: unknown): this {
    const key = `${method} ${path}`;
    this.answers.set(key, [...(this.answers.get(key) ?? []), answer]);
    return this;
  }

  get<T>(path: string, query?: Record<string, string>): Promise<T> {
    return this.answer<T>({ method: 'GET', path, query });
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return this.answer<T>({ method: 'POST', path, body });
  }

  getBinary(
    path: string,
    query?: Record<string, string>
  ): Promise<FakturowniaBinaryResponse | null> {
    return this.answer({ method: 'BINARY', path, query });
  }

  private answer<T>(call: RecordedCall): Promise<T> {
    this.calls.push(call);
    const queue = this.answers.get(`${call.method} ${call.path}`);
    if (!queue?.length) {
      return Promise.reject(new Error(`No answer queued for ${call.method} ${call.path}`));
    }
    const next = queue.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next as T);
  }
}

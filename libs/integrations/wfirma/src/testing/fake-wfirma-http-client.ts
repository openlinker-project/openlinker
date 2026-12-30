/**
 * Fake wFirma HTTP Client
 *
 * In-memory `IWfirmaHttpClient` for the adapter specs: answers are queued per
 * path and every call is recorded.
 *
 * @module libs/integrations/wfirma/src/testing
 */
import type { IWfirmaHttpClient } from '../infrastructure/http/wfirma-http-client.interface';

export interface RecordedCall {
  path: string;
  body?: Record<string, unknown>;
}

export class FakeWfirmaHttpClient implements IWfirmaHttpClient {
  readonly companyId = '55';
  readonly calls: RecordedCall[] = [];
  private readonly answers = new Map<string, unknown[]>();

  /** Queue an answer; an `Error` rejects. */
  on(path: string, answer: unknown): this {
    this.answers.set(path, [...(this.answers.get(path) ?? []), answer]);
    return this;
  }

  call(path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.answer({ path, body });
  }

  download(path: string, body?: Record<string, unknown>): Promise<Uint8Array> {
    return this.answer({ path, body });
  }

  private answer<T>(call: RecordedCall): Promise<T> {
    this.calls.push(call);
    const queue = this.answers.get(call.path);
    if (!queue?.length) return Promise.reject(new Error(`No answer queued for ${call.path}`));
    const next = queue.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next as T);
  }
}

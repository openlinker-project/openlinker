/**
 * Base HTTP Client
 *
 * One `POST` to Base's single endpoint: the method name and its JSON parameters
 * travel in a form body, the token in the `X-BLToken` header.
 *
 * `BaselinkerMethods` lists only `get*` methods, so this client cannot write.
 *
 * No retries: a failed call surfaces to the job, whose runner owns the retry
 * ladder, and pacing belongs to the injected `fetchImpl`. A rate-limiter rejection
 * is rethrown unwrapped because the runner recognises those classes.
 *
 * Redirects are not followed, so the token never reaches another host, and the
 * body is size-capped while it is read.
 *
 * @module libs/integrations/baselinker/src/infrastructure/http
 */
import { markRequestNotSent } from '@openlinker/shared/http';
import type { FetchLike } from '@openlinker/shared/http';
import { RateLimitAbortedError, RateLimitTimeoutError } from '@openlinker/shared/rate-limit';

import { BASELINKER_API_URL } from '../../baselinker.constants';
import { BaselinkerApiError } from '../../domain/exceptions/baselinker-api.error';
import { BaselinkerNetworkError } from '../../domain/exceptions/baselinker-network.error';
import type { BaselinkerMethod, BaselinkerMethods } from '../../domain/types/baselinker-api.types';

/** Counts the wait for a rate-limit slot too: `fetchImpl` takes the slot before it sends. */
const REQUEST_TIMEOUT_MS = 30_000;

/** 100 rows with long HTML descriptions stay far below this. */
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

interface BaselinkerEnvelope {
  readonly status?: unknown;
  readonly error_code?: unknown;
  readonly error_message?: unknown;
}

export class BaselinkerHttpClient {
  /**
   * `fetchImpl` is required: a `?? fetch` default would let a forgotten wiring
   * send unpaced traffic.
   */
  constructor(
    private readonly token: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  async call<M extends BaselinkerMethod>(
    method: M,
    params: BaselinkerMethods[M]['params'],
  ): Promise<BaselinkerMethods[M]['result']> {
    const { status, text } = await this.send(method, params);
    const envelope = parseEnvelope(text);

    if (envelope?.status === 'ERROR') {
      throw new BaselinkerApiError(
        method,
        status,
        typeof envelope.error_code === 'string' ? envelope.error_code : undefined,
        typeof envelope.error_message === 'string' ? envelope.error_message : undefined,
      );
    }
    if (status < 200 || status >= 300) {
      throw new BaselinkerApiError(method, status);
    }
    if (envelope?.status !== 'SUCCESS') {
      throw new BaselinkerNetworkError(`Base returned an unreadable answer to ${method}`);
    }
    return envelope as BaselinkerMethods[M]['result'];
  }

  private async send(method: string, params: unknown): Promise<{ status: number; text: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(BASELINKER_API_URL, {
        method: 'POST',
        headers: {
          'X-BLToken': this.token,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({ method, parameters: JSON.stringify(params) }).toString(),
        redirect: 'manual',
        signal: controller.signal,
      });
      return { status: response.status, text: await readCappedBody(response) };
    } catch (error) {
      if (error instanceof RateLimitTimeoutError || error instanceof RateLimitAbortedError) {
        throw markRequestNotSent(error);
      }
      if (error instanceof BaselinkerNetworkError) {
        throw error;
      }
      const cause = error instanceof Error ? error : new Error(String(error));
      throw controller.signal.aborted
        ? new BaselinkerNetworkError(
            `No answer from Base to ${method} within ${REQUEST_TIMEOUT_MS} ms, the wait for a request slot included`,
            true,
            cause,
          )
        : new BaselinkerNetworkError(`Base could not be reached: ${cause.message}`, false, cause);
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readCappedBody(response: Response): Promise<string> {
  if (response.body === null) {
    return '';
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }
    received += value.byteLength;
    if (received > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new BaselinkerNetworkError(`Base answer is larger than ${MAX_RESPONSE_BYTES} bytes`);
    }
    text += decoder.decode(value, { stream: true });
  }
}

function parseEnvelope(text: string): BaselinkerEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

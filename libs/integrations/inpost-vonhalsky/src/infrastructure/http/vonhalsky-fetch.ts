/**
 * InPost Von Halsky Fetch
 *
 * One request with a deadline that also covers the body, shared by the login
 * and the API client. A failure to get a whole answer becomes
 * `VonHalskyNetworkException`, marked "not sent" when that is proven.
 *
 * A rate-limit wait error passes through unchanged: the request never left the
 * queue, and the job runner defers it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */
import {
  isProvablyUnsentTransportError,
  markRequestNotSent,
  type FetchLike,
} from '@openlinker/shared/http';
import { isRateLimitWaitError } from '@openlinker/shared/rate-limit';

import { VonHalskyNetworkException } from '../../domain/exceptions/vonhalsky-network.exception';

export interface VonHalskyRawAnswer {
  readonly status: number;
  readonly ok: boolean;
  readonly text: string;
  readonly retryAfterSeconds: number | null;
}

/** `label` names the request in an error. It must hold no secret and no query. */
export async function fetchVonHalsky(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  label: string,
): Promise<VonHalskyRawAnswer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // `manual`: a redirect must not carry the keys or the token to another host.
    const response = await fetchImpl(url, { ...init, redirect: 'manual', signal: controller.signal });
    const text = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      text,
      retryAfterSeconds: parseRetryAfterSeconds(response.headers.get('retry-after')),
    };
  } catch (error) {
    if (isRateLimitWaitError(error)) {
      throw error;
    }
    const timedOut = controller.signal.aborted;
    const reason = timedOut
      ? `timed out after ${timeoutMs}ms`
      : error instanceof Error
        ? error.message
        : String(error);
    const failure = new VonHalskyNetworkException(`${label} got no answer: ${reason}`, timedOut, error);
    throw isProvablyUnsentTransportError(error) ? markRequestNotSent(failure) : failure;
  } finally {
    clearTimeout(timer);
  }
}

/** InPost documents both forms: seconds, or an HTTP date. */
export function parseRetryAfterSeconds(header: string | null): number | null {
  const value = header?.trim() ?? '';
  if (value.length === 0) {
    return null;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds);
  }
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

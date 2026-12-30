/**
 * Furgonetka Token Endpoint
 *
 * One `POST {base}/oauth/token` (form-encoded, HTTP Basic with the app's
 * client id + secret), shared by the authorization-code exchange and the
 * refresh-token grant. A refusal the user can only fix by authorizing again -
 * `invalid_grant` (a spent, revoked or expired refresh token, or a used code),
 * `invalid_client`, `unauthorized_client` - becomes
 * `FurgonetkaUnauthorizedException`; any other non-2xx, and every 429 or 5xx,
 * becomes `FurgonetkaApiException`. Tokens and the secret are never logged.
 *
 * `furgonetkaAuthFetch` is the plugin's only bare `fetch`: the token calls and
 * the OAuth identity read run before a connection exists, and the refresh runs
 * under a lock whose TTL must not be outlived by a wait in the connection's
 * rate-limit queue (the Allegro / Shopify OAuth bypass precedent). Each call is
 * bounded by its own timeout.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/http
 */
import type { FetchLike } from '@openlinker/shared/http';

import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaNetworkException } from '../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';
import type { FurgonetkaTokenErrorBody, FurgonetkaTokenResponse } from '../../domain/types/furgonetka-api.types';

export const FURGONETKA_TOKEN_REQUEST_TIMEOUT_MS = 15_000;

const REAUTH_GRANT_ERRORS: ReadonlySet<string> = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);

// eslint-disable-next-line no-restricted-globals -- low-volume OAuth token/identity calls outside the connection limiter (the Allegro/Shopify OAuth bypass precedent)
export const furgonetkaAuthFetch: FetchLike = (input, init) => fetch(input, init);

export interface FurgonetkaIssuedTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Seconds the access token lives for. */
  readonly expiresIn: number | null;
}

/** Runs `send` with an abort signal that fires after `timeoutMs`; a failure to get an answer is a network exception. */
export async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ response: Response; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const text = await response.text();
    return { response, text };
  } catch (error) {
    const reason = controller.signal.aborted
      ? `timed out after ${timeoutMs}ms`
      : error instanceof Error
        ? error.message
        : String(error);
    throw new FurgonetkaNetworkException(`Furgonetka request to ${new URL(url).pathname} failed: ${reason}`, error);
  } finally {
    clearTimeout(timer);
  }
}

export async function requestFurgonetkaToken(
  fetchImpl: FetchLike,
  baseUrl: string,
  clientId: string,
  clientSecret: string,
  form: Readonly<Record<string, string>>,
  connectionId?: string,
): Promise<FurgonetkaIssuedTokens> {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const { response, text } = await fetchWithTimeout(
    fetchImpl,
    `${baseUrl}/oauth/token`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams(form).toString(),
      redirect: 'manual',
    },
    FURGONETKA_TOKEN_REQUEST_TIMEOUT_MS,
  );

  if (!response.ok) {
    const grantError = readGrantError(text);
    // A 429 or 5xx is transient whatever its body says, and this exception flags the connection for re-authorization.
    const transient = response.status === 429 || response.status >= 500;
    if (!transient && grantError !== null && REAUTH_GRANT_ERRORS.has(grantError)) {
      throw new FurgonetkaUnauthorizedException(
        `Furgonetka refused the token request (${grantError}) - authorize the connection again`,
        connectionId,
      );
    }
    throw new FurgonetkaApiException(
      response.status,
      [],
      `Furgonetka token endpoint answered HTTP ${response.status}${grantError !== null ? ` (${grantError})` : ''}`,
    );
  }

  let body: FurgonetkaTokenResponse;
  try {
    body = JSON.parse(text) as FurgonetkaTokenResponse;
  } catch {
    throw new FurgonetkaNetworkException('Furgonetka token endpoint answered with an unreadable body');
  }
  if (typeof body.access_token !== 'string' || body.access_token.length === 0 || typeof body.refresh_token !== 'string' || body.refresh_token.length === 0) {
    throw new FurgonetkaNetworkException('Furgonetka token endpoint answered without an access and refresh token');
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresIn: typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : null,
  };
}

function readGrantError(text: string): string | null {
  try {
    const error = (JSON.parse(text) as FurgonetkaTokenErrorBody).error;
    return typeof error === 'string' && error.length > 0 ? error : null;
  } catch {
    return null;
  }
}

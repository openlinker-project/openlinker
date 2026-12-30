/**
 * InPost Von Halsky Token Endpoint
 *
 * One Client Credentials login: HTTP Basic with the application's keys, always
 * with every scope the plugin uses.
 *
 * It goes through the transport it is given, which is the connection's own, so
 * a login is paced like every other request. Nothing here logs, and no error
 * quotes the keys or the answer body.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */
import type { FetchLike } from '@openlinker/shared/http';

import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyMissingScopeException } from '../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  maskVonHalskyText,
  parseVonHalskyErrorBody,
} from '../../domain/policies/vonhalsky-error-body.policy';
import type { VonHalskyTokenResponse } from '../../domain/types/vonhalsky-api.types';
import type { VonHalskyCredentials } from '../../domain/types/vonhalsky-credentials.types';
import { VONHALSKY_SCOPES } from '../../vonhalsky.constants';
import { fetchVonHalsky, type VonHalskyRawAnswer } from './vonhalsky-fetch';

export const VONHALSKY_TOKEN_TIMEOUT_MS = 15_000;

/** InPost's FAQ promises 5 minutes. Used when the answer names no lifetime. */
const DEFAULT_LIFETIME_SECONDS = 300;

export interface VonHalskyIssuedToken {
  readonly token: string;
  readonly lifetimeSeconds: number;
}

export async function requestVonHalskyToken(
  fetchImpl: FetchLike,
  tokenUrl: string,
  credentials: VonHalskyCredentials,
): Promise<VonHalskyIssuedToken> {
  const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64');
  const answer = await fetchVonHalsky(
    fetchImpl,
    tokenUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: VONHALSKY_SCOPES.join(' '),
      }).toString(),
    },
    VONHALSKY_TOKEN_TIMEOUT_MS,
    'InPost Von Halsky login',
  );
  if (!answer.ok) {
    throw toLoginException(answer);
  }

  let body: VonHalskyTokenResponse | null;
  try {
    body = JSON.parse(answer.text) as VonHalskyTokenResponse | null;
  } catch {
    body = null;
  }
  const token = body?.access_token;
  if (typeof token !== 'string' || token.length === 0) {
    throw new VonHalskyUnreadableAnswerException('the login returned no access token');
  }
  const expiresIn = body?.expires_in;
  return {
    token,
    lifetimeSeconds:
      typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : DEFAULT_LIFETIME_SECONDS,
  };
}

function toLoginException(answer: VonHalskyRawAnswer): Error {
  const { code } = parseVonHalskyErrorBody(answer.text);
  const suffix = code === null ? '' : ` (${maskVonHalskyText(code)})`;
  // RFC 6749: the keys are known, but the application may not use this login method.
  if (code === 'unauthorized_client') {
    return new VonHalskyAuthenticationException(
      `InPost Von Halsky does not let this application use the login method Client credentials${suffix}. ` +
        'Create an application with that method in the Merchant Portal, in Integrations -> API',
    );
  }
  if (answer.status === 401 || code === 'invalid_client') {
    return new VonHalskyAuthenticationException(
      `InPost Von Halsky rejected the client id or the client secret${suffix}. Check both values. ` +
        'InPost shows a secret once, so a lost secret needs a new application',
    );
  }
  if (code === 'invalid_scope') {
    return new VonHalskyMissingScopeException(
      `InPost Von Halsky refused the scopes of this application. It needs: ${VONHALSKY_SCOPES.join(', ')}`,
      null,
    );
  }
  return new VonHalskyApiException(
    answer.status,
    `InPost Von Halsky login answered HTTP ${answer.status}${suffix}`,
    { errorCode: code, retryAfterSeconds: answer.retryAfterSeconds },
  );
}

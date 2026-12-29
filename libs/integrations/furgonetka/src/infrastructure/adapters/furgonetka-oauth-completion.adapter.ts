/**
 * Furgonetka OAuth Completion Adapter
 *
 * Implements the neutral `OAuthCompletionPort` for Furgonetka's OAuth2
 * authorization-code grant:
 *   1. `buildAuthorizationUrl` - `{api}/oauth/authorize?response_type=code&...`;
 *      the user logs in on the Furgonetka panel and comes back with a code
 *      valid for 30 s, single use.
 *   2. `exchangeCode` - `grant_type=authorization_code` on `/oauth/token`
 *      (HTTP Basic). Returns the credential blob the token provider refreshes;
 *      the app's client id + secret are folded in because the refresh needs them.
 *   3. `fetchAccountIdentity` - `GET /account/companies`; the account id is the
 *      company Furgonetka marks `actual`, so re-authorizing cannot silently move
 *      a connection to another account.
 *
 * The environment comes from the opaque `config` seed. The calls run before a
 * connection exists, so they use the plugin's auth transport, not a
 * connection-bound one.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type {
  BuildAuthorizationUrlInput,
  ExchangeCodeInput,
  FetchAccountIdentityInput,
  OAuthAccountIdentity,
  OAuthCompletionPort,
  OAuthCredentialBlob,
} from '@openlinker/core/integrations';
import { OAuthCodeExchangeException } from '@openlinker/core/integrations';
import type { FetchLike } from '@openlinker/shared/http';

import {
  FURGONETKA_BASE_URLS,
  FURGONETKA_DEFAULT_TOKEN_LIFE_SECONDS,
  FURGONETKA_MEDIA_TYPE,
} from '../../furgonetka.constants';
import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaNetworkException } from '../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaUnauthorizedException } from '../../domain/exceptions/furgonetka-unauthorized.exception';
import { parseFurgonetkaErrors, describeFurgonetkaErrors } from '../../domain/policies/furgonetka-error-body.policy';
import type { FurgonetkaCompaniesResponse } from '../../domain/types/furgonetka-api.types';
import type { FurgonetkaCredentials } from '../../domain/types/furgonetka-credentials.types';
import {
  FURGONETKA_TOKEN_REQUEST_TIMEOUT_MS,
  fetchWithTimeout,
  furgonetkaAuthFetch,
  requestFurgonetkaToken,
} from '../http/furgonetka-token-endpoint';

export class FurgonetkaOAuthCompletionAdapter implements OAuthCompletionPort {
  constructor(private readonly fetchImpl: FetchLike = furgonetkaAuthFetch) {}

  buildAuthorizationUrl(input: BuildAuthorizationUrlInput): string {
    const url = new URL('/oauth/authorize', this.baseUrl(input.config));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', input.clientId);
    url.searchParams.set('redirect_uri', input.redirectUri);
    url.searchParams.set('state', input.state);
    return url.toString();
  }

  async exchangeCode(input: ExchangeCodeInput): Promise<OAuthCredentialBlob> {
    let issued;
    try {
      issued = await requestFurgonetkaToken(this.fetchImpl, this.baseUrl(input.config), input.clientId, input.clientSecret, {
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: input.redirectUri,
      });
    } catch (error) {
      if (error instanceof FurgonetkaUnauthorizedException || (error instanceof FurgonetkaApiException && error.statusCode < 500)) {
        // The code lives 30 s and is single use: a slow or repeated callback lands here.
        throw new OAuthCodeExchangeException(`Furgonetka refused the authorization code: ${error.message}`);
      }
      throw error;
    }
    const credentials: FurgonetkaCredentials = {
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      expiresAt: new Date(Date.now() + (issued.expiresIn ?? FURGONETKA_DEFAULT_TOKEN_LIFE_SECONDS) * 1000).toISOString(),
      clientId: input.clientId,
      clientSecret: input.clientSecret,
    };
    return { ...credentials };
  }

  async fetchAccountIdentity(input: FetchAccountIdentityInput): Promise<OAuthAccountIdentity> {
    const token = input.credentials.accessToken;
    if (typeof token !== 'string' || token.length === 0) {
      throw new FurgonetkaNetworkException('Furgonetka account-identity check needs an access token');
    }
    const { response, text } = await fetchWithTimeout(
      this.fetchImpl,
      `${this.baseUrl(input.config)}/account/companies`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: FURGONETKA_MEDIA_TYPE } },
      FURGONETKA_TOKEN_REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) {
      const errors = parseFurgonetkaErrors(text);
      throw new FurgonetkaApiException(
        response.status,
        errors,
        `Furgonetka GET /account/companies answered HTTP ${response.status}: ${describeFurgonetkaErrors(errors)}`,
      );
    }
    let body: FurgonetkaCompaniesResponse;
    try {
      body = JSON.parse(text) as FurgonetkaCompaniesResponse;
    } catch {
      throw new FurgonetkaNetworkException('Furgonetka GET /account/companies answered with an unreadable body');
    }
    const companies = body.companies ?? [];
    const company = companies.find((candidate) => candidate.actual === true) ?? companies[0];
    if (company === undefined) {
      throw new FurgonetkaNetworkException('Furgonetka reported no company for the authorized account');
    }
    return { accountId: String(company.company_id), label: company.name };
  }

  private baseUrl(config?: Record<string, unknown>): string {
    return FURGONETKA_BASE_URLS[config?.environment === 'production' ? 'production' : 'sandbox'];
  }
}

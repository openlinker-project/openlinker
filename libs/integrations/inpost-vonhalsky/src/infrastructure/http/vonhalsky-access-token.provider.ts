/**
 * InPost Von Halsky Access Token Provider
 *
 * Gives the client a valid token. A token lives about 10 minutes and has no
 * refresh token, so an expired one is replaced by a new login.
 *
 * Tokens live in a store that the plugin instance owns, because the client is
 * built again for every call. The store stays in this process: a login every
 * few minutes is cheap, and no readable token leaves the process. Its key is a
 * fingerprint of the environment and both keys, so a rotated secret never
 * finds the old token. Parallel callers share one login.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */
import { createHash } from 'node:crypto';

import type { FetchLike } from '@openlinker/shared/http';

import type { VonHalskyEnvironment } from '../../domain/types/vonhalsky-config.types';
import type { VonHalskyCredentials } from '../../domain/types/vonhalsky-credentials.types';
import { VONHALSKY_ENDPOINTS } from '../../vonhalsky.constants';
import { requestVonHalskyToken } from './vonhalsky-token-endpoint';

/** A token is retired this long before InPost expires it. */
const EXPIRY_MARGIN_SECONDS = 60;

interface StoredToken {
  readonly token: string;
  readonly expiresAtMs: number;
}

export interface VonHalskyTokenStore {
  readonly tokens: Map<string, StoredToken>;
  readonly logins: Map<string, Promise<string>>;
}

export function createVonHalskyTokenStore(): VonHalskyTokenStore {
  return { tokens: new Map(), logins: new Map() };
}

/** What the HTTP client needs. */
export interface VonHalskyTokenSource {
  get(): Promise<string>;
  /** Forget `token` after the API refused it, unless a peer already replaced it. */
  invalidate(token: string): void;
}

export class VonHalskyAccessTokenProvider implements VonHalskyTokenSource {
  private readonly key: string;

  constructor(
    private readonly environment: VonHalskyEnvironment,
    private readonly credentials: VonHalskyCredentials,
    private readonly fetchImpl: FetchLike,
    private readonly store: VonHalskyTokenStore,
  ) {
    this.key = createHash('sha256')
      .update([environment, credentials.clientId, credentials.clientSecret].join('\u0000'))
      .digest('hex');
  }

  async get(): Promise<string> {
    const stored = this.store.tokens.get(this.key);
    if (stored !== undefined && stored.expiresAtMs > Date.now()) {
      return stored.token;
    }
    const pending = this.store.logins.get(this.key);
    if (pending !== undefined) {
      return pending;
    }
    const login = this.logIn();
    this.store.logins.set(this.key, login);
    try {
      return await login;
    } finally {
      this.store.logins.delete(this.key);
    }
  }

  invalidate(token: string): void {
    if (this.store.tokens.get(this.key)?.token === token) {
      this.store.tokens.delete(this.key);
    }
  }

  private async logIn(): Promise<string> {
    const { tokenUrl } = VONHALSKY_ENDPOINTS[this.environment];
    const issued = await requestVonHalskyToken(this.fetchImpl, tokenUrl, this.credentials);
    const now = Date.now();
    for (const [key, entry] of this.store.tokens) {
      if (entry.expiresAtMs <= now) {
        this.store.tokens.delete(key);
      }
    }
    const usableSeconds = issued.lifetimeSeconds - EXPIRY_MARGIN_SECONDS;
    if (usableSeconds > 0) {
      this.store.tokens.set(this.key, {
        token: issued.token,
        expiresAtMs: now + usableSeconds * 1000,
      });
    }
    return issued.token;
  }
}

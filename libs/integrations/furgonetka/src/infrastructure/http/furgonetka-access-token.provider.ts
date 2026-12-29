/**
 * Furgonetka Access Token Provider
 *
 * Hands the HTTP client a valid access token and keeps the rotating pair
 * alive. Facts it is built on (sandbox, 2026-12-07):
 *   - the access token lives 30 days, the refresh token ~3 months;
 *   - the refresh token is SINGLE-USE and rotates, and a refresh kills the old
 *     access token at once;
 *   - three concurrent refreshes with one refresh token give one success and
 *     two `invalid_grant`.
 *
 * So a refresh is serialised across processes (the Shopify pattern):
 *   - the token is refreshed when it has less than a day left, or once after
 *     the API refused it (`renewAfterRejection`);
 *   - the refresh runs under a `SyncLockPort` lock per connection; under the
 *     lock the stored blob is re-read, and a token newer than the one found
 *     stale is ADOPTED instead of refreshing again (a peer already did);
 *   - a process that finds the lock held polls the stored blob until the token
 *     changes, then adopts it; if it never does it throws `ContendedWriteError`,
 *     which the job runner requeues without spending an attempt;
 *   - the new pair is written back at once (full replace), with retries: the
 *     old refresh token is already spent, so a lost write strands the
 *     connection and is logged as an error;
 *   - with no lock or no writer, refreshing is refused rather than done unsafely.
 *
 * The refresh request does not go through the connection's rate-limited
 * transport: a wait for a slot there could outlast the lock, and a second
 * process taking the expired lock would spend the same refresh token.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/http
 */
import { ContendedWriteError, type SyncLockPort } from '@openlinker/core/sync';
import type { FetchLike } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';

import { FURGONETKA_DEFAULT_TOKEN_LIFE_SECONDS } from '../../furgonetka.constants';
import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaConfigException } from '../../domain/exceptions/furgonetka-config.exception';
import { FurgonetkaNetworkException } from '../../domain/exceptions/furgonetka-network.exception';
import type { FurgonetkaCredentialsWriterPort } from '../../domain/ports/furgonetka-credentials-writer.port';
import type { FurgonetkaCredentials } from '../../domain/types/furgonetka-credentials.types';
import {
  FURGONETKA_TOKEN_REQUEST_TIMEOUT_MS,
  furgonetkaAuthFetch,
  requestFurgonetkaToken,
} from './furgonetka-token-endpoint';

/** A token with less than this left is refreshed ahead of time. */
export const FURGONETKA_REFRESH_AHEAD_MS = 24 * 60 * 60_000;
/** Covers the refresh request (bounded by its timeout), the reload and the write-back attempts. */
const REFRESH_LOCK_TTL_MS = FURGONETKA_TOKEN_REQUEST_TIMEOUT_MS * 4;
const REFRESH_WAIT_STEP_MS = 500;
const REFRESH_WAIT_STEPS = 20;
const WRITE_BACK_ATTEMPTS = 3;
const WRITE_BACK_RETRY_MS = 500;

export interface FurgonetkaTokenRefreshDeps {
  readonly credentialsRef: string;
  /** Re-reads the stored blob, so a refresh another process made is seen. */
  readonly reload: () => Promise<FurgonetkaCredentials>;
  readonly writer?: FurgonetkaCredentialsWriterPort;
  readonly lock?: SyncLockPort;
  /** Transport for the refresh request; outside the connection's rate limiter by default. */
  readonly tokenFetch?: FetchLike;
  /** Injectable for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

const logger = new Logger('FurgonetkaAccessTokenProvider');

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function furgonetkaRefreshLockKey(connectionId: string): string {
  return `furgonetka:token-refresh:${connectionId}`;
}

export class FurgonetkaAccessTokenProvider {
  private credentials: FurgonetkaCredentials;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly baseUrl: string,
    private readonly connectionId: string,
    credentials: FurgonetkaCredentials,
    private readonly deps: FurgonetkaTokenRefreshDeps,
  ) {
    this.credentials = credentials;
    this.sleep = deps.sleep ?? defaultSleep;
  }

  /** The current access token, refreshed first when it has less than a day left. */
  async get(): Promise<string> {
    const expiresAtMs = Date.parse(this.credentials.expiresAt);
    // An unknown expiry is treated as valid: the API's 401 is the backstop.
    if (!Number.isFinite(expiresAtMs) || expiresAtMs - Date.now() >= FURGONETKA_REFRESH_AHEAD_MS) {
      return this.credentials.accessToken;
    }
    const current = this.credentials.accessToken;
    try {
      await this.refresh(current);
    } catch (error) {
      // An early refresh that could not reach Furgonetka must not block calls
      // while the token still works; the next call tries again.
      const unreachable =
        error instanceof FurgonetkaNetworkException ||
        (error instanceof FurgonetkaApiException && error.statusCode >= 500);
      if (unreachable && expiresAtMs > Date.now()) {
        logger.warn(
          `furgonetka_early_refresh_failed: connection ${this.connectionId} keeps its current token until ` +
            `${this.credentials.expiresAt}: ${error.message}`,
        );
        return current;
      }
      throw error;
    }
    return this.credentials.accessToken;
  }

  /**
   * The API refused `rejectedToken`. Refreshes once, unless the stored token
   * has already moved on (a peer refreshed), and returns the token to retry with.
   */
  async renewAfterRejection(rejectedToken: string): Promise<string> {
    if (this.credentials.accessToken !== rejectedToken) {
      return this.credentials.accessToken;
    }
    await this.refresh(rejectedToken);
    return this.credentials.accessToken;
  }

  private async refresh(staleToken: string): Promise<void> {
    const { writer, lock } = this.deps;
    if (writer === undefined || lock === undefined) {
      throw new FurgonetkaConfigException(
        'the Furgonetka token must be refreshed, but this process has no ' +
          `${writer === undefined ? 'credentials writer' : 'lock'} to do it safely with`,
        this.connectionId,
      );
    }
    const lockKey = furgonetkaRefreshLockKey(this.connectionId);
    const lockToken = await lock.acquire(lockKey, REFRESH_LOCK_TTL_MS);
    if (lockToken === null) {
      await this.waitForPeer(staleToken);
      return;
    }
    try {
      const current = await this.deps.reload();
      if (current.accessToken !== staleToken) {
        this.credentials = current;
        return;
      }
      const issued = await requestFurgonetkaToken(
        this.deps.tokenFetch ?? furgonetkaAuthFetch,
        this.baseUrl,
        current.clientId,
        current.clientSecret,
        { grant_type: 'refresh_token', refresh_token: current.refreshToken },
        this.connectionId,
      );
      const next: FurgonetkaCredentials = {
        ...current,
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        expiresAt: new Date(
          Date.now() + (issued.expiresIn ?? FURGONETKA_DEFAULT_TOKEN_LIFE_SECONDS) * 1000,
        ).toISOString(),
      };
      // The old refresh token is spent, so the new pair exists only here: this
      // call proceeds with it either way, and a lost write is reported loudly.
      this.credentials = next;
      await this.writeBack(writer, next);
    } finally {
      await lock.release(lockKey, lockToken).catch(() => false);
    }
  }

  private async waitForPeer(staleToken: string): Promise<void> {
    for (let step = 0; step < REFRESH_WAIT_STEPS; step += 1) {
      await this.sleep(REFRESH_WAIT_STEP_MS);
      const reloaded = await this.deps.reload();
      if (reloaded.accessToken !== staleToken) {
        this.credentials = reloaded;
        return;
      }
    }
    throw new ContendedWriteError(
      `Another process is refreshing the Furgonetka token for connection ${this.connectionId}`,
      this.connectionId,
    );
  }

  private async writeBack(writer: FurgonetkaCredentialsWriterPort, next: FurgonetkaCredentials): Promise<void> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= WRITE_BACK_ATTEMPTS; attempt += 1) {
      try {
        await writer.replace(this.deps.credentialsRef, next);
        return;
      } catch (error) {
        lastError = error;
        if (attempt < WRITE_BACK_ATTEMPTS) {
          await this.sleep(WRITE_BACK_RETRY_MS);
        }
      }
    }
    logger.error(
      `furgonetka_refresh_writeback_failed: connection ${this.connectionId} - the refreshed tokens could not ` +
        'be stored, so the next refresh will be refused and the connection must be authorized again: ' +
        `${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }
}

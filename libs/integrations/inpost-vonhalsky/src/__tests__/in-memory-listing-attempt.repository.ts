/**
 * In-memory Von Halsky Listing Attempt Repository (tests)
 *
 * The rules of the Postgres repository without a database. The integration test
 * in `apps/api` proves the real one.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { VonHalskyListingAttempt } from '../domain/entities/vonhalsky-listing-attempt.entity';
import type { VonHalskyListingAttemptRepositoryPort } from '../domain/ports/vonhalsky-listing-attempt-repository.port';
import type {
  VonHalskyListingAttemptClaim,
  VonHalskyListingAttemptRef,
} from '../domain/types/vonhalsky-listing-attempt.types';

export class InMemoryListingAttemptRepository implements VonHalskyListingAttemptRepositoryPort {
  readonly rows = new Map<string, VonHalskyListingAttempt>();

  /** Makes every attempt look older, as if time had passed. */
  age(ms: number): void {
    for (const row of [...this.rows.values()]) {
      this.put({ ...row, attemptedAt: new Date(row.attemptedAt.getTime() - ms) });
    }
  }

  find(connectionId: string, externalId: string): Promise<VonHalskyListingAttempt | null> {
    return Promise.resolve(this.rows.get(`${connectionId}:${externalId}`) ?? null);
  }

  findByOffer(connectionId: string, offerId: string): Promise<VonHalskyListingAttempt | null> {
    const rows = [...this.rows.values()];
    return Promise.resolve(
      rows.find((row) => row.connectionId === connectionId && row.offerId === offerId) ?? null,
    );
  }

  claim(claim: VonHalskyListingAttemptClaim): Promise<VonHalskyListingAttemptRef | null> {
    const { connectionId, externalId, kind, replaces } = claim;
    const id = `${connectionId}:${externalId}`;
    const current = this.rows.get(id);
    if (current?.version !== replaces?.version) {
      return Promise.resolve(null);
    }
    const version = (current?.version ?? 0) + 1;
    this.put({
      id,
      connectionId,
      externalId,
      kind,
      version,
      offerId: null,
      commandId: null,
      attemptedAt: new Date(),
    });
    return Promise.resolve({ id, version });
  }

  recordAnswer(
    { id, version }: VonHalskyListingAttemptRef,
    answer: { offerId: string; commandId: string | null },
  ): Promise<void> {
    const row = this.rows.get(id);
    if (row?.version === version) {
      this.put({ ...row, ...answer });
    }
    return Promise.resolve();
  }

  release({ id, version }: VonHalskyListingAttemptRef): Promise<void> {
    if (this.rows.get(id)?.version === version) {
      this.rows.delete(id);
    }
    return Promise.resolve();
  }

  private put(row: VonHalskyListingAttempt): void {
    this.rows.set(
      row.id,
      new VonHalskyListingAttempt(
        row.id,
        row.connectionId,
        row.externalId,
        row.kind,
        row.version,
        row.offerId,
        row.commandId,
        row.attemptedAt,
      ),
    );
  }
}

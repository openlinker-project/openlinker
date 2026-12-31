/**
 * InPost Von Halsky Listing Attempt Repository
 *
 * TypeORM implementation of `VonHalskyListingAttemptRepositoryPort`. Every
 * change is one conditional statement, so Postgres decides between concurrent
 * callers.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/persistence/repositories
 * @implements {VonHalskyListingAttemptRepositoryPort}
 */
import type { Repository } from 'typeorm';

import { VonHalskyListingAttempt } from '../../../domain/entities/vonhalsky-listing-attempt.entity';
import type { VonHalskyListingAttemptRepositoryPort } from '../../../domain/ports/vonhalsky-listing-attempt-repository.port';
import type {
  VonHalskyListingAttemptClaim,
  VonHalskyListingAttemptRef,
} from '../../../domain/types/vonhalsky-listing-attempt.types';
import type { VonHalskyListingAttemptOrmEntity } from '../entities/vonhalsky-listing-attempt.orm-entity';

export class VonHalskyListingAttemptRepository implements VonHalskyListingAttemptRepositoryPort {
  constructor(private readonly repository: Repository<VonHalskyListingAttemptOrmEntity>) {}

  async find(connectionId: string, externalId: string): Promise<VonHalskyListingAttempt | null> {
    const row = await this.repository.findOneBy({ connectionId, externalId });
    return row === null ? null : toDomain(row);
  }

  async findByOffer(connectionId: string, offerId: string): Promise<VonHalskyListingAttempt | null> {
    const row = await this.repository.findOne({
      where: { connectionId, offerId },
      order: { attemptedAt: 'DESC' },
    });
    return row === null ? null : toDomain(row);
  }

  async claim(claim: VonHalskyListingAttemptClaim): Promise<VonHalskyListingAttemptRef | null> {
    const { connectionId, externalId, kind, replaces } = claim;
    if (replaces === null) {
      const inserted = (await this.repository.query(
        `INSERT INTO "inpost_vonhalsky_listing_attempts" ("connectionId", "externalId", "kind")
         VALUES ($1, $2, $3)
         ON CONFLICT ("connectionId", "externalId") DO NOTHING
         RETURNING "id", "version"`,
        [connectionId, externalId, kind],
      )) as VonHalskyListingAttemptRef[];
      return inserted[0] ?? null;
    }
    const result: unknown = await this.repository.query(
      `UPDATE "inpost_vonhalsky_listing_attempts"
          SET "kind" = $3, "version" = "version" + 1, "offerId" = NULL, "commandId" = NULL,
              "attemptedAt" = now()
        WHERE "id" = $1 AND "version" = $2
        RETURNING "id", "version"`,
      [replaces.id, replaces.version, kind],
    );
    // TypeORM answers `UPDATE ... RETURNING` as `[rows, affectedCount]`.
    const [rows] = result as [VonHalskyListingAttemptRef[], number];
    return rows[0] ?? null;
  }

  async recordAnswer(
    { id, version }: VonHalskyListingAttemptRef,
    { offerId, commandId }: { offerId: string; commandId: string | null },
  ): Promise<void> {
    await this.repository.update({ id, version }, { offerId, commandId });
  }

  async release({ id, version }: VonHalskyListingAttemptRef): Promise<void> {
    await this.repository.delete({ id, version });
  }
}

function toDomain(row: VonHalskyListingAttemptOrmEntity): VonHalskyListingAttempt {
  return new VonHalskyListingAttempt(
    row.id,
    row.connectionId,
    row.externalId,
    row.kind,
    row.version,
    row.offerId,
    row.commandId,
    row.attemptedAt,
  );
}

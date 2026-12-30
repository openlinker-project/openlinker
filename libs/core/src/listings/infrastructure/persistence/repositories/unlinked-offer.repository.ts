/**
 * Unlinked Offer Repository (#4749)
 *
 * TypeORM implementation of `UnlinkedOfferRepositoryPort`. The upsert is raw,
 * parameterised SQL over arrays: one statement per page, whatever its size.
 *
 * @module libs/core/src/listings/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';

import { UnlinkedOffer } from '../../../domain/entities/unlinked-offer.entity';
import type { UnlinkedOfferRepositoryPort } from '../../../domain/ports/unlinked-offer-repository.port';
import { isOfferPublicationStatus } from '../../../domain/types/offer-status-read.types';
import {
  isUnlinkedOfferReason,
  type PaginatedUnlinkedOffers,
  type RecordUnlinkedOfferInput,
  type UnlinkedOfferFilters,
  type UnlinkedOfferReason,
} from '../../../domain/types/unlinked-offer.types';
import { UnlinkedOfferOrmEntity } from '../entities/unlinked-offer.orm-entity';

/** Read by table name (ADR-036), like `connections` below: a link made anywhere takes the offer off the list. */
const HAS_NO_LINK = `NOT EXISTS (
  SELECT 1 FROM "identifier_mappings" im
   WHERE im."entityType" = :offerEntityType
     AND im."connectionId" = offer."connectionId"
     AND im."externalId" = offer."externalOfferId"
)`;

/**
 * An archived connection has no offers to act on, and a connection in
 * catalogue-less mode (#4280) has offers without a product on purpose.
 */
const EXPECTS_A_PRODUCT = `EXISTS (
  SELECT 1 FROM "connections" c
   WHERE c."id" = offer."connectionId"
     AND c."status" <> 'archived'
     AND COALESCE(c."config" ->> 'catalogueMode', 'linked') <> 'none'
)`;

/** A scan that could not read the offer must not erase what an earlier one read. */
const keepUnlessRead = (column: 'sku' | 'ean' | 'gtin' | 'reason'): string =>
  `CASE WHEN EXCLUDED."reason" = 'details_not_read'
             THEN "unlinked_offers"."${column}" ELSE EXCLUDED."${column}" END`;

@Injectable()
export class UnlinkedOfferRepository implements UnlinkedOfferRepositoryPort {
  constructor(
    @InjectRepository(UnlinkedOfferOrmEntity)
    private readonly ormRepository: Repository<UnlinkedOfferOrmEntity>
  ) {}

  async record(
    connectionId: string,
    offers: readonly RecordUnlinkedOfferInput[],
    seenAt: Date
  ): Promise<void> {
    // One statement may not touch a row twice, and a feed page can repeat an offer.
    const unique = [...new Map(offers.map((offer) => [offer.externalOfferId, offer])).values()];
    if (unique.length === 0) return;
    await this.ormRepository.query(
      `INSERT INTO "unlinked_offers"
         ("connectionId", "externalOfferId", "name", "externalRef", "sku", "ean", "gtin",
          "publicationStatus", "reason", "firstSeenAt", "lastSeenAt")
       SELECT $1::uuid, o.*, $10::timestamptz, $10::timestamptz
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
                     $8::text[], $9::text[]) AS o
       ON CONFLICT ("connectionId", "externalOfferId") DO UPDATE SET
         "name" = COALESCE(EXCLUDED."name", "unlinked_offers"."name"),
         "externalRef" = EXCLUDED."externalRef",
         "sku" = ${keepUnlessRead('sku')},
         "ean" = ${keepUnlessRead('ean')},
         "gtin" = ${keepUnlessRead('gtin')},
         "publicationStatus" =
           COALESCE(EXCLUDED."publicationStatus", "unlinked_offers"."publicationStatus"),
         "reason" = ${keepUnlessRead('reason')},
         "lastSeenAt" = EXCLUDED."lastSeenAt"`,
      [
        connectionId,
        unique.map((offer) => offer.externalOfferId),
        unique.map((offer) => offer.name),
        unique.map((offer) => offer.externalRef),
        unique.map((offer) => offer.sku),
        unique.map((offer) => offer.ean),
        unique.map((offer) => offer.gtin),
        unique.map((offer) => offer.publicationStatus),
        unique.map((offer) => offer.reason),
        seenAt,
      ]
    );
  }

  async remove(connectionId: string, externalOfferIds: readonly string[]): Promise<void> {
    if (externalOfferIds.length === 0) return;
    await this.ormRepository.delete({ connectionId, externalOfferId: In([...externalOfferIds]) });
  }

  async removeNotSeenSince(connectionId: string, before: Date): Promise<number> {
    const result = await this.ormRepository
      .createQueryBuilder()
      .delete()
      .where('"connectionId" = :connectionId AND "lastSeenAt" < :before', { connectionId, before })
      .execute();
    return result.affected ?? 0;
  }

  async updateReason(ids: readonly string[], reason: UnlinkedOfferReason): Promise<void> {
    if (ids.length === 0) return;
    await this.ormRepository.update({ id: In([...ids]) }, { reason });
  }

  async findPage(
    connectionId: string,
    afterId: string | null,
    limit: number
  ): Promise<UnlinkedOffer[]> {
    const query = this.buildQuery({ connectionId, includeEnded: true })
      .orderBy('offer.id', 'ASC')
      .limit(limit);
    if (afterId !== null) {
      query.andWhere('offer.id > :afterId', { afterId });
    }
    return (await query.getMany()).map((row) => this.toDomain(row));
  }

  async findOne(connectionId: string, externalOfferId: string): Promise<UnlinkedOffer | null> {
    const row = await this.ormRepository.findOne({ where: { connectionId, externalOfferId } });
    return row ? this.toDomain(row) : null;
  }

  async findMany(
    filters: UnlinkedOfferFilters,
    pagination: { limit: number; offset: number }
  ): Promise<PaginatedUnlinkedOffers<UnlinkedOffer>> {
    const [rows, total] = await this.buildQuery(filters)
      .andWhere(EXPECTS_A_PRODUCT)
      .orderBy('offer.firstSeenAt', 'DESC')
      .addOrderBy('offer.id', 'ASC')
      .take(pagination.limit)
      .skip(pagination.offset)
      .getManyAndCount();
    return { items: rows.map((row) => this.toDomain(row)), total };
  }

  async countMany(filters: UnlinkedOfferFilters): Promise<number> {
    return this.buildQuery(filters).andWhere(EXPECTS_A_PRODUCT).getCount();
  }

  private buildQuery(filters: UnlinkedOfferFilters): SelectQueryBuilder<UnlinkedOfferOrmEntity> {
    const query = this.ormRepository
      .createQueryBuilder('offer')
      .where(HAS_NO_LINK, { offerEntityType: CORE_ENTITY_TYPE.Offer });
    if (filters.connectionId !== undefined) {
      query.andWhere('offer.connectionId = :connectionId', { connectionId: filters.connectionId });
    }
    if (filters.reason !== undefined) {
      query.andWhere('offer.reason = :reason', { reason: filters.reason });
    }
    if (!filters.includeEnded) {
      query.andWhere(`offer.publicationStatus IS DISTINCT FROM 'ended'`);
    }
    const search = filters.search?.trim();
    if (search) {
      query.andWhere(
        `(offer.externalOfferId ILIKE :search OR offer.name ILIKE :search
          OR offer.externalRef ILIKE :search OR offer.sku ILIKE :search
          OR offer.ean ILIKE :search OR offer.gtin ILIKE :search)`,
        { search: `%${search.replace(/[\\%_]/g, '\\$&')}%` }
      );
    }
    return query;
  }

  private toDomain(row: UnlinkedOfferOrmEntity): UnlinkedOffer {
    return new UnlinkedOffer({
      id: row.id,
      connectionId: row.connectionId,
      externalOfferId: row.externalOfferId,
      name: row.name,
      externalRef: row.externalRef,
      sku: row.sku,
      ean: row.ean,
      gtin: row.gtin,
      publicationStatus:
        row.publicationStatus !== null && isOfferPublicationStatus(row.publicationStatus)
          ? row.publicationStatus
          : null,
      // A value written by a newer build reads as the plain case, not as an error.
      reason: isUnlinkedOfferReason(row.reason) ? row.reason : 'no_match',
      firstSeenAt: new Date(row.firstSeenAt),
      lastSeenAt: new Date(row.lastSeenAt),
    });
  }
}

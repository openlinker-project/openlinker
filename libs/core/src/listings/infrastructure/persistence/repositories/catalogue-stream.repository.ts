/**
 * Catalogue Stream Repository (#4710)
 *
 * Raw, parameterised SQL. The reads join `products`, `product_variants` and
 * `identifier_mappings` by table name (the ADR-036 read-model join): deciding what to
 * send needs the catalogue, the shop mapping and the last publish of a variant side by
 * side, and four round trips per variant would make a pass over a large catalogue slow.
 * They only read; every write goes to this context's own table.
 *
 * @module libs/core/src/listings/infrastructure/persistence/repositories
 * @implements {CatalogueStreamRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { Repository } from 'typeorm';

import type {
  CatalogueStreamItemKey,
  CatalogueStreamRepositoryPort,
  CatalogueStreamScope,
} from '../../../domain/ports/catalogue-stream-repository.port';
import type {
  CatalogueStreamCandidate,
  CatalogueStreamCounts,
  CatalogueStreamCursor,
  CatalogueStreamItem,
  CatalogueStreamRefusal,
  CatalogueStreamRefusalSummary,
} from '../../../domain/types/catalogue-stream.types';
import type {
  ListingCreationError,
  ListingCreationStatus,
} from '../../../domain/types/listing-creation-record.types';
import { CatalogueStreamItemOrmEntity } from '../entities/catalogue-stream-item.orm-entity';

interface CandidateRow {
  productId: string;
  variantId: string;
  name: string;
  description: string | null;
  images: string[] | null;
  variantImages: string[] | null;
  price: string | null;
  currency: string | null;
  sku: string | null;
  barcode: string | null;
  attributes: Record<string, string> | null;
  features: { name: string; value: string }[] | null;
  category: { id: string; name: string }[] | null;
  taxRate: string | null;
  inShop: boolean;
  fingerprint: string | null;
  requestedAt: Date | null;
  listingCreationRecordId: string | null;
  recordStatus: ListingCreationStatus | null;
}

/**
 * Live variants of the master's products beside their stream row and its record.
 * `$1` shop connection, `$2` master connection, `$3` the `Product` entity type.
 */
const MASTER_VARIANTS = `
  FROM "product_variants" v
  JOIN "products" p ON p."id" = v."productId"
  LEFT JOIN "catalogue_stream_items" s
    ON s."connectionId" = $1 AND s."internalVariantId" = v."id"
  LEFT JOIN "listing_creation_records" r ON r."id" = s."listingCreationRecordId"
  WHERE v."isStale" = false
    AND EXISTS (
      SELECT 1 FROM "identifier_mappings" m
      WHERE m."entityType" = $3 AND m."connectionId" = $2 AND m."internalId" = p."id"
    )`;

/**
 * The cast matters: `updatedAt` has no time zone, and `pg` would read it in the zone of
 * this process instead of the zone of the database that wrote it.
 */
const REFUSED_AT = `r."updatedAt"::timestamptz`;

/** The last publish failed and nobody asked to send the variant again since. */
const IS_REFUSED = `r."status" = 'failed' AND s."fingerprint" <> ''`;

@Injectable()
export class CatalogueStreamRepository implements CatalogueStreamRepositoryPort {
  constructor(
    @InjectRepository(CatalogueStreamItemOrmEntity)
    private readonly ormRepository: Repository<CatalogueStreamItemOrmEntity>
  ) {}

  async listCandidates(
    scope: CatalogueStreamScope,
    after: CatalogueStreamCursor | null,
    limit: number
  ): Promise<CatalogueStreamCandidate[]> {
    const rows = (await this.ormRepository.query(
      `SELECT v."productId", v."id" AS "variantId",
              p."name", p."description", p."images", v."images" AS "variantImages",
              COALESCE(v."price", p."price")::text AS "price", p."currency",
              v."sku", COALESCE(v."gtin", v."ean") AS "barcode",
              v."attributes", p."features", p."categoryBreadcrumb" AS "category",
              COALESCE(v."taxRate", p."taxRate") AS "taxRate",
              EXISTS (
                SELECT 1 FROM "identifier_mappings" sp
                WHERE sp."entityType" = $4 AND sp."connectionId" = $1 AND sp."internalId" = v."id"
              ) AS "inShop",
              s."fingerprint", s."requestedAt", s."listingCreationRecordId",
              r."status" AS "recordStatus"
       ${MASTER_VARIANTS}
         AND (v."productId", v."id") > ($5, $6)
       ORDER BY v."productId", v."id"
       LIMIT $7`,
      [
        scope.connectionId,
        scope.masterConnectionId,
        CORE_ENTITY_TYPE.Product,
        CORE_ENTITY_TYPE.ShopProduct,
        after?.productId ?? '',
        after?.variantId ?? '',
        limit,
      ]
    )) as CandidateRow[];
    return rows.map(toCandidate);
  }

  async saveItem(key: CatalogueStreamItemKey, item: CatalogueStreamItem): Promise<void> {
    await this.ormRepository.query(
      `INSERT INTO "catalogue_stream_items"
         ("connectionId", "internalVariantId", "fingerprint", "requestedAt", "listingCreationRecordId")
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ("connectionId", "internalVariantId") DO UPDATE SET
         "fingerprint" = EXCLUDED."fingerprint",
         "requestedAt" = EXCLUDED."requestedAt",
         "listingCreationRecordId" = EXCLUDED."listingCreationRecordId",
         "updatedAt" = now()`,
      [
        key.connectionId,
        key.variantId,
        item.fingerprint,
        item.requestedAt,
        item.listingCreationRecordId,
      ]
    );
  }

  async restoreItem(
    key: CatalogueStreamItemKey,
    previous: CatalogueStreamItem | null
  ): Promise<void> {
    if (previous !== null) {
      await this.saveItem(key, previous);
      return;
    }
    await this.ormRepository.delete({
      connectionId: key.connectionId,
      internalVariantId: key.variantId,
    });
  }

  async countUnanswered(connectionId: string, since: Date): Promise<number> {
    const rows = (await this.ormRepository.query(
      `SELECT COUNT(*)::int AS "count"
       FROM "catalogue_stream_items" s
       LEFT JOIN "listing_creation_records" r ON r."id" = s."listingCreationRecordId"
       WHERE s."connectionId" = $1 AND s."requestedAt" >= $2
         AND (r."status" IS NULL OR r."status" = 'pending')`,
      [connectionId, since]
    )) as { count: number }[];
    return rows[0]?.count ?? 0;
  }

  async count(scope: CatalogueStreamScope): Promise<CatalogueStreamCounts> {
    const rows = (await this.ormRepository.query(
      `SELECT COUNT(*)::int AS "total",
              COUNT(*) FILTER (
                WHERE r."status" IN ('draft', 'published')
                   OR (s."connectionId" IS NOT NULL AND s."requestedAt" IS NULL)
              )::int AS "sent",
              COUNT(*) FILTER (WHERE ${IS_REFUSED})::int AS "refused"
       ${MASTER_VARIANTS}`,
      [scope.connectionId, scope.masterConnectionId, CORE_ENTITY_TYPE.Product]
    )) as { total: number; sent: number; refused: number }[];
    const { total, sent, refused } = rows[0] ?? { total: 0, sent: 0, refused: 0 };
    return { total, sent, refused, waiting: total - sent - refused };
  }

  async summarizeRefusals(): Promise<CatalogueStreamRefusalSummary[]> {
    return (await this.ormRepository.query(
      `SELECT s."connectionId", COUNT(*)::int AS "refused", MAX(${REFUSED_AT}) AS "lastRefusedAt"
       FROM "catalogue_stream_items" s
       JOIN "listing_creation_records" r ON r."id" = s."listingCreationRecordId"
       JOIN "product_variants" v ON v."id" = s."internalVariantId" AND v."isStale" = false
       WHERE ${IS_REFUSED}
       GROUP BY s."connectionId"`
    )) as CatalogueStreamRefusalSummary[];
  }

  async listRefusals(
    scope: CatalogueStreamScope,
    limit: number
  ): Promise<CatalogueStreamRefusal[]> {
    const rows = (await this.ormRepository.query(
      `SELECT v."productId", v."id" AS "variantId", p."name" AS "productName", v."sku",
              r."errors", ${REFUSED_AT} AS "refusedAt"
       ${MASTER_VARIANTS}
         AND ${IS_REFUSED}
       ORDER BY r."updatedAt" DESC, v."id"
       LIMIT $4`,
      [scope.connectionId, scope.masterConnectionId, CORE_ENTITY_TYPE.Product, limit]
    )) as (Omit<CatalogueStreamRefusal, 'errors'> & { errors: ListingCreationError[] | null })[];
    return rows.map((row) => ({ ...row, errors: row.errors ?? [] }));
  }

  async markRefusedForResend(connectionId: string): Promise<number> {
    const [, affected] = (await this.ormRepository.query(
      `UPDATE "catalogue_stream_items" s
       SET "fingerprint" = '', "updatedAt" = now()
       FROM "listing_creation_records" r
       WHERE s."connectionId" = $1
         AND r."id" = s."listingCreationRecordId" AND ${IS_REFUSED}`,
      [connectionId]
    )) as [unknown, number];
    return affected;
  }
}

function toCandidate(row: CandidateRow): CatalogueStreamCandidate {
  return {
    productId: row.productId,
    variantId: row.variantId,
    content: {
      name: row.name,
      description: row.description,
      images: row.images,
      variantImages: row.variantImages,
      price: row.price === null ? null : Number(row.price),
      currency: row.currency,
      sku: row.sku,
      barcode: row.barcode,
      attributes: row.attributes,
      features: row.features,
      category: row.category,
      taxRate: row.taxRate,
    },
    inShop: row.inShop,
    item:
      row.fingerprint === null
        ? null
        : {
            fingerprint: row.fingerprint,
            requestedAt: row.requestedAt,
            listingCreationRecordId: row.listingCreationRecordId,
          },
    recordStatus: row.recordStatus,
  };
}

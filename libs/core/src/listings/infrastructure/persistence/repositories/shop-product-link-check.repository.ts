/**
 * Shop Product Link Check Repository (#4729)
 *
 * Raw, parameterised SQL, like `CatalogueStreamRepository`: the comparison reads
 * `product_variants`, `products` and `identifier_mappings` by table name (the ADR-036
 * read-model join) and writes only this context's own tables.
 *
 * @module libs/core/src/listings/infrastructure/persistence/repositories
 * @implements {ShopProductLinkCheckRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { Repository, type EntityManager } from 'typeorm';

import type {
  ShopProductLinkCheckKey,
  ShopProductLinkCheckRepositoryPort,
} from '../../../domain/ports/shop-product-link-check-repository.port';
import type {
  LinkableVariant,
  ShopProductLinkCheck,
  ShopProductLinkDecision,
  UncomparedShopProduct,
} from '../../../domain/types/shop-product-link.types';
import type { ShopProductPage } from '../../../domain/types/shop-product-list.types';
import { ShopProductLinkCheckOrmEntity } from '../entities/shop-product-link-check.orm-entity';
import { SUGGESTED_BY_ANOTHER_ROW, linkObstacleSql } from './shop-product-link-obstacle.sql';

/** What TypeORM answers for an `UPDATE ... RETURNING`. */
type UpdateResult = [ShopProductLinkCheck[], number];

/** Nobody works on the check any more: it failed, or its job went silent. */
const IS_STOPPED = `("failedAt" IS NOT NULL OR "updatedAt" < $2)`;

/** Keeps the listing index inside the size PostgreSQL allows for one entry. */
const NAME_MAX_LENGTH = 500;

@Injectable()
export class ShopProductLinkCheckRepository implements ShopProductLinkCheckRepositoryPort {
  constructor(
    @InjectRepository(ShopProductLinkCheckOrmEntity)
    private readonly ormRepository: Repository<ShopProductLinkCheckOrmEntity>
  ) {}

  async find(connectionId: string): Promise<ShopProductLinkCheck | null> {
    return this.ormRepository.findOne({ where: { connectionId } });
  }

  async begin(
    key: ShopProductLinkCheckKey,
    stalledBefore: Date
  ): Promise<ShopProductLinkCheck | null> {
    const rows = (await this.ormRepository.query(
      `INSERT INTO "shop_product_link_checks" AS c ("connectionId", "checkId", "phase")
       VALUES ($1, $3, 'reading')
       ON CONFLICT ("connectionId") DO UPDATE SET
         "checkId" = EXCLUDED."checkId", "phase" = 'reading', "cursor" = NULL, "step" = 0,
         "readCount" = 0, "approvedByUserId" = NULL, "startedAt" = now(),
         "finishedAt" = NULL, "failedAt" = NULL, "updatedAt" = now()
       WHERE c."phase" = 'ready' OR c."failedAt" IS NOT NULL OR c."updatedAt" < $2
       RETURNING *`,
      [key.connectionId, stalledBefore, key.checkId]
    )) as ShopProductLinkCheck[];
    return rows[0] ?? null;
  }

  resume(connectionId: string, stalledBefore: Date): Promise<ShopProductLinkCheck | null> {
    return this.update(
      `"failedAt" = NULL, "step" = "step" + 1`,
      `"connectionId" = $1 AND "phase" <> 'ready' AND ${IS_STOPPED}`,
      [connectionId, stalledBefore]
    );
  }

  beginLinking(connectionId: string, userId: string | null): Promise<ShopProductLinkCheck | null> {
    return this.update(
      `"phase" = 'linking', "step" = "step" + 1, "approvedByUserId" = $2`,
      `"connectionId" = $1 AND "phase" = 'ready'`,
      [connectionId, userId]
    );
  }

  claim({ connectionId, checkId }: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null> {
    return this.update(
      `"failedAt" = NULL`,
      `"connectionId" = $1 AND "checkId" = $2 AND "phase" <> 'ready'`,
      [connectionId, checkId]
    );
  }

  nextStep({
    connectionId,
    checkId,
  }: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null> {
    return this.update(`"step" = "step" + 1`, `"connectionId" = $1 AND "checkId" = $2`, [
      connectionId,
      checkId,
    ]);
  }

  async fail({ connectionId, checkId }: ShopProductLinkCheckKey): Promise<void> {
    await this.update(
      `"failedAt" = now()`,
      `"connectionId" = $1 AND "checkId" = $2 AND "phase" <> 'ready'`,
      [connectionId, checkId]
    );
  }

  savePage(
    { connectionId, checkId }: ShopProductLinkCheckKey,
    page: ShopProductPage
  ): Promise<ShopProductLinkCheck | null> {
    // One statement cannot insert the same key twice, so the last of two equal rows wins.
    const items = [
      ...new Map(page.items.map((item) => [item.externalProductId, item])).values(),
    ].map((item) => ({ ...item, name: item.name.slice(0, NAME_MAX_LENGTH) }));
    const isLast = page.nextCursor === null;

    return this.ormRepository.manager.transaction(async (manager) => {
      const check = await this.update(
        `"phase" = $3, "cursor" = $4, "readCount" = "readCount" + $5`,
        `"connectionId" = $1 AND "checkId" = $2 AND "phase" = 'reading'`,
        [connectionId, checkId, isLast ? 'comparing' : 'reading', page.nextCursor, items.length],
        manager
      );
      if (check === null) {
        return null;
      }
      await manager.query(
        `INSERT INTO "shop_product_links"
           ("connectionId", "checkId", "externalProductId", "externalParentProductId",
            "externalVariantId", "name", "variantName", "sku", "barcode", "url")
         SELECT $1, $2, i."externalProductId", i."externalParentProductId",
                i."externalVariantId", i."name", i."variantName", i."sku", i."barcode", i."url"
         FROM jsonb_to_recordset($3::jsonb) AS i(
           "externalProductId" text, "externalParentProductId" text, "externalVariantId" text,
           "name" text, "variantName" text, "sku" text, "barcode" text, "url" text)
         ON CONFLICT ("connectionId", "externalProductId") DO UPDATE SET
           "checkId" = EXCLUDED."checkId",
           "externalParentProductId" = EXCLUDED."externalParentProductId",
           "externalVariantId" = EXCLUDED."externalVariantId",
           "name" = EXCLUDED."name", "variantName" = EXCLUDED."variantName",
           "sku" = EXCLUDED."sku", "barcode" = EXCLUDED."barcode", "url" = EXCLUDED."url",
           "status" = 'pending'`,
        [connectionId, checkId, JSON.stringify(items)]
      );
      if (isLast) {
        await manager.query(
          `DELETE FROM "shop_product_links" WHERE "connectionId" = $1 AND "checkId" <> $2`,
          [connectionId, checkId]
        );
      }
      return check;
    });
  }

  async listUncompared(
    { connectionId, checkId }: ShopProductLinkCheckKey,
    limit: number
  ): Promise<UncomparedShopProduct[]> {
    return (await this.ormRepository.query(
      `SELECT l."id", l."externalProductId", l."sku", l."barcode",
              v."id" AS "mappedVariantId",
              (m."internalId" IS NOT NULL AND v."id" IS NULL) AS "mappedToOther",
              (SELECT COUNT(*)::int FROM "shop_product_links" s
                WHERE s."connectionId" = $1 AND s."sku" = l."sku") AS "sameSkuInShop",
              (SELECT COUNT(*)::int FROM "shop_product_links" s
                WHERE s."connectionId" = $1 AND s."barcode" = l."barcode") AS "sameBarcodeInShop"
       FROM "shop_product_links" l
       LEFT JOIN "identifier_mappings" m
         ON m."entityType" = $3 AND m."connectionId" = $1 AND m."externalId" = l."externalProductId"
        AND m."platformType" = (SELECT c."platformType" FROM "connections" c WHERE c."id" = $1)
       LEFT JOIN "product_variants" v ON v."id" = m."internalId"
       WHERE l."connectionId" = $1 AND l."checkId" = $2 AND l."status" = 'pending'
       ORDER BY l."id"
       LIMIT $4`,
      [connectionId, checkId, CORE_ENTITY_TYPE.ShopProduct, limit]
    )) as UncomparedShopProduct[];
  }

  async findLinkableVariants(
    masterConnectionId: string,
    { skus, barcodes }: { skus: string[]; barcodes: string[] }
  ): Promise<LinkableVariant[]> {
    if (skus.length === 0 && barcodes.length === 0) {
      return [];
    }
    return (await this.ormRepository.query(
      `SELECT v."id" AS "variantId", v."sku", v."ean", v."gtin"
       FROM "product_variants" v
       WHERE v."isStale" = false
         AND (v."sku" = ANY($1) OR v."ean" = ANY($2) OR v."gtin" = ANY($2))
         AND EXISTS (
           SELECT 1 FROM "identifier_mappings" m
           WHERE m."entityType" = $3 AND m."connectionId" = $4 AND m."internalId" = v."productId"
         )`,
      [skus, barcodes, CORE_ENTITY_TYPE.Product, masterConnectionId]
    )) as LinkableVariant[];
  }

  async saveDecisions(
    decisions: { id: string; decision: ShopProductLinkDecision }[]
  ): Promise<void> {
    await this.ormRepository.query(
      `UPDATE "shop_product_links" l SET
         "status" = d."status", "reason" = d."reason", "method" = d."method",
         "candidateVariantIds" = d."candidateVariantIds",
         -- An approval outlives a new check only while the same link does.
         "approvedAt" = CASE WHEN ${SAME_LINK} THEN l."approvedAt" END,
         "approvedByUserId" = CASE WHEN ${SAME_LINK} THEN l."approvedByUserId" END,
         "variantId" = d."variantId"
       FROM jsonb_to_recordset($1::jsonb) AS d(
         "id" uuid, "status" text, "reason" text, "method" text, "variantId" text,
         "candidateVariantIds" jsonb)
       WHERE l."id" = d."id"`,
      [JSON.stringify(decisions.map(({ id, decision }) => ({ id, ...decision })))]
    );
  }

  finishComparing({
    connectionId,
    checkId,
  }: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null> {
    return this.ormRepository.manager.transaction(async (manager) => {
      const check = await this.update(
        `"phase" = 'ready', "finishedAt" = now()`,
        `"connectionId" = $1 AND "checkId" = $2 AND "phase" = 'comparing'`,
        [connectionId, checkId],
        manager
      );
      if (check !== null) {
        await manager.query(
          `UPDATE "shop_product_links" t SET
             "status" = 'unclear', "reason" = o."reason", "variantId" = NULL,
             "candidateVariantIds" = jsonb_build_array(t."variantId")
           FROM (
             SELECT l."id",
                    ${linkObstacleSql('l."variantId"', SUGGESTED_BY_ANOTHER_ROW)} AS "reason"
             FROM "shop_product_links" l
             JOIN "product_variants" v ON v."id" = l."variantId"
             WHERE l."connectionId" = $1 AND l."status" = 'suggested'
           ) o
           WHERE t."id" = o."id" AND o."reason" IS NOT NULL`,
          [connectionId]
        );
      }
      return check;
    });
  }

  finishLinking({
    connectionId,
    checkId,
  }: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null> {
    return this.update(
      `"phase" = 'ready', "approvedByUserId" = NULL`,
      `"connectionId" = $1 AND "checkId" = $2 AND "phase" = 'linking'`,
      [connectionId, checkId]
    );
  }

  async listWithSuggestions(
    since: Date
  ): Promise<{ connectionId: string; checkId: string; suggested: number }[]> {
    return (await this.ormRepository.query(
      `SELECT c."connectionId", c."checkId", COUNT(*)::int AS "suggested"
       FROM "shop_product_link_checks" c
       JOIN "shop_product_links" l
         ON l."connectionId" = c."connectionId" AND l."status" = 'suggested'
       WHERE c."phase" = 'ready' AND c."finishedAt" >= $1
       GROUP BY c."connectionId", c."checkId"`,
      [since]
    )) as { connectionId: string; checkId: string; suggested: number }[];
  }

  private async update(
    set: string,
    where: string,
    params: unknown[],
    manager: EntityManager = this.ormRepository.manager
  ): Promise<ShopProductLinkCheck | null> {
    const [rows]: UpdateResult = await manager.query(
      `UPDATE "shop_product_link_checks" SET ${set}, "updatedAt" = now() WHERE ${where} RETURNING *`,
      params
    );
    return rows[0] ?? null;
  }
}

const SAME_LINK = `d."status" = 'linked' AND d."variantId" = l."variantId"`;

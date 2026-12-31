/**
 * Shop Product Link Repository (#4729)
 *
 * Joins `products`, `product_variants` and `identifier_mappings` by table name (the
 * ADR-036 read-model join) and writes only this context's own table.
 *
 * @module libs/core/src/listings/infrastructure/persistence/repositories
 * @implements {ShopProductLinkRepositoryPort}
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { In, Not, Repository } from 'typeorm';

import type { ShopProductLinkRepositoryPort } from '../../../domain/ports/shop-product-link-repository.port';
import type {
  ShopProductLink,
  ShopProductLinkCounts,
  ShopProductLinkFilter,
  ShopProductLinkReason,
  ShopProductLinkVariant,
} from '../../../domain/types/shop-product-link.types';
import { ShopProductLinkOrmEntity } from '../entities/shop-product-link.orm-entity';
import { linkObstacleSql } from './shop-product-link-obstacle.sql';

@Injectable()
export class ShopProductLinkRepository implements ShopProductLinkRepositoryPort {
  constructor(
    @InjectRepository(ShopProductLinkOrmEntity)
    private readonly ormRepository: Repository<ShopProductLinkOrmEntity>
  ) {}

  async list(
    connectionId: string,
    { status, limit, offset }: ShopProductLinkFilter
  ): Promise<ShopProductLink[]> {
    const rows = await this.ormRepository.find({
      where: { connectionId, status: status ?? Not('pending') },
      order: { name: 'ASC', id: 'ASC' },
      take: limit,
      skip: offset,
    });
    return rows.flatMap(toDomain);
  }

  async count(connectionId: string): Promise<ShopProductLinkCounts> {
    const rows = (await this.ormRepository.query(
      `SELECT "status", COUNT(*)::int AS "count" FROM "shop_product_links"
       WHERE "connectionId" = $1 AND "status" <> 'pending' GROUP BY "status"`,
      [connectionId]
    )) as { status: keyof ShopProductLinkCounts; count: number }[];
    return {
      suggested: 0,
      unclear: 0,
      unmatched: 0,
      linked: 0,
      ...Object.fromEntries(rows.map(({ status, count }) => [status, count])),
    };
  }

  async findByIds(connectionId: string, ids: readonly string[]): Promise<ShopProductLink[]> {
    const rows = await this.ormRepository.find({ where: { connectionId, id: In([...ids]) } });
    return rows.flatMap(toDomain);
  }

  async describeVariants(variantIds: readonly string[]): Promise<ShopProductLinkVariant[]> {
    if (variantIds.length === 0) {
      return [];
    }
    return (await this.ormRepository.query(
      `SELECT v."id" AS "variantId", v."productId", p."name" AS "productName", v."attributes",
              v."sku", COALESCE(v."gtin", v."ean") AS "barcode"
       FROM "product_variants" v JOIN "products" p ON p."id" = v."productId"
       WHERE v."id" = ANY($1) AND v."isStale" = false`,
      [variantIds]
    )) as ShopProductLinkVariant[];
  }

  async findObstacle(
    { id, connectionId }: Pick<ShopProductLink, 'id' | 'connectionId'>,
    variantId: string
  ): Promise<ShopProductLinkReason | null> {
    const rows = (await this.ormRepository.query(
      `SELECT ${linkObstacleSql('v."id"')} AS "reason"
       FROM "shop_product_links" l
       JOIN "product_variants" v ON v."id" = $3
       WHERE l."connectionId" = $1 AND l."id" = $2`,
      [connectionId, id, variantId]
    )) as { reason: ShopProductLinkReason | null }[];
    return rows[0]?.reason ?? null;
  }

  async markLinked(linkId: string, variantId: string, userId: string | null): Promise<void> {
    await this.ormRepository.update(linkId, {
      status: 'linked',
      variantId,
      approvedAt: new Date(),
      approvedByUserId: userId,
    });
  }

  async refuse(
    linkId: string,
    reason: ShopProductLinkReason | null,
    variantId: string
  ): Promise<void> {
    await this.ormRepository.update(linkId, {
      status: reason === null ? 'unmatched' : 'unclear',
      reason,
      variantId: null,
      candidateVariantIds: reason === null ? [] : [variantId],
    });
  }

  async markUnlinked(linkId: string): Promise<void> {
    // The reason stays on a linked row that somebody picked, so the row goes back to it.
    await this.ormRepository.query(
      `UPDATE "shop_product_links" SET
         "status" = CASE WHEN "reason" IS NULL THEN 'suggested' ELSE 'unclear' END,
         "variantId" = CASE WHEN "reason" IS NULL THEN "variantId" END,
         "approvedAt" = NULL, "approvedByUserId" = NULL
       WHERE "id" = $1`,
      [linkId]
    );
  }

  async hasLinkedSibling(
    connectionId: string,
    productId: string,
    variantId: string
  ): Promise<boolean> {
    return this.exists(
      `SELECT 1 FROM "product_variants" v
       JOIN "identifier_mappings" m
         ON m."entityType" = $4 AND m."connectionId" = $1 AND m."internalId" = v."id"
       WHERE v."productId" = $2 AND v."id" <> $3`,
      [connectionId, productId, variantId, CORE_ENTITY_TYPE.ShopProduct]
    );
  }

  async keepsVariantsSeparate(connectionId: string, productId: string): Promise<boolean> {
    // The status is not asked for: a new check resets it while the link stays.
    return this.exists(
      `SELECT 1 FROM "product_variants" v
       JOIN "shop_product_links" l ON l."connectionId" = $1 AND l."variantId" = v."id"
       JOIN "identifier_mappings" m
         ON m."entityType" = $3 AND m."connectionId" = $1 AND m."internalId" = v."id"
        AND m."externalId" = l."externalProductId"
       WHERE v."productId" = $2 AND l."approvedAt" IS NOT NULL
         AND l."externalParentProductId" IS NULL`,
      [connectionId, productId, CORE_ENTITY_TYPE.ShopProduct]
    );
  }

  private async exists(query: string, params: unknown[]): Promise<boolean> {
    const rows = (await this.ormRepository.query(
      `SELECT EXISTS (${query}) AS "found"`,
      params
    )) as { found: boolean }[];
    return rows[0]?.found === true;
  }
}

/** A row that waits for the comparison has nothing to show yet. */
function toDomain(row: ShopProductLinkOrmEntity): ShopProductLink[] {
  const { status } = row;
  if (status === 'pending') {
    return [];
  }
  return [
    {
      id: row.id,
      connectionId: row.connectionId,
      externalProductId: row.externalProductId,
      externalParentProductId: row.externalParentProductId,
      externalVariantId: row.externalVariantId,
      name: row.name,
      variantName: row.variantName,
      sku: row.sku,
      barcode: row.barcode,
      url: row.url,
      status,
      reason: row.reason,
      method: row.method,
      variantId: row.variantId,
      candidateVariantIds: row.candidateVariantIds,
      approvedAt: row.approvedAt,
    },
  ];
}

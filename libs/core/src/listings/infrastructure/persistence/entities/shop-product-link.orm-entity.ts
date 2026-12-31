/**
 * Shop Product Link ORM Entity (#4729)
 *
 * One orderable product of a shop, beside the catalogue variant it matches. No FK to
 * `product_variants` or `connections`: indexed references by value, like the rest of
 * this context. The link that counts is the `identifier_mappings` row.
 *
 * @module libs/core/src/listings/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { ShopProductLinkStatus } from '../../../domain/types/shop-product-link.types';
import type {
  ShopProductLinkMethod,
  ShopProductLinkReason,
} from '../../../domain/types/shop-product-link.types';

@Entity('shop_product_links')
@Index('UQ_shop_product_links_product', ['connectionId', 'externalProductId'], { unique: true })
@Index('IDX_shop_product_links_status', ['connectionId', 'status', 'name', 'id'])
@Index('IDX_shop_product_links_parent', ['connectionId', 'externalParentProductId'])
@Index('IDX_shop_product_links_variant', ['connectionId', 'variantId'])
@Index('IDX_shop_product_links_sku', ['connectionId', 'sku'])
@Index('IDX_shop_product_links_barcode', ['connectionId', 'barcode'])
export class ShopProductLinkOrmEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_shop_product_links' })
  id!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  /** The check that last saw the product in the shop. */
  @Column({ type: 'uuid' })
  checkId!: string;

  @Column({ type: 'text' })
  externalProductId!: string;

  @Column({ type: 'text', nullable: true })
  externalParentProductId!: string | null;

  @Column({ type: 'text', nullable: true })
  externalVariantId!: string | null;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text', nullable: true })
  variantName!: string | null;

  @Column({ type: 'text', nullable: true })
  sku!: string | null;

  /** In the one form codes are compared in, see `toBarcodeKey`. */
  @Column({ type: 'text', nullable: true })
  barcode!: string | null;

  @Column({ type: 'text', nullable: true })
  url!: string | null;

  @Column({ type: 'text', default: 'pending' })
  status!: ShopProductLinkStatus;

  @Column({ type: 'text', nullable: true })
  reason!: ShopProductLinkReason | null;

  @Column({ type: 'text', nullable: true })
  method!: ShopProductLinkMethod | null;

  @Column({ type: 'text', nullable: true })
  variantId!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  candidateVariantIds!: string[];

  @Column({ type: 'timestamptz', nullable: true })
  approvedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  approvedByUserId!: string | null;
}

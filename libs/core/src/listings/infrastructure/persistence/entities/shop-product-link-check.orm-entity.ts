/**
 * Shop Product Link Check ORM Entity (#4729)
 *
 * The last check of one shop: one row per connection.
 *
 * @module libs/core/src/listings/infrastructure/persistence/entities
 */
import { Column, Entity, PrimaryColumn } from 'typeorm';

import { ShopProductLinkPhase } from '../../../domain/types/shop-product-link.types';

@Entity('shop_product_link_checks')
export class ShopProductLinkCheckOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_shop_product_link_checks' })
  connectionId!: string;

  @Column({ type: 'uuid' })
  checkId!: string;

  @Column({ type: 'text' })
  phase!: ShopProductLinkPhase;

  @Column({ type: 'text', nullable: true })
  cursor!: string | null;

  @Column({ type: 'integer', default: 0 })
  step!: number;

  @Column({ type: 'integer', default: 0 })
  readCount!: number;

  @Column({ type: 'text', nullable: true })
  approvedByUserId!: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  startedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  failedAt!: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;
}

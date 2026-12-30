/**
 * Listing Creation Record ORM Entity
 *
 * TypeORM entity for the `listing_creation_records` table — OL-initiated shop
 * product publish attempts (#1042). Sibling of `offer_creation_records`.
 *
 * @module libs/core/src/listings/infrastructure/persistence/entities
 * @see {@link ListingCreationRecord} for the corresponding domain entity
 */
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

import { ListingCreationStatus } from '../../../domain/types/listing-creation-record.types';
import type {
  ListingCreationError,
  ShopPublishRequestSnapshot,
} from '../../../domain/types/listing-creation-record.types';

@Entity('listing_creation_records')
@Index(['internalVariantId', 'connectionId'])
@Index(['connectionId'])
@Index(['status'])
// Partial composite index for the `findByExternalProductIdAndConnectionId`
// lookup. `WHERE "externalProductId" IS NOT NULL` keeps pending rows (null
// external id) out of the index. Explicit name so the migration `down()` can
// target it deterministically.
@Index(
  'IDX_listing_creation_records_external_product_connection',
  ['externalProductId', 'connectionId'],
  {
    where: '"externalProductId" IS NOT NULL',
  },
)
export class ListingCreationRecordOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  internalVariantId!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text', nullable: true })
  externalProductId!: string | null;

  @Column({ type: 'text' })
  status!: ListingCreationStatus;

  @Column({ type: 'jsonb', nullable: true })
  errors!: ListingCreationError[] | null;

  /**
   * Non-fatal warnings reported by the adapter on a successful publish (#1131).
   * Null when the adapter reported no warnings. Never set on failed records.
   */
  @Column({ type: 'jsonb', nullable: true })
  warnings!: string[] | null;

  /**
   * Parent bulk-batch this publish belongs to (#1044). Null for single
   * publishes. No FK enforced at the schema level (matches `connectionId` and
   * the `offer_creation_records.bulkBatchId` precedent); application code
   * maintains referential integrity.
   */
  @Column({ type: 'uuid', nullable: true })
  @Index('IDX_listing_creation_records_bulkBatchId')
  bulkBatchId!: string | null;

  /**
   * Persisted per-item publish request snapshot (#1845). Enables the bulk
   * shop-publish retry to rebuild the original payload for a failed child.
   * Null for single publishes / records created before the column existed.
   */
  @Column({ type: 'jsonb', nullable: true })
  request!: ShopPublishRequestSnapshot | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

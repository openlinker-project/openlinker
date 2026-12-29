/**
 * Catalogue Stream Item ORM Entity (#4710)
 *
 * What the stream last sent of one variant to one shop connection. The outcome is not
 * stored here: it is the status of the `listing_creation_records` row the publish wrote.
 *
 * No FK to `product_variants` or `listing_creation_records`: indexed references by
 * value, like the rest of this context.
 *
 * @module libs/core/src/listings/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('catalogue_stream_items')
@Index('IDX_catalogue_stream_items_record', ['listingCreationRecordId'])
export class CatalogueStreamItemOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_catalogue_stream_items' })
  connectionId!: string;

  @PrimaryColumn({ type: 'text', primaryKeyConstraintName: 'PK_catalogue_stream_items' })
  internalVariantId!: string;

  @Column({ type: 'text' })
  fingerprint!: string;

  @Column({ type: 'timestamptz', nullable: true })
  requestedAt!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  listingCreationRecordId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

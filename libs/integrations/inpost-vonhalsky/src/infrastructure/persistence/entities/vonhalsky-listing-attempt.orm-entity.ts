/**
 * InPost Von Halsky Listing Attempt ORM Entity
 *
 * Table `inpost_vonhalsky_listing_attempts`: the newest create or reopen of
 * each variant. The unique index is what lets only one of two concurrent
 * creates go on.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

// A value import: the column type feeds the decorator metadata.
import { VonHalskyListingAttemptKind } from '../../../domain/types/vonhalsky-listing-attempt.types';

@Entity('inpost_vonhalsky_listing_attempts')
@Index('UQ_inpost_vonhalsky_listing_attempts_variant', ['connectionId', 'externalId'], { unique: true })
@Index('IDX_inpost_vonhalsky_listing_attempts_offer', ['connectionId', 'offerId'])
export class VonHalskyListingAttemptOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid')
  connectionId!: string;

  @Column({ type: 'varchar' })
  externalId!: string;

  @Column({ type: 'varchar' })
  kind!: VonHalskyListingAttemptKind;

  @Column({ type: 'integer', default: 1 })
  version!: number;

  @Column({ type: 'varchar', nullable: true })
  offerId!: string | null;

  @Column({ type: 'varchar', nullable: true })
  commandId!: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  attemptedAt!: Date;
}

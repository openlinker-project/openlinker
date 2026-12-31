/**
 * Unlinked Offer ORM Entity (#4749)
 *
 * @module libs/core/src/listings/infrastructure/persistence/entities
 * @see {@link UnlinkedOffer} for the corresponding domain entity
 */
import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('unlinked_offers')
@Index('UQ_unlinked_offers_connection_offer', ['connectionId', 'externalOfferId'], { unique: true })
export class UnlinkedOfferOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'text' })
  externalOfferId!: string;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ type: 'text', nullable: true })
  externalRef!: string | null;

  @Column({ type: 'text', nullable: true })
  sku!: string | null;

  @Column({ type: 'text', nullable: true })
  ean!: string | null;

  @Column({ type: 'text', nullable: true })
  gtin!: string | null;

  @Column({ type: 'text', nullable: true })
  publicationStatus!: string | null;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ type: 'timestamptz' })
  firstSeenAt!: Date;

  @Column({ type: 'timestamptz' })
  lastSeenAt!: Date;
}

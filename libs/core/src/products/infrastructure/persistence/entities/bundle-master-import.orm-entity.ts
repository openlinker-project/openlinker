/**
 * Bundle Master Import ORM Entity (#4770)
 *
 * One row per bundle product of a product master: what the last automatic import
 * of its composition did, and why when it changed nothing. A product the master
 * no longer sells as a bundle loses its row.
 *
 * No FK: indexed references by value, like `bundle_definitions`.
 *
 * @module libs/core/src/products/infrastructure/persistence/entities
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('bundle_master_imports')
@Index('IDX_bundle_master_imports_variant', ['variantId'])
@Index('IDX_bundle_master_imports_outcome', ['outcome', 'checkedAt'])
export class BundleMasterImportOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_bundle_master_imports' })
  connectionId!: string;

  /** The bundle product's id in the master. */
  @PrimaryColumn({ type: 'text', primaryKeyConstraintName: 'PK_bundle_master_imports' })
  externalProductId!: string;

  /** The bundle product's OpenLinker id. */
  @Column({ type: 'text' })
  productId!: string;

  /** The variant that holds the definition; `NULL` when none could be chosen. */
  @Column({ type: 'text', nullable: true })
  variantId!: string | null;

  /** `imported | unchanged | refused | kept`, coerced on read. */
  @Column({ type: 'text' })
  outcome!: string;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'text', nullable: true })
  detail!: string | null;

  /** The master's ids of the components a refusal names. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  componentIds!: unknown;

  @Column({ type: 'timestamptz' })
  checkedAt!: Date;
}

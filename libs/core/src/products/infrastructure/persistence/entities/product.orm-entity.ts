/**
 * Product ORM Entity
 *
 * TypeORM entity representing the products table in PostgreSQL.
 * Stores canonical product data with internal IDs only. External identifiers
 * live in the identifier_mappings table.
 *
 * @module libs/core/src/products/infrastructure/persistence/entities
 */
import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import type { ProductGpsr } from '../../../domain/types/product-gpsr.types';

@Entity('products')
export class ProductOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column()
  name!: string;

  @Column({ type: 'varchar', nullable: true })
  sku!: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  price!: number | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  currency!: string | null;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  images!: string[] | null;

  /**
   * Source-platform external category ids (#1034 / ADR-023 §0) — the input for
   * per-source-category mapping. Null until a product sync populates it.
   */
  @Column({ type: 'jsonb', nullable: true })
  categories!: string[] | null;

  /**
   * Source-platform product-level attributes (#1752) — `{ name, value }[]`
   * (e.g. Brand / Material), distinct from variant-distinguishing attributes.
   * Null until a product sync populates it.
   */
  @Column({ type: 'jsonb', nullable: true })
  features!: { name: string; value: string }[] | null;

  /**
   * The master's own category path, root to leaf (`{ id, name }[]`). Null until
   * a product sync populates it, and for a master that does not report one.
   */
  @Column({ type: 'jsonb', nullable: true })
  categoryBreadcrumb!: { id: string; name: string }[] | null;

  /**
   * Neutral tax-rate code the ProductMaster stated for this product (#2054,
   * ADR-063) - percent-as-string (`'23'`) or an exemption code (`'zw'`).
   * Populated by product sync, never by a person.
   *
   * Null carries TWO meanings, disambiguated by `taxRateReadAt`: null with a
   * null timestamp is *never checked*; null with a timestamp is *checked, and
   * the shop has no rate*. A single nullable column cannot tell those apart,
   * and on the day this ships every row is the first one.
   */
  @Column({ type: 'varchar', length: 16, nullable: true })
  taxRate!: string | null;

  /** ISO 3166-1 alpha-2 the rate was resolved against. Provenance only. */
  @Column({ type: 'varchar', length: 2, nullable: true })
  taxRateCountry!: string | null;

  /**
   * When the master was last asked. `timestamptz` rather than bare `timestamp`
   * so the write is stored without a silent tz coercion (the #1296 correction).
   */
  @Column({ type: 'timestamptz', nullable: true })
  taxRateReadAt!: Date | null;

  /**
   * Why the master could not state a rate (#2264), when it could not.
   *
   * Meaningful ONLY alongside `taxRateReadAt IS NOT NULL AND taxRate IS NULL`.
   * Null means no reason was recorded - never `not-configured`, which is a real
   * answer the shop gave. Untyped varchar on purpose: a new reason must not
   * need a migration, and an unrecognised value degrades to "no reason given".
   */
  @Column({ type: 'varchar', length: 32, nullable: true })
  taxRateUnknownReason!: string | null;

  /**
   * GPSR data the ProductMaster stated (`ProductGpsr`), by value. Null when
   * the master stated none or never reported any - the column cannot tell
   * those apart, and nothing needs it to: both mean there is nothing to
   * declare from the catalogue.
   */
  @Column({ type: 'jsonb', nullable: true })
  gpsr!: ProductGpsr | null;

  /**
   * The office's "do this before the box closes" steps (#4370). OpenLinker-owned: never part of a
   * master upsert, written only by the packing-steps service. Default `[]`.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  packingSteps!: { text: string }[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

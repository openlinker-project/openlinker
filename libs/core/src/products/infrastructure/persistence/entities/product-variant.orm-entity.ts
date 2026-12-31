/**
 * Product Variant ORM Entity
 *
 * TypeORM entity representing the product_variants table in PostgreSQL.
 * Stores product variant data (e.g., size/color combinations) with internal IDs only.
 * External identifiers live in the identifier_mappings table.
 *
 * @module libs/core/src/products/infrastructure/persistence/entities
 */
import {
  Check,
  Entity,
  Index,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { ProductOrmEntity } from './product.orm-entity';

@Entity('product_variants')
@Index('IDX_product_variants_productId', ['productId'])
// #3588: same names as the migration, so the synchronize-built test schema
// enforces the cost pair and the non-negative rule too.
@Check('CHK_product_variants_cost_pair', '("netUnitCost" IS NULL) = ("costCurrency" IS NULL)')
@Check('CHK_product_variants_cost_non_negative', '"netUnitCost" IS NULL OR "netUnitCost" >= 0')
export class ProductVariantOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text' })
  productId!: string;

  @ManyToOne(() => ProductOrmEntity)
  @JoinColumn({ name: 'productId' })
  product!: ProductOrmEntity;

  @Column({ type: 'varchar', nullable: true })
  sku!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  attributes!: Record<string, string> | null;

  @Column({ type: 'varchar', nullable: true })
  ean!: string | null;

  @Column({ type: 'varchar', nullable: true })
  gtin!: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  price!: number | null;

  // Pictures the master dedicates to this variant (absolute URLs, in order).
  // Sync-derived like `attributes`, so the master-sync upsert owns it; null
  // means "no picture of its own", never "no images".
  @Column({ type: 'jsonb', nullable: true })
  images!: string[] | null;

  // Soft-mark for a variant that no longer appears in the master's
  // getProductVariants response, or whose product 404s at the master
  // (#1599 — the products-context counterpart of inventory_items.isStale,
  // #1478). Excluded from nothing at the persistence layer; consulted by
  // order-item resolution to fail early. Cleared (false, staleAt=null) when
  // the variant reappears via upsert.
  @Column({ type: 'boolean', default: false })
  isStale!: boolean;

  // `timestamptz` (not bare `timestamp`) so the `NOW()` write is stored without a
  // silent tz coercion — the #1296 correction applied to invoice_records (#1599).
  @Column({ type: 'timestamptz', nullable: true })
  staleAt!: Date | null;

  // ADR-077: true while the variant's stored price may still be the NET figure
  // a pre-ADR-077 master adapter reported. Set only by the migration that
  // introduced it; cleared by the first upsert that carries a price.
  @Column({ type: 'boolean', default: false })
  priceBasisPending!: boolean;

  /**
   * Per-variant tax-rate OVERRIDE (#2054, ADR-063). Set only by a master that
   * keys tax per variant (WooCommerce can; PrestaShop keys on the product, so
   * these stay null there and the product's rate applies).
   *
   * A present override always wins for a line carrying this variant id - it is
   * the more specific statement of the same fact, not a conflict to arbitrate.
   * Same null semantics as the product column: `taxRateReadAt` separates
   * *never checked* from *checked, no rate*.
   */
  @Column({ type: 'varchar', length: 16, nullable: true })
  taxRate!: string | null;

  /** ISO 3166-1 alpha-2 the override was resolved against. Provenance only. */
  @Column({ type: 'varchar', length: 2, nullable: true })
  taxRateCountry!: string | null;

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
   * Physical weight/dimensions master data (#3403, mockup-parity epic #3401).
   * Operator-authored at the product/variant level, never captured at the
   * pack bench — the bench (#3419) only DISPLAYS these, it never scales or
   * measures a parcel. `null` means "not recorded", not zero.
   *
   * Units: grams and millimetres, matching `weightGrams`'s existing sibling
   * usage in `libs/core/src/shipping` (`ParcelSpec.weightGrams`) so a value
   * captured here needs no conversion when it later feeds a real shipment.
   */
  @Column({ type: 'int', nullable: true })
  weightGrams!: number | null;

  @Column({ type: 'int', nullable: true })
  lengthMm!: number | null;

  @Column({ type: 'int', nullable: true })
  widthMm!: number | null;

  @Column({ type: 'int', nullable: true })
  heightMm!: number | null;

  /**
   * Operator-authored net unit cost (#3588, D27). numeric surfaces as a string.
   * Pair CHECK + non-negative CHECK live in the migration
   * (`CHK_product_variants_cost_pair` / `..._cost_non_negative`).
   */
  @Column({ type: 'numeric', precision: 12, scale: 4, nullable: true })
  netUnitCost!: string | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  costCurrency!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  costUpdatedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  costUpdatedByUserId!: string | null;

  /**
   * The office's "do this before the box closes" steps (#4370). OpenLinker-owned: never part of a
   * master upsert, written only by the packing-steps service. Default `[]`.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  packingSteps!: { text: string }[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

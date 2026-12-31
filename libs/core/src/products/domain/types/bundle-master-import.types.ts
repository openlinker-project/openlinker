/**
 * Automatic import of bundle compositions from the product master (#4770, ADR-083 #14)
 *
 * After a product sync, OpenLinker reads the composition of every product a
 * `BundleReader` master sells as a bundle and writes it as a bundle definition.
 * These types record where each definition version came from and what the last
 * import found, so an operator can see a composition that was not imported, and
 * why.
 *
 * @module libs/core/src/products/domain/types
 */

/** Who wrote a definition version. */
export const BundleDefinitionSourceKindValues = ['operator', 'master'] as const;
export type BundleDefinitionSourceKind = (typeof BundleDefinitionSourceKindValues)[number];

/**
 * The writer of one definition version. `master` names the product master the
 * composition was read from. A version written before this was recorded reads
 * as `operator`, so an import never overwrites it without a person.
 */
export type BundleDefinitionSource =
  | { kind: 'operator' }
  | { kind: 'master'; connectionId: string };

export const OPERATOR_BUNDLE_SOURCE: BundleDefinitionSource = { kind: 'operator' };

/**
 * What the last import did with one master bundle.
 *
 * - `imported`: a new definition version was written from the master.
 * - `unchanged`: the definition already holds the master's composition.
 * - `refused`: the composition cannot be used; the definition was not changed.
 * - `kept`: the definition was changed or deleted in OpenLinker, so the import
 *   did not overwrite it.
 */
export const BundleMasterImportOutcomeValues = ['imported', 'unchanged', 'refused', 'kept'] as const;
export type BundleMasterImportOutcome = (typeof BundleMasterImportOutcomeValues)[number];

/**
 * Why an import was refused (`refused`) or held back (`kept`).
 *
 * - `component-unmapped`: a component is not in OpenLinker yet.
 * - `component-unreadable`: the master states a component OpenLinker cannot use
 *   (a product with variants, a deleted product, a quantity that is not a whole
 *   number).
 * - `bundle-has-variants`: the bundle product has more than one variant, so no
 *   single variant can hold the composition.
 * - `nesting`: a component is itself a bundle, or the bundle is a component of
 *   another bundle.
 * - `invalid-composition`: the definition rules refused the composition.
 * - `edited-in-openlinker`: the parts or quantities were changed in OpenLinker.
 * - `deleted-in-openlinker`: the definition was deleted in OpenLinker.
 */
export const BundleMasterImportReasonValues = [
  'component-unmapped',
  'component-unreadable',
  'bundle-has-variants',
  'nesting',
  'invalid-composition',
  'edited-in-openlinker',
  'deleted-in-openlinker',
] as const;
export type BundleMasterImportReason = (typeof BundleMasterImportReasonValues)[number];

/** The result of the last import of one master bundle. */
export interface BundleMasterImportStatus {
  connectionId: string;
  /** The bundle product's id in the master. */
  externalProductId: string;
  /** The bundle product's OpenLinker id. */
  productId: string;
  /** The variant that holds the definition; `null` when none could be chosen. */
  variantId: string | null;
  outcome: BundleMasterImportOutcome;
  /** Set for `refused` and `kept`; `null` otherwise. */
  reason: BundleMasterImportReason | null;
  /** The detail the refusal carried, for the log and for support. */
  detail: string | null;
  /** The master's ids of the components a refusal names. */
  componentIds: string[];
  checkedAt: Date;
}

/** A definition version the import wrote, for the caller to republish its stock. */
export interface ImportedBundleDefinition {
  variantId: string;
  productId: string;
  version: number;
  /** The variant had no definition before; orders held for it can continue. */
  created: boolean;
}

/** One product the master sync has just written, as the import reads it. */
export interface SyncedMasterProduct {
  externalProductId: string;
  productId: string;
}

export function isBundleMasterImportOutcome(value: unknown): value is BundleMasterImportOutcome {
  return (
    typeof value === 'string' && (BundleMasterImportOutcomeValues as readonly string[]).includes(value)
  );
}

export function isBundleMasterImportReason(value: unknown): value is BundleMasterImportReason {
  return (
    typeof value === 'string' && (BundleMasterImportReasonValues as readonly string[]).includes(value)
  );
}

/**
 * Whether two compositions hold the same parts in the same quantities. A variant
 * listed twice counts once with the quantities added, the way a definition is
 * stored; gift settings are not part of the comparison.
 */
export function sameBundleComposition(
  left: readonly { variantId: string; quantity: number }[],
  right: readonly { variantId: string; quantity: number }[]
): boolean {
  const a = totalsByVariant(left);
  const b = totalsByVariant(right);
  if (a.size !== b.size) {
    return false;
  }
  for (const [variantId, quantity] of a) {
    if (b.get(variantId) !== quantity) {
      return false;
    }
  }
  return true;
}

function totalsByVariant(
  components: readonly { variantId: string; quantity: number }[]
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const component of components) {
    totals.set(component.variantId, (totals.get(component.variantId) ?? 0) + component.quantity);
  }
  return totals;
}

/**
 * Base Variant Axes Policy
 *
 * What tells the variants of one Base product apart: `{ Kolor: 'czarny', Rozmiar: 'M' }`
 * per variant. Decided for the whole product at once, because a shop builds one set
 * of choices per product and needs a value of every choice from every variant.
 *
 *   1. The parameters the variants state in Base, when every variant has them and no
 *      two variants have the same values.
 *   2. Else the variant names, taken apart as the connection is configured:
 *      `T-shirt Fjord, black, M` under `T-shirt Fjord` with the axes `Colour`, `Size`.
 *   3. Else one axis with the rest of each name. A name that does not fit the
 *      pattern is never guessed at.
 *
 * Shopify joins two variants with the same option values into one, so the result
 * never gives two variants the same values.
 *
 * @module libs/integrations/baselinker/src/domain/policies
 */

export interface BaselinkerVariantNaming {
  /** What stands between the parts of a variant name. */
  readonly separator: string;
  /** Axis names in the order their values appear in a variant name. Empty: names are not taken apart. */
  readonly axes: readonly string[];
  /** The one axis used when a name is not taken apart. */
  readonly fallbackAxis: string;
}

/** A product or variant row, reduced to what names it. */
export interface BaselinkerNamedRow {
  readonly name: string | null;
  readonly features: ReadonlyMap<string, string>;
}

type Attributes = Record<string, string>;

/** The attributes of every variant, by variant id. `null` when nothing describes it. */
export function resolveBaselinkerVariantAttributes(
  parent: BaselinkerNamedRow,
  variants: ReadonlyMap<string, BaselinkerNamedRow>,
  naming: BaselinkerVariantNaming,
): Map<string, Attributes | null> {
  const stated = statedParameters(parent, variants);
  if (stated.names.length > 0 && allDistinct(stated.values)) {
    return stated.values;
  }

  const fromNames = splitNames(parent, variants, naming) ?? wholeNames(parent, variants, naming);
  return new Map(
    [...fromNames].map(([id, axes]) => {
      const attributes = { ...stated.values.get(id), ...axes };
      return [id, Object.keys(attributes).length > 0 ? attributes : null];
    }),
  );
}

/**
 * The parameters that differ from the main product on some variant, kept only when
 * every variant has a value. A variant that states none takes the main product's.
 */
function statedParameters(
  parent: BaselinkerNamedRow,
  variants: ReadonlyMap<string, BaselinkerNamedRow>,
): { names: string[]; values: Map<string, Attributes> } {
  const own = new Set<string>();
  for (const { features } of variants.values()) {
    for (const [name, value] of features) {
      if (parent.features.get(name) !== value) {
        own.add(name);
      }
    }
  }
  const valueOf = (row: BaselinkerNamedRow, name: string): string | undefined =>
    row.features.get(name) ?? parent.features.get(name);
  const names = [...own].filter((name) =>
    [...variants.values()].every((row) => valueOf(row, name) !== undefined),
  );
  return {
    names,
    values: new Map(
      [...variants].map(([id, row]) => [
        id,
        Object.fromEntries(names.map((name) => [name, valueOf(row, name) ?? ''])),
      ]),
    ),
  };
}

/** `null` unless every name has one part per axis and no two variants get the same parts. */
function splitNames(
  parent: BaselinkerNamedRow,
  variants: ReadonlyMap<string, BaselinkerNamedRow>,
  { separator, axes }: BaselinkerVariantNaming,
): Map<string, Attributes> | null {
  if (axes.length === 0) {
    return null;
  }
  const result = new Map<string, Attributes>();
  for (const [id, { name }] of variants) {
    const parts = (restOfName(parent.name, name) ?? '').split(separator).map((part) => part.trim());
    if (parts[0] === '') {
      parts.shift();
    }
    if (parts.length !== axes.length || parts.includes('')) {
      return null;
    }
    result.set(id, Object.fromEntries(axes.map((axis, i) => [axis, parts[i]])));
  }
  return allDistinct(result) ? result : null;
}

const LEADING_PUNCTUATION = /^[\s,;:|/\\\u2013\u2014-]+/u;

/**
 * One axis with what each name adds to the product's. Names that repeat get the Base
 * id of the variant. A lone variant named like its product needs no axis.
 */
function wholeNames(
  parent: BaselinkerNamedRow,
  variants: ReadonlyMap<string, BaselinkerNamedRow>,
  { fallbackAxis }: BaselinkerVariantNaming,
): Map<string, Attributes> {
  const labels = new Map(
    [...variants].map(([id, { name }]) => {
      const rest = (restOfName(parent.name, name) ?? name ?? '').replace(LEADING_PUNCTUATION, '').trim();
      return [id, rest !== '' || variants.size === 1 ? rest : (name ?? id)];
    }),
  );
  const uses = new Map<string, number>();
  for (const label of labels.values()) {
    uses.set(comparable(label), (uses.get(comparable(label)) ?? 0) + 1);
  }
  return new Map(
    [...labels].map(([id, label]) => {
      const repeated = (uses.get(comparable(label)) ?? 0) > 1;
      return [id, label === '' ? {} : { [fallbackAxis]: repeated ? `${label} (${id})` : label }];
    }),
  );
}

/** What follows the product's name in a variant's, or `null` when the variant is not named after it. */
function restOfName(productName: string | null, variantName: string | null): string | null {
  if (productName === null || variantName === null) {
    return null;
  }
  const start = variantName.slice(0, productName.length);
  const rest = variantName.slice(productName.length);
  // `T-shirt Fjordowa` is not `T-shirt Fjord` plus something.
  return comparable(start) === comparable(productName) && !/^[\p{L}\p{N}]/u.test(rest) ? rest : null;
}

function allDistinct(attributes: ReadonlyMap<string, Attributes>): boolean {
  const seen = new Set(
    [...attributes.values()].map((values) => JSON.stringify(Object.values(values).map(comparable))),
  );
  return seen.size === attributes.size;
}

function comparable(value: string): string {
  return value.trim().toLowerCase();
}

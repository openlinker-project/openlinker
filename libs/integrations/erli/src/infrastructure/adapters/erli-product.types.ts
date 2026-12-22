/**
 * Erli Product Resource Wire Types
 *
 * Request shapes for Erli's seller-keyed product resource
 * (`POST`/`PATCH /products/{externalId}`). Erli represents an offer AS a
 * product; #984 maps the basic fields the neutral offer commands carry.
 *
 * Verified against the live Erli Shop API (#992 spike): money is an INTEGER in
 * minor units (grosze, PLN-only — no currency field), `images` is an array of
 * image objects, the barcode key is `ean`, and `dispatchTime` is a required
 * create field. This file is the SINGLE wire-shape reconciliation point — the
 * adapter imports wire shapes only from here.
 *
 * The #985 taxonomy fields (`externalCategories` / `externalAttributes`, tagged
 * `source:"allegro"`, reusing OL's already-resolved Allegro ids — ADR-025 §3)
 * and the #986 variant-grouping shapes (`externalVariantGroup` + per-variant
 * `attributes`) are layered in here as the same single reconciliation point. The
 * adapter maps the neutral, core-populated `cmd.variantGroup` (#1065) onto these
 * wire shapes; no erli-named key lives in core.
 *
 * @module libs/integrations/erli/src/infrastructure/adapters
 */
import type { ErliDispatchTime } from '../../domain/types/erli-connection.types';

/** Erli product image. `url` is required; the flags default false server-side. */
export interface ErliProductImage {
  url: string;
  isVariantImage?: boolean;
  isLifestyleImage?: boolean;
}

/**
 * Value-kind discriminator for an `externalAttribute` (#985). v1 maps Allegro
 * `valuesIds` → `dictionary` and free-text `values` → `string`; `number` is
 * reserved (single change point if #992 confirms Erli wants `integer`/`float`).
 */
export type ErliExternalAttributeType = 'dictionary' | 'string' | 'number' | 'range';

/**
 * A `type: "range"` attribute value (#4456). Erli takes `{ from, to }` as numbers,
 * not the strings Allegro's `rangeValue` carries, so the adapter converts and
 * reports a value it cannot read rather than sending it.
 */
export interface ErliRangeAttributeValue {
  from: number;
  to: number;
}

/** One node of an Erli `externalCategories` breadcrumb path (`name` optional). */
export interface ErliCategoryBreadcrumbNode {
  id: string;
  name?: string;
}

/**
 * Category taxonomy reference. Erli's wire shape is `{ source, breadcrumb }`
 * (verified against the Shop API — `breadcrumb` is required, `additionalProperties:
 * false`, so a flat `{source, id}` is rejected). `source:"allegro"` reuses OL's
 * resolved Allegro id (#985); `source:"shop"` carries the master shop's own
 * category ids when no Allegro taxonomy was resolved (#1096 / ADR-025 §3).
 */
export interface ErliExternalCategory {
  source: 'allegro' | 'shop' | 'marketplace';
  breadcrumb: ErliCategoryBreadcrumbNode[];
}

/**
 * A single `dictionary`-type attribute value — Erli's Shop API rejects a bare
 * string/id here (`externalAttributes[N].values[M] must be of type object`,
 * confirmed live against the sandbox, #1384 follow-up); `name` is optional
 * (`additionalProperties: false`, only `id` is required per
 * `docs/architecture/adrs/erli-sandbox-swagger.json`).
 */
export interface ErliDictionaryAttributeValue {
  id: string | number;
  name?: string;
}

/**
 * Attribute entry in `externalAttributes`. `source:"allegro"` reuses an
 * OL-resolved Allegro parameter id (#985); `source:"shop"` carries a shop-native
 * attribute — used to express a variant's distinguishing axes for grouping
 * (#986), since Erli's `externalVariantGroup.attributes` references entries here
 * by `index` (verified against the Shop API). `index` defaults to the array
 * position; set explicitly when a grouping ref must point at a specific entry.
 *
 * `values`' element shape is keyed by `type` per the verified sandbox schema:
 * `string` → plain strings, `dictionary` → `{ id, name? }` objects. `number`/
 * `range` types exist in the schema but this adapter never emits them today.
 */
export interface ErliExternalAttribute {
  source: 'allegro' | 'shop';
  id: string;
  name?: string;
  type: ErliExternalAttributeType;
  values: string[] | ErliDictionaryAttributeValue[] | ErliRangeAttributeValue;
  index?: number;
  unit?: string;
}

/**
 * Multi-variant grouping reference (#986). Erli's verified wire shape is
 * `{ id, source, attributes }` where `attributes` are `"thumbnail"` followed by
 * **integer indexes** into the product's `externalAttributes` array (for `source:"integration"`) — the
 * distinguishing axes that vary across siblings. `id` is the parent/base OL
 * product id shared by every sibling; Erli renders the siblings as ONE
 * buyer-facing listing. Single/simple products (or siblings with no
 * distinguishing axes) omit it and list ungrouped. `attributes` is required and
 * `minItems: 1`, so a group is only emitted when ≥1 axis exists. The adapter
 * puts `"thumbnail"` first, because Erli's seller panel cannot use a
 * shop-source axis as a variant parameter (#4626).
 */
export interface ErliVariantGroupRef {
  id: string;
  source: 'integration' | 'marketplace';
  /** The spec allows an index-only list too, but the seller panel cannot save one (#4626). */
  attributes: ['thumbnail', ...number[]];
}

/**
 * Create-product body — `POST /products/{externalId}`. Erli requires
 * `name, images, price, stock, dispatchTime` on create; the optional keys are
 * supplied when the neutral command carries them.
 */
export interface ErliProductCreateBody {
  name?: string;
  /** Price in INTEGER minor units (grosze). PLN-only — no currency field. */
  price?: number;
  stock?: number;
  description?: string;
  images?: ErliProductImage[];
  /** EAN/GTIN barcode. */
  ean?: string;
  sku?: string;
  dispatchTime?: ErliDispatchTime;
  /**
   * Responsible producer ("producent") the product references (#1531). Erli
   * keys it by the numeric responsible-producer dictionary id
   * (`GET /dictionaries/responsibleProducers`); without it the created product
   * is blocked for a missing producer. Supplied when the neutral command carries
   * an operator selection (`overrides.platformParams.producer`); omitted
   * otherwise. Erli's schema documents `producerId` as deprecated in favour of
   * the `externalResponsibleProducer` `{ externalId, source }` array, but the
   * numeric id maps 1:1 to a dictionary entry (which the picker reads), so it is
   * the direct and reliable reference here.
   */
  producerId?: number;
  /**
   * Delivery price list ("cennik dostawy") the offer references (#1530). Erli
   * keys a price list by its unique `name` string (the default list is named
   * `"*"`); without it the created offer lands not-buyable ("brak metody
   * dostawy"). Supplied when the neutral command carries an operator selection
   * (`overrides.platformParams.deliveryPriceList`); omitted otherwise.
   */
  deliveryPriceList?: string;
  /** Allegro category reuse (#985); omitted when empty. */
  externalCategories?: ErliExternalCategory[];
  /** Allegro parameter reuse (#985); omitted when empty. */
  externalAttributes?: ErliExternalAttribute[];
  /**
   * Multi-variant grouping (#986); omitted for single/simple products (and
   * siblings with no distinguishing axes) so they list ungrouped. Present ⇒ this
   * product is one sibling of a grouped listing. Its `attributes` index into
   * `externalAttributes` — there is NO top-level `attributes` field (the API
   * rejects one).
   */
  externalVariantGroup?: ErliVariantGroupRef;
  /**
   * VAT rate, as Erli's own enum (`TAX_0` / `TAX_5` / `TAX_8` / `TAX_23` /
   * `NP` / `ZW` / `TAX_7` / `TAX_19`) - #2249, ADR-063.
   *
   * Erli treats it as required in practice: `buyableProblems` carries
   * `missingTaxRate`, so a product published without one is blocked
   * server-side. OpenLinker therefore refuses to publish rather than omitting
   * it, which turns a silent not-buyable product into an actionable error.
   *
   * Which values a category allows is Erli's own rule and is not predicted
   * here; Erli rejects a disallowed value itself.
   */
  taxRate?: string;
}

/**
 * Sparse patch body — `PATCH /products/{externalId}`. Narrowed to only the
 * fields the adapter currently mutates (`name` / `price` / `stock` /
 * `description`) so a create-only key (`images`, `ean`, `sku`, `dispatchTime`)
 * cannot be hand-built into a patch. Every field is optional; the adapter emits
 * only supplied keys so Erli touches only those fields (the precondition #988
 * frozen-field exclusion builds on — widen this `Pick` when #988 patches more).
 */
export type ErliProductPatchBody = Pick<
  ErliProductCreateBody,
  'name' | 'price' | 'stock' | 'description' | 'taxRate'
>;

/**
 * Read-side product resource — `GET /products/{externalId}` (#988 / #992). The
 * field #988 needs is {@link ErliProductResource.frozen}: Erli marks seller-panel
 * manual edits `frozen` (ADR-025 §4b, per-nested-field granularity), and OL must
 * NOT overwrite a frozen field on a subsequent PATCH.
 *
 * The live shape (verified against the sandbox and
 * `docs/architecture/adrs/erli-sandbox-swagger.json`, #1737) is a `frozen` OBJECT
 * keyed by Erli field name with boolean values, e.g.
 * `{ "name": false, "price": true, "stock": false, ... }`. A field is frozen iff
 * `frozen[<erliName>] === true`. {@link ErliOfferManagerAdapter.fetchErliProduct}'s
 * consumers ({@link PATCH_KEY_TO_ERLI_FROZEN_NAME}, `ERLI_FROZEN_STOCK_FIELD`)
 * are the single change point for the OL-key → Erli-name mapping. #989 reuses this
 * same read path for offer-status reconciliation.
 */
/**
 * Erli-side publication status of a product/offer (read side, #989).
 *
 * These are the ONLY two values Erli declares (#2231): `ProductResponse.status`
 * is `enum ["active","inactive"], nullable` in
 * `docs/architecture/adrs/erli-sandbox-swagger.json`. The union previously also
 * carried `'accepted'` and `'rejected'` as a #992 placeholder, and both branches
 * of the status mapper that handled them were unreachable - which mattered,
 * because the `rejected` branch was the only thing that ever populated
 * `validationErrors` for Erli, so the neutral `Invalid` lifecycle bucket could
 * never contain an Erli offer. Erli has no rejection status at all: an offer is
 * active or inactive, and the REASONS live in
 * {@link ErliProductResource.buyableProblems}.
 *
 * The adapter still keeps a `default:` arm, because the field is `nullable`.
 */
export type ErliProductStatus = 'active' | 'inactive';

/**
 * Why Erli says a product cannot be bought - `ProductResponse.buyableProblems`
 * (#2231), `required` in the schema and verbatim from
 * `docs/architecture/adrs/erli-sandbox-swagger.json`.
 *
 * Three of these describe the SHOP rather than the product (`shop-activity`,
 * `shopKyc`, `blocked`); when one is live Erli reports it against every offer.
 * The adapter's copy map is what knows that, and it declares the neutral
 * `OfferValidationScope` accordingly - core never learns these strings.
 */
export const ErliBuyableProblemValues = [
  'delivery',
  'stock',
  'active',
  'category',
  'image',
  'shop-activity',
  'shopKyc',
  'missingPrice',
  'minPrice',
  'maxPrice',
  'terms',
  'blocked',
  'condition',
  'archived',
  'translations',
  'name',
  'missingTaxRate',
  'marketInactive',
] as const;
export type ErliBuyableProblem = (typeof ErliBuyableProblemValues)[number];

/**
 * One item from `GET /dictionaries/responsibleProducers` (#1531). Erli returns
 * the `ResponsibleSchema` shape (`{ id: integer, name: string, ... }`); only the
 * `id` (referenced by the create body's `producerId`) and `name` (picker label)
 * are consumed. Verified against `docs/architecture/adrs/erli-sandbox-swagger.json`
 * (`ResponsibleSchema`, "pobierz listę producentów produktu").
 */
export interface ErliResponsibleProducerItem {
  id: number;
  name: string;
}

/**
 * One item from `GET /delivery/priceLists` (#1530). Erli returns
 * `{ id: integer, name: string }`; `name` is the unique delivery-method name
 * (the default list is `"*"`) that the create body's `deliveryPriceList` field
 * references. Verified against `docs/architecture/adrs/erli-sandbox-swagger.json`
 * (`PriceListListItem`).
 */
export interface ErliDeliveryPriceListItem {
  id: number;
  name: string;
}

/**
 * One category-breadcrumb node on the read-side product resource. Erli returns
 * `categories` as an array of breadcrumb paths (`[[{ id, name }, ...]]`); the
 * leaf of the first path is the most-specific category the offer sits under.
 * `id` is a numeric marketplace category id; `name` is the human-readable label.
 */
export interface ErliProductCategoryNode {
  id: number;
  name?: string;
}

export interface ErliProductResource {
  /**
   * Per-field frozen markers the seller has set via manual panel edits (#988):
   * a `Record<erliFieldName, boolean>` where `true` means frozen. Verified live
   * shape (#1737) — the API returns an object, e.g.
   * `{ name: false, price: true, stock: false, ... }`, not a flat name list.
   * Includes `stock` (#1066): reconciliation reads `frozen.stock === true` to
   * populate the per-offer frozen-stock cache flag the hot quantity path honors.
   * Absent (`undefined`) means the read carried no frozen info (bodyless 2xx or
   * the 404 fail-open branch) — treated as "unknown", never "nothing frozen".
   */
  frozen?: Record<string, boolean>;
  /** Current Erli-side publication status (#989). Nullable per the schema. */
  status?: ErliProductStatus | null;
  /**
   * Why the product cannot be bought (#2231). `required` in Erli's
   * `ProductResponse`, so an empty array is the normal "nothing wrong" answer
   * and an absent field means the read carried no body (the 404 fail-open
   * branch), never "no problems".
   *
   * Typed as `string[]`, not the union: this is untyped wire JSON, and Erli can
   * add a value before OL has a sentence for it. The mapper surfaces an
   * unrecognised code with its raw value rather than dropping it.
   */
  buyableProblems?: string[];
  /**
   * Erli's own words: "Zarchiwizowanie produktu sprawia, że produktu nie da się
   * kupić i znika z panelu sklepu" (#2231). An archived product cannot be bought
   * and disappears from the seller panel, which is what the neutral `'ended'`
   * publication status means - so the mapper reports `'ended'`, not `'inactive'`.
   */
  archived?: boolean | null;

  // ── Read-side offer-detail fields (OfferReader.getOffer) ──
  // Verified live against the sandbox GET /products/{externalId}: money is an
  // INTEGER in minor units (grosze, PLN-only), `images[].url` is a public URL,
  // and `categories` is an array of breadcrumb paths.
  /** Seller-keyed product id echoed back (the OL variant id used as the offer id). */
  externalId?: string;
  /** Offer title. */
  name?: string;
  /**
   * Rendered HTML description Erli returns alongside the structured
   * `description.sections` object. Preferred for the detail-page preview
   * because it is a flat string rather than a section tree.
   */
  externalDescription?: string;
  ean?: string;
  sku?: string;
  /** Price in INTEGER minor units (grosze). PLN-only — no currency field. */
  price?: number;
  /**
   * Erli-side tax value (#2262). Read DEFENSIVELY, like the other read-side
   * fields here: the create/patch body sets it, and the sandbox swagger does
   * not promise it back on `GET /products/{externalId}`. Its only consumer is
   * the frozen-field report - when the seller froze the rate, this is the value
   * they froze - so an absent field degrades to "the destination could not name
   * it", never to a claim about the rate.
   */
  taxRate?: string;
  stock?: number;
  images?: ErliProductImage[];
  /** Category breadcrumb paths; the first path's leaf is the offer's category. */
  categories?: ErliProductCategoryNode[][];
  /**
   * The attributes Erli itself resolved for the product, in its own (native) ids
   * (#4456). Read when Erli reports `buyableProblems: ['category']`, to tell
   * which of the category's required attributes it never received. Read
   * defensively: absent means "not reported", never "none".
   */
  attributes?: ErliProductAttribute[];
  /**
   * What OpenLinker sent, echoed back (#4456). When Erli placed the product in
   * none of its own categories (`categories` empty - the usual case), these are
   * the only way to tell which of the borrowed Allegro category's required
   * parameters never reached Erli. Read defensively, like the fields above.
   */
  externalCategories?: ErliExternalCategory[];
  externalAttributes?: Pick<ErliExternalAttribute, 'source' | 'id'>[];
  /**
   * Per-offer handling (dispatch) time (#1776). Read DEFENSIVELY off
   * `GET /products/{externalId}`: the create body sets it, but whether the read
   * echoes it back is not guaranteed on every Erli deployment. When present it
   * supersedes the connection-wide `defaultDispatchTime` for the ship-by
   * estimate; when absent the caller falls back to the connection default, so
   * behaviour degrades to the connection-default derivation with no regression.
   */
  dispatchTime?: ErliDispatchTime;
  // ── Buyer-facing URL fields (#1752) ──
  // PROVISIONAL: unlike the read-side fields above, these two are NOT yet
  // confirmed against a live sandbox `GET /products/{externalId}` response.
  // The public offer URL (`{host}/produkt/{slug},{marketplaceId}`) is built
  // only when BOTH are present, so an absent field just omits the URL (safe
  // fallback, no broken link) rather than mislabelling anything. Confirm the
  // live read returns them before treating the URL as a guaranteed feature.
  /** Buyer-facing offer slug (e.g. `swieca-sojowa-200g`). */
  slug?: string;
  /** Numeric Erli marketplace offer id (distinct from the seller-keyed `externalId`). */
  marketplaceId?: number;
}

/** One attribute on a product read back from Erli (#4456), native ids. */
export interface ErliProductAttribute {
  id?: number | string;
  name?: string;
}

/**
 * One attribute definition of an Erli category - `POST /dictionaries/attributes/_search`
 * with `{ categoryId }` (#4456). `required` is only ever `true` or absent in the
 * swagger (`enum: [true]`), so absent means optional.
 */
export interface ErliCategoryAttributeDefinition {
  id?: number | string;
  name?: string;
  required?: boolean;
}

/**
 * Mappings Feature Types
 *
 * Frontend transport types for the mappings API. Mirrors the backend
 * mapping response DTOs and option list contracts.
 *
 * @module apps/web/src/features/mappings/api
 */

import { getMessages } from '../../../shared/i18n';

export interface StatusMapping {
  id: string;
  connectionId: string;
  allegroStatus: string;
  prestashopStatusId: string;
}

export interface CarrierMapping {
  id: string;
  connectionId: string;
  allegroDeliveryMethodId: string;
  prestashopCarrierId: string;
}

export interface PaymentMapping {
  id: string;
  connectionId: string;
  allegroPaymentProvider: string;
  prestashopPaymentModule: string;
}

/**
 * Outbound OL→destination order-state override (#862). `externalStateId` is
 * the destination platform's native state id (PrestaShop: numeric, as a string).
 */
export interface OrderStateMapping {
  id: string;
  connectionId: string;
  olStatus: string;
  externalStateId: string;
}

/**
 * Behaviour discriminator for a single `MappingOption` (#517). Mirrors the
 * BE `MappingOption.kind` field. `'dynamic'` means the option's shipping
 * cost (or analogous behaviour) is computed at runtime by an external
 * module — e.g. the OpenLinker PS Dynamic carrier reads buyer-paid
 * shipping from the sidecar table at order-total time (#516). Static
 * options omit `kind`.
 */
export const MappingOptionKindValues = ['dynamic'] as const;
export type MappingOptionKind = (typeof MappingOptionKindValues)[number];

/** A single option for a source/target dropdown. */
export interface MappingOption {
  value: string;
  label: string;
  /**
   * Behaviour discriminator. See {@link MappingOptionKindValues}. The FE
   * uses this to decorate dropdown options (e.g. label suffix or muted
   * tag); runtime routing is handled BE-side.
   */
  kind?: MappingOptionKind;
  /**
   * What OpenLinker reads this option as, when it derives that rather than
   * being told (#2607). For a PrestaShop order state it is the neutral status
   * the state's own flags and label add up to, which is the only place an
   * operator can see that a state reads as something they did not expect.
   */
  derivedValue?: string;
}

/**
 * Which adapter side serves the option list.
 * - `destination` resolves the OrderProcessorManager adapter (e.g. PrestaShop)
 * - `source` resolves the OrderSource adapter (e.g. Allegro)
 */
export const MappingSideValues = ['source', 'destination'] as const;
export type MappingSide = (typeof MappingSideValues)[number];

/**
 * Option-list kind — which list the FE is asking the BE to populate. Not
 * every (side, kind) combo is valid — the API returns 404 for unsupported
 * pairs:
 *   destination: carriers | order-statuses | payment-methods
 *   source:      order-statuses | delivery-methods | payment-methods |
 *                native-order-statuses
 *
 * Renamed from the previous `MappingOptionKind` (#517) to disambiguate
 * from `MappingOption.kind` (per-option behaviour discriminator above).
 */
export const MappingOptionListKindValues = [
  'carriers',
  'order-statuses',
  'payment-methods',
  'delivery-methods',
  // The connection's OWN statuses by native id, never the paired master's (#4465).
  'native-order-statuses',
] as const;
export type MappingOptionListKind = (typeof MappingOptionListKindValues)[number];

// ── Upsert payloads ──────────────────────────────────────────────────────

export interface UpsertStatusMappingsPayload {
  items: { allegroStatus: string; prestashopStatusId: string }[];
}

export interface UpsertCarrierMappingsPayload {
  items: { allegroDeliveryMethodId: string; prestashopCarrierId: string }[];
}

export interface UpsertPaymentMappingsPayload {
  items: { allegroPaymentProvider: string; prestashopPaymentModule: string }[];
}

export interface UpsertOrderStateMappingsPayload {
  items: { olStatus: string; externalStateId: string }[];
}

/**
 * Canonical OpenLinker order statuses (#862) — the fixed source axis for the
 * OL→destination order-state mapping panel. Mirrors the BE `OrderStatusValues`
 * union; hand-kept in sync under the FE-001 hand-written-contract strategy.
 */
const OL_ORDER_STATUS_VALUES = [
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;

/** Labels are getters, read at access time, so they follow the active language. */
export const OL_ORDER_STATUS_OPTIONS: MappingOption[] = OL_ORDER_STATUS_VALUES.map((value) => ({
  value,
  get label(): string {
    return getMessages('mappings').orderStatuses[value];
  },
}));

// ── Category mapping types ────────────────────────────────────────────────

export interface AllegroCategory {
  id: string;
  name: string;
  parentId: string | null;
  leaf: boolean;
}

/** One ancestor node in a source-category breadcrumb, ordered ROOT -> LEAF (#1741). */
export interface CategoryPathNode {
  id: string;
  name: string;
}

/**
 * One hit from a whole-tree category search (#2075).
 *
 * The breadcrumb is carried on every hit deliberately: a result from anywhere in
 * the tree is unintelligible without it, because the operator has NOT drilled to
 * it and has no other context for a leaf named "Buty".
 *
 * Neutral, not Allegro-scoped, despite living beside the `allegro*` category
 * reads: the underlying route resolves its scope from the connection (ADR-037),
 * so the same call serves a marketplace and a shop. The sibling `allegro*`
 * naming is the platform-named legacy epic #1937 is retiring - see
 * `use-category-search.ts`.
 */
export interface CategorySearchHit {
  category: AllegroCategory;
  /** Root -> leaf, inclusive of the hit itself. */
  path: CategoryPathNode[];
}

export interface PrestashopCategory {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  active: boolean;
}

export interface CategoryMapping {
  id: string;
  connectionId: string;
  /** Master connection; `null` on a source-agnostic historical row. */
  sourceConnectionId: string | null;
  prestashopCategoryId: string;
  allegroCategoryId: string;
  allegroCategoryName: string;
  allegroCategoryPath: string | null;
}

export interface UpsertCategoryMappingPayload {
  /** The master connection that owns the source category (#3993). */
  sourceConnectionId: string;
  allegroCategoryId: string;
  allegroCategoryName: string;
  allegroCategoryPath?: string;
}

/** Result of moving category mappings onto a marketplace (#3993). */
export interface CategoryMappingReassignResult {
  moved: number;
  /** Source categories that already had a mapping there and kept it. */
  keptSourceCategoryIds: string[];
}

// ── Attribute mapping rules (#1841) ────────────────────────────────────────

/** The three operator rule kinds. Mirrors the BE `AttributeMappingRuleKind`. */
export const AttributeRuleKindValues = ['fixed', 'copy-remap', 'place-value'] as const;
export type AttributeRuleKind = (typeof AttributeRuleKindValues)[number];

/** Product-metadata sources a `place-value` rule can read. */
export const PlaceValueSourceValues = [
  'name',
  'variant',
  'manufacturer',
  'ean',
  'sku',
  'weight',
] as const;
export type PlaceValueSource = (typeof PlaceValueSourceValues)[number];

export interface AttributeRuleValueRemap {
  sourceValue: string;
  destinationValue: string;
}

/** A persisted attribute mapping rule (flat wire shape). */
export interface AttributeRule {
  id: string;
  destinationConnectionId: string;
  destinationParameterName: string;
  kind: AttributeRuleKind;
  priority: number;
  sourceConnectionId: string | null;
  destinationCategoryId: string | null;
  manufacturerMatch: string | null;
  phraseMatch: string | null;
  fixedValue: string | null;
  sourceAttributeKey: string | null;
  valueRemap: AttributeRuleValueRemap[] | null;
  placeValueSource: PlaceValueSource | null;
}

/** Upsert payload for one attribute rule (`id` present ⇒ update). */
export interface UpsertAttributeRulePayload {
  id?: string;
  destinationParameterName: string;
  kind: AttributeRuleKind;
  priority: number;
  sourceConnectionId?: string | null;
  destinationCategoryId?: string | null;
  manufacturerMatch?: string | null;
  phraseMatch?: string | null;
  fixedValue?: string;
  sourceAttributeKey?: string;
  valueRemap?: AttributeRuleValueRemap[];
  placeValueSource?: PlaceValueSource;
}

// ── Fulfillment routing (#836) ─────────────────────────────────────────────

/** Mirrors the backend `FulfillmentProcessorKind` (`@openlinker/core/mappings`). */
export const FulfillmentProcessorKindValues = [
  'omp_fulfilled',
  'ol_managed_carrier',
  'source_brokered',
] as const;
export type FulfillmentProcessorKind = (typeof FulfillmentProcessorKindValues)[number];

/**
 * Optional parcel profile carried by a routing rule (#3651 / #3652). Wire units
 * are millimetres and grams; the UI shows cm / kg and converts at the edge
 * (`lib/parcel-profile.ts`). Every field is optional AND nullable so the client
 * works against an API that predates the profile (fields simply absent) and
 * clears a stored value by sending an explicit `null`.
 */
export interface ParcelProfileFields {
  parcelTemplate?: string | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  defaultWeightGrams?: number | null;
}

/** A persisted routing rule — a source delivery method diverted away from the PS default. */
export interface RoutingRule extends ParcelProfileFields {
  id: string;
  sourceConnectionId: string;
  sourceDeliveryMethodId: string;
  processorKind: FulfillmentProcessorKind;
  processorConnectionId: string;
  /** Broker service the label is bought for (#4497); null = none. Optional so the
   * client works against an API that predates the field. */
  providerServiceId?: string | null;
}

export interface RoutingRuleInput extends ParcelProfileFields {
  sourceDeliveryMethodId: string;
  processorKind: FulfillmentProcessorKind;
  processorConnectionId: string;
  /** An id from the processor's shipping-service catalog; null clears it. The PUT
   * replaces every rule, so a save that omits it clears a stored service. */
  providerServiceId?: string | null;
}

export interface UpsertRoutingRulesPayload {
  items: RoutingRuleInput[];
}

/** A processor a delivery method may be routed to (from the candidates endpoint). */
export interface CandidateProcessor {
  processorKind: FulfillmentProcessorKind;
  processorConnectionId: string;
}

/**
 * Whether a shipping connection's labels link to an order of a source that
 * finds parcels by itself (#4739). `may-not-link` is a broker.
 */
export type ParcelLinkVerdict = 'links' | 'may-not-link' | 'does-not-link';

export interface ParcelLinkCarrier {
  connectionId: string;
  verdict: ParcelLinkVerdict;
}

/** `GET /connections/:id/parcel-link`. Empty when the source sends tracking numbers. */
export interface ParcelLink {
  linksParcelsByItself: boolean;
  /** Source delivery methods that only a linking carrier delivers; a new rule to another carrier is refused. */
  carrierOnlyDeliveryMethods: string[];
  carriers: ParcelLinkCarrier[];
}

// ── Mapping options bundle ────────────────────────────────────────────────

export interface MappingOptions {
  allegroOrderStatuses: MappingOption[];
  allegroDeliveryMethods: MappingOption[];
  allegroPaymentProviders: MappingOption[];
  prestashopOrderStatuses: MappingOption[];
  prestashopCarriers: MappingOption[];
  prestashopPaymentModules: MappingOption[];
  /** The connection's own order statuses by native id (`source/native-order-statuses`). */
  nativeOrderStatuses: MappingOption[];
}

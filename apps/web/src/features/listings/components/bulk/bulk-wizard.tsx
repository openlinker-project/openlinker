/**
 * Bulk listing wizard (#740 / #792 / #1741 per-variant)
 *
 * Multi-step controller: Config -> Resolve -> Review (with two-pane Edit modal)
 * -> Confirm -> submit. Owns the rows[] state + batch config + per-variant
 * overrides. Each selected product fans out client-side into one
 * `BulkVariantRow` per real variant (#1741); the Resolve step resolves each
 * sibling's category/card/master values and computes a per-variant blocker set,
 * and the Review step gates submit on the included, ready siblings. On submit
 * the wizard emits `perVariantOverrides` (keyed by variant id) + the
 * `excludedVariantIds` the operator switched off; the BE stays the single
 * fan-out source.
 *
 * @module apps/web/src/features/listings/components/bulk
 */
import { displayConnectionName } from '../../../../shared/lib/display-connection-name';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { interpolate, renderRich, useFormat, useMessages, usePlural } from '../../../../shared/i18n';
import { Alert, Button, ConfirmDialog, PageLayout, SetupStepper } from '../../../../shared/ui';
import { GuideButton } from '../../../../shared/ui/guide-drawer';
import { BundleGuide } from '../../../bundles/components/bundle-guide';
import { useBundleProbeQuery } from '../../../bundles/hooks/use-bundle-queries';
import { useToast } from '../../../../shared/ui/toast-provider';
import {
  usePlatforms,
  type OfferBatchIssue,
  type OfferRowValidationInput,
} from '../../../../shared/plugins';
import { resolvePlatformLabel } from '../../../mappings';
import { useWriteAccess } from '../../../../shared/auth/use-permission';
import { useDemoMode } from '../../../system';
import { useConnectionsQuery } from '../../../connections';
import { captureDemoEvent } from '../../../demo';
import { useBulkSubmitMutation } from '../../hooks/use-bulk-submit-mutation';
import { useBulkShopPublishMutation } from '../../hooks/use-bulk-shop-publish-mutation';
import { useBulkRequiredProductParams } from '../../hooks/use-bulk-required-product-params';
import { useAttributeProjectionPreview } from '../../hooks/use-attribute-projection-preview';
import type { BundleOfferPreviewOk } from '../../hooks/use-bundle-offer-preview';
import { useBundleOfferPreview } from '../../hooks/use-bundle-offer-preview';
import { useListedParameterValues } from '../../hooks/use-listed-parameter-values';
import {
  useTypedBarcodeLookup,
  type TypedBarcodeLookupItem,
} from '../../hooks/use-typed-barcode-lookup';
import type {
  AttributeProjectionPreviewItem,
  BundleOfferPreviewItem,
  OfferParameter,
} from '../../api/listings.types';
import { usePublishedVariantsQuery } from '../../hooks/use-published-variants-query';
import { publishDestinationKind } from '../../lib/publish-destinations';
import { DuplicateGuardModal } from '../duplicate-guard-modal';
import type { RecoveryPrefillEntry } from '../../lib/batch-recovery';
import type {
  BulkOfferCreateRequest,
  BulkPerProductOverride,
} from '../../api/bulk-listings.types';
import type { BulkShopPublishItemRequest } from '../../api/listings.types';
import type { Product, ProductVariant } from '../../../products';
import { BulkConfigStep } from './bulk-config-step';
import { BulkDestinationBar } from './bulk-destination-bar';
import {
  BulkResolveStep,
  type BulkResolveCompletion,
  type BulkResolveOutcome,
} from './bulk-resolve-step';
import { BulkReviewStep } from './bulk-review-step';
import {
  BulkShopReviewStep,
  type ShopPublishVisibility,
} from './bulk-shop-review-step';
import { ShopPublishTracker } from '../shop-publish-tracker';
import { BulkConfirmModal } from './bulk-confirm-modal';
import { bundleKindOf } from './bundle-kind';
import { BulkWizardLeaveGuard } from './bulk-wizard-leave-guard';
import { gatingBlockers, resolveBlockerChips, type ChipDescriptor } from './bulk-blockers';
import { describeBulkSubmitOutcome } from './bulk-submit-summary';
import {
  computeResolvedPrice,
  computeResolvedStock,
  effectivePricingPolicy,
  effectiveStockPolicy,
  effectiveVariantEan,
  hasBarcodeOverride,
  hasExplicitNoBarcode,
  variantProductCardIdOf,
  productCategoryIdOf,
  submitCategoryIdOf,
  nonDerivedCategoryIdOf,
  bundleStock,
  recomputeVariantBlockers,
  variantMissingParameterNames,
  searchedParameterValuesFor,
  unlistedParameterNamesFor,
  type SearchedParameterValue,
  type PreflightContext,
} from './bulk-policy';
import type {
  BulkRowBlocker,
  BulkVariantRow,
  BulkWizardConfig,
  BulkWizardRow,
  BulkWizardStep,
  PricingPolicy,
  StockPolicy,
} from './bulk-wizard.types';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { isAiUiEnabled } from '../../../../shared/config/ai-ui';

interface BulkWizardProps {
  /** Selected products from the Products page (already hydrated with variants). */
  products: Product[];
  /** Connection name displayed in the confirm modal once config is known. */
  resolveConnectionName: (connectionId: string) => string;
  /** Connection preselected from the entry-point picker / URL (#1096). */
  preselectedConnectionId?: string;
  /**
   * Variant ids pre-checked from the `/listings` picker (#1754). When a product
   * has ANY of its variants in this set, ALL its variants are still seeded (so
   * the product stays a multi-variant, expandable row and siblings can be
   * re-included in Review) but only the set members start `included`; the rest
   * seed excluded. A product with none of its variants in the set (whole-product
   * pick, or an empty/absent set) seeds every variant included - byte-identical
   * to the `/products` entry point.
   */
  preSelectedVariantIds?: ReadonlySet<string>;
  /**
   * Set when the wizard was reopened from a failed bulk batch's "Fix and
   * resubmit" action (#2234). Renders a banner naming the batch so the
   * pre-filled selection reads as intentional rather than as a bug. Purely
   * informational - nothing in the submit path consumes it.
   */
  resumedFromBatchId?: string;
  /**
   * The failed variants' saved requests, keyed by variant id (#4037). Seeds the
   * resumed wizard with the title, category, parameters and EAN choices the
   * operator had already entered, instead of the auto-resolved defaults.
   */
  recoveryPrefill?: ReadonlyMap<string, RecoveryPrefillEntry>;
}

const WIZARD_STEPS: { id: BulkWizardStep }[] = [
  { id: 'config' },
  { id: 'resolve' },
  { id: 'review' },
  { id: 'confirm' },
];

// Shops (#1829) skip the marketplace Resolve step (no category/EAN matching)
// and publish straight from Review: Config -> Review.
const SHOP_WIZARD_STEPS: { id: BulkWizardStep }[] = [{ id: 'config' }, { id: 'review' }];

/** Stable empty list so a param-schema opt-out platform keeps a constant deps identity. */
const EMPTY_CATEGORY_IDS: readonly string[] = [];
const EMPTY_PROJECTION_ITEMS: AttributeProjectionPreviewItem[] = [];
const EMPTY_BUNDLE_ITEMS: BundleOfferPreviewItem[] = [];
const EMPTY_TYPED_BARCODE_ITEMS: TypedBarcodeLookupItem[] = [];
const EMPTY_SEARCHED_VALUES: SearchedParameterValue[] = [];

/** Stable empty set so a render without published-variant data keeps a constant ref. */
const EMPTY_ALREADY_LISTED: ReadonlySet<string> = new Set<string>();

export function BulkWizard({
  products,
  resolveConnectionName,
  preselectedConnectionId,
  preSelectedVariantIds,
  resumedFromBatchId,
  recoveryPrefill,
}: BulkWizardProps): ReactElement {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const copy = useMessages('listings').bulkWizard;
  const plural = usePlural();
  const format = useFormat();
  const mutation = useBulkSubmitMutation();
  const shopMutation = useBulkShopPublishMutation();
  const platforms = usePlatforms();
  const connectionsQuery = useConnectionsQuery();

  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());
  // Synchronous in-flight latch for the marketplace submit. `mutation.isPending`
  // cannot do this job: it disables the confirm button only after a re-render,
  // and a double click delivers its second click before that render, so both
  // clicks reached `handleSubmit`, each minted its own key, and the backend got
  // two distinct submissions (two batches, two offers per variant).
  const submitInFlightRef = useRef(false);
  // Flipped by a successful marketplace submit just before it navigates to the
  // batch page, so the leave guard lets that navigation through (#3851).
  const leaveGuardReleasedRef = useRef(false);

  const demoMode = useDemoMode();
  const write = useWriteAccess('listings:write', demoMode);
  // A config restored from a draft must not switch AI back on while the
  // assistant is withheld (#4549).
  const canGenerateDescription = write.canWrite && isAiUiEnabled();
  const [step, setStep] = useState<BulkWizardStep>('config');
  const [config, setConfig] = useState<BulkWizardConfig | null>(null);
  const [rows, setRows] = useState<BulkWizardRow[]>(() => seedRows(products, preSelectedVariantIds, recoveryPrefill));
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Whether the operator changed anything the wizard would lose on leaving
  // (#3851). Set by the three row-editing callbacks rather than diffed against
  // the seed: a resolve alone is recomputable and must not trap the operator.
  const [hasEdits, setHasEdits] = useState(false);
  // Live-selected connection id (before config is committed) so the stepper +
  // flow can branch by destination capability from the start (#1829). Seeded
  // from the picker/URL preselect; updated by the Config step's selector.
  const [liveConnectionId, setLiveConnectionId] = useState<string>(
    preselectedConnectionId ?? '',
  );
  // Set once a shop batch submits, to swap the body for the publish tracker.
  const [shopBatchId, setShopBatchId] = useState<string | null>(null);

  // Capability-driven destination kind - never a platformType literal (#1829).
  // Resolves from the committed config once known, else the live selection.
  const activeConnectionId = config?.connectionId ?? liveConnectionId;
  const activeConnection = useMemo(
    () => (connectionsQuery.data ?? []).find((c) => c.id === activeConnectionId) ?? null,
    [connectionsQuery.data, activeConnectionId],
  );
  const isShop = activeConnection ? publishDestinationKind(activeConnection) === 'shop' : false;
  const wizardSteps = isShop ? SHOP_WIZARD_STEPS : WIZARD_STEPS;

  // #2227: name the destination in the browser tab too, so a screenshot that
  // includes browser chrome identifies the batch. Deliberately a local effect -
  // `apps/web` has no document-title convention, and one surface does not yet
  // justify introducing a shared hook.
  useEffect(() => {
    if (!activeConnection) return;
    const previousTitle = document.title;
    document.title = interpolate(isShop ? copy.documentTitle.shop : copy.documentTitle.marketplace, {
      connection: displayConnectionName(activeConnection.name),
    });
    return () => {
      document.title = previousTitle;
    };
  }, [activeConnection, isShop, copy]);

  // #1837 duplicate guard: soft-warn when included variants are already
  // published on the destination (a duplicate offer on a marketplace, an
  // upsert on a shop). Never blocks - surfaced as a chip + a confirm before the
  // publish action commits.
  const [dupGuardOpen, setDupGuardOpen] = useState(false);
  const pendingShopPublishRef = useRef<{
    items: BulkShopPublishItemRequest[];
    status: ShopPublishVisibility;
  } | null>(null);

  // #2227 destination context bar. Both pieces of state live here rather than in
  // the bar: the wizard re-renders its body on every step change, so a
  // bar-owned disclosure would snap shut, and the confirm dialog has to outlive
  // the bar it was opened from (confirming unmounts it by returning to Config).
  const [destSettingsOpen, setDestSettingsOpen] = useState(false);
  const [changeDestOpen, setChangeDestOpen] = useState(false);

  // Sync row state when the products list changes (dedup by product id so a
  // product surfaced twice yields one row / one fan-out, mirroring the BE seen
  // dedup, plan §8). Compare against the id signature so a passive cache refresh
  // doesn't clobber row state.
  const dedupedProducts = useMemo(() => dedupById(products), [products]);
  const productsSignature = dedupedProducts.map((p) => p.id).join(',');
  useEffect(() => {
    setRows((prev) => {
      const byId = new Map(prev.map((r) => [r.productId, r]));
      return dedupedProducts.map((p) => byId.get(p.id) ?? seedRow(p, preSelectedVariantIds, recoveryPrefill));
    });
  }, [productsSignature, dedupedProducts, preSelectedVariantIds, recoveryPrefill]);

  // Distinct submit categories of every INCLUDED variant (#810 / #1741 / #2243).
  // This used to be card-LESS rows only, because the schema was read for one
  // purpose: which product-section parameters are required (a card-linked row
  // inherits those, so its category was irrelevant). The value-level checks
  // read the same schema for its declared bounds, which apply to any row that
  // sends a value - so the set is now every submit category. The card-link
  // exemption did not move; it lives where it belongs, in the checks themselves.
  const submitCategoryIds = useMemo(() => {
    const set = new Set<string>();
    for (const row of rows) {
      for (const variant of row.variants) {
        if (!variant.included) continue;
        // Same chain the readiness check and the submit use (#2240). Reading the
        // variant tier only meant a category pinned at the product tier never
        // fetched its required-parameter schema, so `needs-product-parameters`
        // could not fire and the row read ready straight into a 422.
        const categoryId =
          variant.override.overrides?.categoryId ??
          productCategoryIdOf(row) ??
          variant.resolvedCategoryId;
        if (categoryId) set.add(categoryId);
      }
    }
    return Array.from(set);
  }, [rows]);

  const batchConnection = useMemo(
    () => (connectionsQuery.data ?? []).find((c) => c.id === config?.connectionId) ?? null,
    [connectionsQuery.data, config?.connectionId],
  );
  const batchPlatform = useMemo(
    () => platforms.find((p) => p.platformType === batchConnection?.platformType) ?? null,
    [platforms, batchConnection],
  );

  const categoryIdsForParamSchema = batchPlatform?.offerValidation?.needsCategoryParameterSchema
    ? submitCategoryIds
    : EMPTY_CATEGORY_IDS;
  const {
    requiredByCategory,
    schemaByCategory,
    failedCategoryIds,
    isResolving: paramsResolving,
  } = useBulkRequiredProductParams(config?.connectionId, categoryIdsForParamSchema);

  // What the connection's attribute mappings and rules will fill (#3995). Asked
  // for every included variant that has a submit category, under that category
  // and its EAN override - the same inputs the publish projects with. Only on
  // Review: earlier steps have no settled category to ask about.
  const projectionItems = useMemo<AttributeProjectionPreviewItem[]>(() => {
    if (step !== 'review' || isShop || !batchPlatform?.offerValidation?.needsCategoryParameterSchema) {
      return EMPTY_PROJECTION_ITEMS;
    }
    const items: AttributeProjectionPreviewItem[] = [];
    for (const row of rows) {
      for (const variant of row.variants) {
        if (!variant.included) continue;
        const categoryId = submitCategoryIdOf(row, variant);
        if (!categoryId) continue;
        const ean = variant.override.overrides?.ean?.trim();
        items.push({ variantId: variant.variantId, categoryId, ...(ean ? { ean } : {}) });
      }
    }
    return items;
  }, [rows, step, isShop, batchPlatform]);
  const projectionPreview = useAttributeProjectionPreview(config?.connectionId, projectionItems);
  const projectedByVariant = useMemo(() => {
    const map = new Map<string, { categoryId: string; parameters: readonly OfferParameter[] }>();
    for (const [variantId, entry] of projectionPreview.byVariant) {
      if (entry.status === 'ok') {
        map.set(variantId, { categoryId: entry.categoryId, parameters: entry.parameters });
      }
    }
    return map;
  }, [projectionPreview.byVariant]);

  // Which included variants are bundles, and how each would publish as a
  // product-set offer (#3520). Asked on Review for every included variant of a
  // marketplace batch: the answer says which ones ARE bundles. The category is
  // sent only when the operator chose one - a category the wizard derived from
  // the preview itself must not feed back into the question it answers.
  const bundleItems = useMemo<BundleOfferPreviewItem[]>(() => {
    if (step !== 'review' || isShop) return EMPTY_BUNDLE_ITEMS;
    const items: BundleOfferPreviewItem[] = [];
    for (const row of rows) {
      for (const variant of row.variants) {
        if (!variant.included) continue;
        const operatorCategory = nonDerivedCategoryIdOf(row, variant);
        items.push({ variantId: variant.variantId, ...(operatorCategory ? { categoryId: operatorCategory } : {}) });
      }
    }
    return items;
  }, [rows, step, isShop]);
  const bundlePreview = useBundleOfferPreview(config?.connectionId, bundleItems);
  const bundleGuideCopy = useMessages('bundles');
  const hasBundles = bundlePreview.bundles.size > 0;
  // Step 1 is before the composition check runs, so the header would call a set
  // "1 product - 1 variant" and the operator cannot tell the handoff carried one.
  // A lookup by variant id answers which of the chosen variants are bundles.
  const includedVariantIds = useMemo(
    () => rows.flatMap((row) => row.variants.filter((v) => v.included).map((v) => v.variantId)),
    [rows],
  );
  const setProbe = useBundleProbeQuery(isShop ? [] : includedVariantIds);
  const setCount = setProbe.data?.length ?? 0;


  const platformValidate = useMemo<
    ((input: OfferRowValidationInput) => string[]) | undefined
  >(() => batchPlatform?.offerValidation?.validateRow, [batchPlatform]);

  // Batch-level platform preconditions (#2240) - e.g. Allegro refuses every
  // offer on a connection with incomplete seller details, from the first
  // statement of `createOffer`. Reported once for the batch, never per row: the
  // fact belongs to the connection and a row cannot observe it.
  const batchIssues = useMemo<OfferBatchIssue[]>(() => {
    const validateBatch = batchPlatform?.offerValidation?.validateBatch;
    if (!validateBatch || !batchConnection) return [];
    return validateBatch({ connectionConfig: batchConnection.config });
  }, [batchPlatform, batchConnection]);
  const platformBlockerChips = batchPlatform?.offerValidation?.blockers ?? [];
  // Same merge the Review step builds (#1741 review #11's "never drift" rule) -
  // readiness here must agree with the banner's readiness, or a row the banner
  // calls ready gets excluded at submit for an advisory-only chip (#2243/#3492).
  const blockerChips = useMemo<Record<string, ChipDescriptor>>(
    () => resolveBlockerChips(platformBlockerChips),
    [platformBlockerChips],
  );

  const destinationBrowsesCategories =
    (batchConnection?.supportedCapabilities.includes('CategoryBrowser') ?? false) ||
    (batchConnection
      ? (batchPlatform?.bulkCategoryBrowsingEnabled?.(batchConnection) ?? false)
      : false);

  // Mirrors the builder's `requiresResolvedCategory = isCategoryBrowser ||
  // isEanCategoryMatcher` (#1934/F10). This used to test only the second half,
  // off the STATIC manifest, so a destination that browses categories per
  // connection (Erli with Allegro category access) read as "resolves it at
  // submit": every category blocker was suppressed, the row went green, and
  // then every child died on `overrides.categoryId / REQUIRED`. The browse
  // predicate below already knows the per-connection truth - it just was not
  // consulted here.
  const destinationResolvesCategoryFromManifest = batchConnection
    ? !destinationBrowsesCategories &&
      !batchConnection.supportedCapabilities.includes('EanCategoryMatcher')
    : false;

  // What the Resolve step's own stream reported (#2211). `false` means no
  // catalogue was consulted for these barcodes, which the manifest cannot
  // express - a destination that BORROWS a matcher advertises none of its own
  // (#1045). Without this the manifest reading stands, every `no-match` becomes
  // a category blocker, and the operator is told to pick a category for rows the
  // destination never looked up. `null` = not resolved yet, so the manifest
  // reading holds until the stream says otherwise.
  const [catalogueLookupPerformed, setCatalogueLookupPerformed] = useState<boolean | null>(null);

  const destinationResolvesCategoryAtSubmit =
    destinationResolvesCategoryFromManifest || catalogueLookupPerformed === false;

  // Barcodes typed in the row editor after Resolve (#4615): looked up again, so
  // a row that will create a new card gets the new-card checks.
  const typedBarcodeItems = useMemo<TypedBarcodeLookupItem[]>(() => {
    if (step !== 'review' || isShop || catalogueLookupPerformed !== true) {
      return EMPTY_TYPED_BARCODE_ITEMS;
    }
    const items: TypedBarcodeLookupItem[] = [];
    for (const row of rows) {
      for (const variant of row.variants) {
        if (!variant.included || !hasBarcodeOverride(variant)) continue;
        const ean = effectiveVariantEan(variant);
        if (ean) items.push({ variantId: variant.variantId, ean });
      }
    }
    return items;
  }, [rows, step, isShop, catalogueLookupPerformed]);
  const typedBarcodeLookup = useTypedBarcodeLookup(config?.connectionId, typedBarcodeItems);

  // A multipack's size, as the value of the parameter the adapter fills (#4631).
  const packQuantityParameterId = batchPlatform?.offerValidation?.packQuantityParameterId;
  const packQuantityByVariant = useMemo<ReadonlyMap<string, OfferParameter>>(() => {
    const map = new Map<string, OfferParameter>();
    if (packQuantityParameterId === undefined) return map;
    for (const [variantId, quantity] of bundlePreview.packQuantities) {
      map.set(variantId, {
        id: packQuantityParameterId,
        values: [String(quantity)],
        section: 'product',
      });
    }
    return map;
  }, [bundlePreview.packQuantities, packQuantityParameterId]);

  // Batch-wide facts the per-row checks read (#2243). `catalogueConsulted` is
  // deliberately a strict `=== true`: `null` means the Resolve stream has not
  // reported yet, and "no card found" is only meaningful once a lookup actually
  // ran, so an unresolved batch must raise no barcode warning at all.
  const basePreflightContext = useMemo<PreflightContext>(
    () => ({
      schemaByCategory,
      failedCategoryIds,
      catalogueConsulted: catalogueLookupPerformed === true,
      projectedByVariant,
      projectionPendingVariantIds: projectionPreview.pendingVariantIds,
      projectionFailedVariantIds: projectionPreview.failedVariantIds,
      bundleByVariant: bundlePreview.bundles,
      bundleComponentImageCountByVariant: bundlePreview.componentImageCounts,
      packQuantityByVariant,
      typedBarcodeLookup,
    }),
    [
      typedBarcodeLookup,
      schemaByCategory,
      failedCategoryIds,
      catalogueLookupPerformed,
      projectedByVariant,
      projectionPreview.pendingVariantIds,
      projectionPreview.failedVariantIds,
      bundlePreview.bundles,
      bundlePreview.componentImageCounts,
      packQuantityByVariant,
    ],
  );

  // Values sent for a parameter whose list is too long to send (#4616) are
  // searched in that list, so a name the marketplace does not know blocks the
  // row here instead of failing after submit.
  const searchedParameterValues = useMemo<SearchedParameterValue[]>(() => {
    if (step !== 'review' || isShop) return EMPTY_SEARCHED_VALUES;
    const items: SearchedParameterValue[] = [];
    for (const row of rows) {
      for (const variant of row.variants) {
        if (!variant.included) continue;
        items.push(...searchedParameterValuesFor(row, variant, basePreflightContext));
      }
    }
    return items.length === 0 ? EMPTY_SEARCHED_VALUES : items;
  }, [rows, step, isShop, basePreflightContext]);
  const listedValueLookup = useListedParameterValues(config?.connectionId, searchedParameterValues);
  const preflightContext = useMemo<PreflightContext>(
    () => ({ ...basePreflightContext, listedValueLookup }),
    [basePreflightContext, listedValueLookup],
  );

  // Which searched-list values are not on the list, per variant (#4616).
  const unlistedParameterNames = useMemo(() => {
    const out = new Map<string, readonly string[]>();
    for (const row of rows) {
      for (const variant of row.variants) {
        const names = unlistedParameterNamesFor(row, variant, preflightContext);
        if (names.length > 0) out.set(variant.variantId, names);
      }
    }
    return out;
  }, [rows, preflightContext]);

  // What the platform's missing-parameter blocker counts, per variant (#4456),
  // read from the same schema and merged values the blocker was decided on.
  const missingParameterNames = useMemo(() => {
    const namesFor = batchPlatform?.offerValidation?.missingParameterNames;
    const out = new Map<string, readonly string[]>();
    if (!namesFor) return out;
    for (const row of rows) {
      for (const variant of row.variants) {
        const names = variantMissingParameterNames(row, variant, preflightContext, namesFor);
        if (names && names.length > 0) out.set(variant.variantId, names);
      }
    }
    return out;
  }, [batchPlatform, rows, preflightContext]);

  // A bundle lists at the whole sets it can make and, with no category chosen,
  // under the first component's card category - the one Allegro requires the
  // offer to match. Both are written into the rows so every consumer (the grid,
  // the editor, the submit) reads one value instead of re-deriving it.
  useEffect(() => {
    if (!config || step !== 'review' || isShop || bundlePreview.bundles.size === 0) return;
    setRows((prev) =>
      reblockRows(
        prev,
        config,
        requiredByCategory,
        platformValidate,
        destinationResolvesCategoryAtSubmit,
        preflightContext,
        (row) => applyBundlePreview(row, bundlePreview.bundles),
      ),
    );
    // Only a new preview should re-run this: re-running on every blocker input
    // would loop with the recompute effect above.
  }, [bundlePreview.bundles, step, isShop]);

  // Reconcile per-variant `needs-product-parameters` (and any policy-derived)
  // blockers whenever a category's schema resolves. Gated to Review so only
  // rows with resolved master data recompute.
  useEffect(() => {
    // Marketplace-only: shops carry no category/param blockers (#1829).
    if (!config || step !== 'review' || isShop) return;
    setRows((prev) => {
      let changed = false;
      const next = prev.map((row) => {
        if (row.variants.length === 0) return row;
        const isMulti = row.variants.length > 1;
        let rowChanged = false;
        const variants = row.variants.map((variant) => {
          const blockers = recomputeVariantBlockers(
            row,
            variant,
            config,
            requiredByCategory,
            platformValidate,
            destinationResolvesCategoryAtSubmit,
            isMulti,
            preflightContext,
          );
          if (sameBlockers(blockers, variant.blockers)) return variant;
          rowChanged = true;
          return { ...variant, blockers };
        });
        if (!rowChanged) return row;
        changed = true;
        return { ...row, variants };
      });
      return changed ? next : prev;
    });
  }, [
    config,
    step,
    isShop,
    requiredByCategory,
    platformValidate,
    destinationResolvesCategoryAtSubmit,
    preflightContext,
  ]);

  const handleConfigProceed = useCallback(
    (next: BulkWizardConfig) => {
      setConfig(next);
      // A new destination has not been observed yet, so the manifest reading
      // takes over again until its stream reports.
      setCatalogueLookupPerformed(null);
      // Shops skip Resolve (no category/EAN matching) and go straight to
      // Review; marketplaces resolve categories first (#1829). Derived from
      // the committed connection so a switch in Config is honoured.
      const nextConnection = (connectionsQuery.data ?? []).find(
        (c) => c.id === next.connectionId,
      );
      captureDemoEvent('demo_offer_wizard_step_advanced', {
        platform: nextConnection?.platformType ?? 'unknown',
        step: 'config',
      });
      const nextIsShop =
        nextConnection !== undefined && publishDestinationKind(nextConnection) === 'shop';
      setStep(nextIsShop ? 'review' : 'resolve');
    },
    [connectionsQuery.data],
  );

  const handleResolveComplete = useCallback(
    (outcomes: BulkResolveOutcome[], completion: BulkResolveCompletion) => {
      captureDemoEvent('demo_offer_wizard_review_reached', {
        platform: batchConnection?.platformType ?? 'unknown',
      });
      setCatalogueLookupPerformed(completion.catalogueLookupPerformed);
      setRows((prev) => mergeResolveOutcomes(prev, outcomes));
      setStep('review');
    },
    [batchConnection],
  );

  // Toggle one variant's inclusion (single source of truth). Blockers recompute
  // so an excluded blocked variant doesn't keep gating and an included one does.
  const setVariantIncluded = useCallback(
    (productId: string, variantId: string, included: boolean) => {
      if (!config) return;
      setHasEdits(true);
      setRows((prev) => reblockRows(prev, config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit, preflightContext, (row) =>
        row.productId !== productId
          ? row
          : {
              ...row,
              variants: row.variants.map((v) =>
                v.variantId === variantId ? { ...v, included } : v,
              ),
            },
      ));
    },
    [config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit],
  );

  // Tri-state parent: clicking includes/excludes ALL variants of the product.
  const setProductIncluded = useCallback(
    (productId: string, included: boolean) => {
      if (!config) return;
      setHasEdits(true);
      setRows((prev) => reblockRows(prev, config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit, preflightContext, (row) =>
        row.productId !== productId
          ? row
          : { ...row, variants: row.variants.map((v) => ({ ...v, included })) },
      ));
    },
    [config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit],
  );

  // Commit the whole-product editor session: base override + per-variant
  // overrides + inclusion, then recompute every sibling's blockers.
  const handleSaveEditor = useCallback(
    (
      productId: string,
      baseOverride: BulkPerProductOverride,
      perVariantOverrides: Record<string, BulkPerProductOverride>,
      includedByVariantId: Record<string, boolean>,
      editFormValues: Record<string, unknown>,
    ) => {
      if (!config) return;
      setHasEdits(true);
      setRows((prev) => reblockRows(prev, config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit, preflightContext, (row) => {
        if (row.productId !== productId) return row;
        // A simple product has no per-variant scope: its offer-level fields
        // (barcode, price, ...) live on the base override. Fold that base into
        // the lone variant's override so `effectiveVariantEan` sees the entered
        // EAN and the `no-ean` blocker clears on Save (#1741).
        const isSimpleProduct = row.variants.length === 1;
        return {
          ...row,
          override: baseOverride,
          editFormValues,
          variants: row.variants.map((v) => {
            const nextOverride =
              perVariantOverrides[v.variantId] ?? (isSimpleProduct ? baseOverride : v.override);
            return {
              ...v,
              override: nextOverride,
              included: includedByVariantId[v.variantId] ?? v.included,
              ean: effectiveVariantEan({ ...v, override: nextOverride }),
            };
          }),
        };
      }));
    },
    [config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit],
  );

  // #3994 - the operator chose the catalogue card the resolver set aside in
  // favour of their mapping. Only offered for a single-variant product: a
  // multi-variant family shares ONE category (the server strips a per-variant
  // one), so a sibling's card cannot be adopted on its own. The card and its
  // category travel together - a card is only linkable in its own category.
  const handleUseCardCategory = useCallback(
    (productId: string) => {
      if (!config) return;
      setHasEdits(true);
      setRows((prev) => reblockRows(prev, config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit, preflightContext, (row) => {
        if (row.productId !== productId || row.variants.length !== 1) return row;
        const card = row.variants[0].overriddenCard;
        if (!card) return row;
        const override: BulkPerProductOverride = {
          ...row.override,
          overrides: {
            ...(row.override.overrides ?? {}),
            categoryId: card.allegroCategoryId,
            productCardId: card.productCardId,
          },
        };
        return {
          ...row,
          override,
          variants: row.variants.map((v) => ({
            ...v,
            override: {
              ...v.override,
              overrides: { ...(v.override.overrides ?? {}), ...override.overrides },
            },
          })),
        };
      }));
    },
    [config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit],
  );

  // One-click fix for a bundle under a different category than its first
  // component's card: Allegro requires the two to match (#3520).
  const handleUseBundleCategory = useCallback(
    (productId: string, categoryId: string) => {
      if (!config) return;
      setHasEdits(true);
      setRows((prev) =>
        reblockRows(
          prev,
          config,
          requiredByCategory,
          platformValidate,
          destinationResolvesCategoryAtSubmit,
          preflightContext,
          (row) => {
            if (row.productId !== productId) return row;
            const overrides = { ...(row.override.overrides ?? {}), categoryId };
            return {
              ...row,
              override: { ...row.override, overrides },
              variants: row.variants.map((v) => ({
                ...v,
                override: {
                  ...v.override,
                  overrides: { ...(v.override.overrides ?? {}), categoryId },
                },
              })),
            };
          },
        ),
      );
    },
    [config, requiredByCategory, platformValidate, destinationResolvesCategoryAtSubmit, preflightContext],
  );

  const handleSubmit = useCallback(
    async (publishImmediately: boolean) => {
      if (!config) return;
      if (submitInFlightRef.current) return;

      // Fresh idempotency key per deliberate confirm-click (#1741 review). A
      // retry after a partial/failed submit must be a distinct request,
      // otherwise the batch dedup gate would return the earlier partial batch
      // instead of re-running. A second click while a submit is in flight never
      // gets here (the latch above), so one double click cannot mint two keys.
      idempotencyKeyRef.current = crypto.randomUUID();

      // productIds = one primary/seed variant id per product that has >=1
      // included, ready sibling. The BE fans each out; per-variant data + the
      // exclusions drive the exact set (#1741).
      const productIds: string[] = [];
      const perProductOverrides: Record<string, BulkPerProductOverride> = {};
      const perVariantOverrides: Record<string, BulkPerProductOverride> = {};
      const excludedVariantIds: string[] = [];

      for (const row of rows) {
        if (row.variants.length === 0) continue;
        const includedReady = row.variants.filter(
          (v) => v.included && gatingBlockers(v.blockers, blockerChips).length === 0,
        );
        // The product's shared-base policy (if diverged) wins over the batch.
        const rowPricingPolicy = effectivePricingPolicy(row.override, config.pricingPolicy);
        const rowStockPolicy = effectiveStockPolicy(row.override, config.stockPolicy);
        for (const v of row.variants) {
          if (!v.included) {
            excludedVariantIds.push(v.variantId);
            continue;
          }
          if (gatingBlockers(v.blockers, blockerChips).length > 0) {
            // A blocked-but-included sibling must be EXCLUDED, not merely
            // skipped (#1934/F13). Skipping alone leaves it in neither map, and
            // the backend then re-expands it as a sibling with no per-variant
            // override at all - so it reaches the builder with no price and
            // fails the very gate the wizard blocked it for. `canApprove` is a
            // `disabled` attribute, not a guard, so this is the only real fence.
            // Gated on `gatingBlockers`, not the raw array, so an advisory-only
            // chip (e.g. `allegro:ean-unverified`) never excludes a row the
            // Review banner already counted as ready (readiness/submit drift,
            // #3492).
            excludedVariantIds.push(v.variantId);
            continue;
          }
          perVariantOverrides[v.variantId] = buildVariantOverride(
            v,
            config,
            rowPricingPolicy,
            rowStockPolicy,
            row.variants.length === 1,
          );
        }
        if (includedReady.length === 0) continue;
        const primaryId = (row.primaryVariant ?? row.variants[0].variant).id;
        productIds.push(primaryId);

        // #1741 review #1: for a multi-variant product, pin the shared category
        // at the family tier so every sibling groups under the SAME category.
        // Allegro only groups same-category siblings; without this pin each
        // sibling would resolve its category independently by its own barcode
        // and two divergent resolutions would split the very listing this flow
        // unifies. Operator-pinned base category wins, else the resolved primary
        // category. Single-variant products list standalone, so no pin.
        const isMulti = row.variants.length > 1;
        const familyCategoryId =
          row.override.overrides?.categoryId ?? row.resolvedCategoryId ?? undefined;
        const familyOverride: BulkPerProductOverride =
          isMulti && familyCategoryId
            ? {
                ...row.override,
                overrides: { ...(row.override.overrides ?? {}), categoryId: familyCategoryId },
              }
            : row.override;
        if (
          familyOverride.overrides ||
          familyOverride.price ||
          familyOverride.publishImmediately !== undefined
        ) {
          perProductOverrides[primaryId] = toWireOverride(familyOverride);
        }
      }

      if (productIds.length === 0) {
        showToast({
          tone: 'error',
          description: copy.toast.nothingReady,
        });
        return;
      }

      const request: BulkOfferCreateRequest = {
        connectionId: config.connectionId,
        productIds,
        sharedConfig: {
          // Nominal batch-wide floor only. Every emitted offer carries its own
          // resolved stock: multi-variant siblings use master inventory (BE,
          // #823/#824) and single-variant offers carry a per-variant `stock`
          // override, so this value is never the effective stock today. Kept as
          // a safe non-zero default so a future passthrough path can't publish 0
          // (#1741 review suggestion).
          stock: 1,
          publishImmediately,
          generateDescription: canGenerateDescription ? config.generateDescription : false,
          overrides: {
            platformParams: config.platformParams,
          },
        },
        perProductOverrides,
        perVariantOverrides,
        excludedVariantIds,
      };

      submitInFlightRef.current = true;
      try {
        const result = await mutation.mutateAsync({
          idempotencyKey: idempotencyKeyRef.current,
          request,
        });
        const selectedCount = Object.keys(perVariantOverrides).length;
        showToast({
          tone: 'success',
          title: copy.toast.batchSubmitted,
          description: describeBulkSubmitOutcome(selectedCount, result),
        });
        leaveGuardReleasedRef.current = true;
        // The skip counts live only in the toast otherwise; the progress page repeats them.
        void navigate(`/listings/bulk-batches/${result.batchId}`, {
          state: { skippedAlreadyListedCount: result.skippedAlreadyListedCount },
        });
      } catch {
        // Surfaced via mutation.error in the modal.
      } finally {
        submitInFlightRef.current = false;
      }
    },
    [config, rows, mutation, navigate, showToast, canGenerateDescription],
  );

  // Shop branch submit (#1829): POST /listings/bulk-shop-publish, one item per
  // included variant. On success the body swaps to the publish tracker.
  const handleShopPublish = useCallback(
    async (items: BulkShopPublishItemRequest[], status: ShopPublishVisibility) => {
      if (!config || items.length === 0) return;
      try {
        const result = await shopMutation.mutateAsync({
          request: {
            connectionId: config.connectionId,
            items,
            status,
            // #1840 - same Config-step toggle the marketplace branch reads
            // (canGenerateDescription gates on write access, mirroring the
            // marketplace request below).
            ...(canGenerateDescription && config.generateDescription
              ? { generateDescription: true }
              : {}),
          },
        });
        showToast({
          tone: 'success',
          title: copy.toast.publishStarted,
          description: plural(items.length, copy.toast.listingsQueued),
        });
        setShopBatchId(result.batchId);
      } catch {
        // Surfaced via shopMutation.error in the review step.
      }
    },
    [config, shopMutation, showToast, canGenerateDescription],
  );

  const counts = useMemo(() => countBatch(rows, blockerChips), [rows, blockerChips]);
  // `'marketplace'` stays the fallback for "no destination chosen yet"; once a
  // connection IS chosen its label comes from the registry like everywhere else,
  // so an unregistered platform reads as its raw type rather than the generic
  // word (#2088).
  const marketplaceName = batchConnection
    ? resolvePlatformLabel(platforms, batchConnection)
    : copy.marketplaceFallback;

  // Every seeded variant id, checked against the destination in one call.
  const allSeededVariantIds = useMemo(() => {
    const ids: string[] = [];
    for (const row of rows) {
      for (const variant of row.variants) ids.push(variant.variantId);
    }
    return ids;
  }, [rows]);

  const publishedVariantsQuery = usePublishedVariantsQuery(
    activeConnectionId || null,
    allSeededVariantIds,
  );
  const alreadyListedSet = publishedVariantsQuery.data ?? EMPTY_ALREADY_LISTED;

  // Included variants that are already published there - drives the guard gate.
  const duplicateIncludedCount = useMemo(() => {
    if (alreadyListedSet.size === 0) return 0;
    let n = 0;
    for (const row of rows) {
      for (const variant of row.variants) {
        if (variant.included && alreadyListedSet.has(variant.variantId)) n += 1;
      }
    }
    return n;
  }, [rows, alreadyListedSet]);

  // Included, READY and already listed there (#2240). On the marketplace path the
  // backend excludes these at intake (`filterAlreadyListed`, #1837/#1933), so
  // counting them among the offers the confirmation promises would overstate the
  // batch. They carry no blocker by design, which is why they need their own count.
  const readyButAlreadyListedCount = useMemo(() => {
    if (alreadyListedSet.size === 0 || isShop) return 0;
    let n = 0;
    for (const row of rows) {
      for (const variant of row.variants) {
        if (
          variant.included &&
          gatingBlockers(variant.blockers, blockerChips).length === 0 &&
          alreadyListedSet.has(variant.variantId)
        ) {
          n += 1;
        }
      }
    }
    return n;
  }, [rows, alreadyListedSet, isShop, blockerChips]);

  // The sets among them, so the confirmation can name what it skips rather than
  // saying only "N already on the marketplace" (#3520).
  const alreadyListedBundleCount = useMemo(() => {
    if (alreadyListedSet.size === 0 || isShop) return 0;
    let n = 0;
    for (const row of rows) {
      for (const variant of row.variants) {
        if (
          variant.included &&
          alreadyListedSet.has(variant.variantId) &&
          bundlePreview.bundles.has(variant.variantId)
        ) {
          n += 1;
        }
      }
    }
    return n;
  }, [rows, alreadyListedSet, isShop, bundlePreview.bundles]);

  // What the confirmation describes: only rows that will really be created.
  // Excluded, blocked and already-listed rows are skipped at submit, so counting
  // them made a one-offer batch read as "3 products, including 2 sets".
  const willCreate = useMemo(
    () =>
      countWillCreate(rows, blockerChips, alreadyListedSet, bundlePreview.bundles, isShop),
    [rows, blockerChips, alreadyListedSet, bundlePreview.bundles, isShop],
  );

  const dupGuardKind = isShop ? 'shop' : 'marketplace';
  const dupGuardDestinationName = activeConnection
    ? displayConnectionName(activeConnection.name)
    : marketplaceName;

  // Marketplace publish gate: a duplicate opens the soft confirm first, which on
  // confirm hands off to the existing submit-confirm modal.
  const handleApproveAll = useCallback(() => {
    if (duplicateIncludedCount > 0) {
      setDupGuardOpen(true);
      return;
    }
    setConfirmOpen(true);
  }, [duplicateIncludedCount]);

  // Shop publish gate: stash the built items, soft-confirm on a duplicate, else
  // publish straight away.
  const handleShopPublishRequested = useCallback(
    (items: BulkShopPublishItemRequest[], status: ShopPublishVisibility) => {
      if (duplicateIncludedCount > 0) {
        pendingShopPublishRef.current = { items, status };
        setDupGuardOpen(true);
        return;
      }
      void handleShopPublish(items, status);
    },
    [duplicateIncludedCount, handleShopPublish],
  );

  const handleDupGuardConfirm = useCallback(() => {
    setDupGuardOpen(false);
    if (isShop) {
      const pending = pendingShopPublishRef.current;
      pendingShopPublishRef.current = null;
      if (pending) void handleShopPublish(pending.items, pending.status);
    } else {
      setConfirmOpen(true);
    }
  }, [isShop, handleShopPublish]);

  const currentStepIndex = Math.max(
    0,
    wizardSteps.findIndex((s) => s.id === step),
  );
  const stepperCurrent = shopBatchId !== null ? wizardSteps.length : currentStepIndex;

  // #2227: name the destination in the heading, so even a screenshot cropped to
  // the top of the page identifies the batch. Only after Config - on Config the
  // destination is still being chosen, and the picker itself carries the name.
  // The action verb matches the step's primary button ("Create offers" /
  // "Publish"), so the flow keeps one vocabulary.
  const baseTitle = isShop ? copy.title.shop : copy.title.marketplace;
  const pageTitle =
    step !== 'config' && activeConnection !== null
      ? interpolate(isShop ? copy.title.shopTo : copy.title.marketplaceOn, {
          connection: displayConnectionName(activeConnection.name),
        })
      : baseTitle;
  const productCount = plural(rows.length, copy.description.productCount);
  const variantCount = plural(counts.totalVariants, copy.description.variantCount);

  const page = (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={pageTitle}
      actions={
        hasBundles ? (
          <GuideButton label={bundleGuideCopy.guide.trigger} />
        ) : undefined
      }
      description={
        setCount > 0 && setCount === counts.totalVariants
          ? interpolate(copy.description.marketplaceSets, {
              sets: plural(setCount, copy.description.setCount),
            })
          : interpolate(isShop ? copy.description.shop : copy.description.marketplace, {
              products: productCount,
              variants: variantCount,
            }) +
            (setCount > 0
              ? ` ${interpolate(copy.description.includingSets, {
                  sets: plural(setCount, copy.description.setCount),
                })}`
              : '')
      }
    >
      <div className="bulk-wizard">
        <BulkWizardLeaveGuard
          active={hasEdits && shopBatchId === null}
          released={leaveGuardReleasedRef}
        />
        <div className="bulk-wizard__stepper">
          <SetupStepper
            steps={wizardSteps.map((s) => copy.steps[s.id])}
            currentStep={stepperCurrent}
            completedSteps={new Set(Array.from({ length: stepperCurrent }, (_, i) => i))}
          />
        </div>

        {/* #2227: every step but Config, which IS the destination form. Also
            not once a shop batch has submitted - `step` still reads 'review'
            there while the body is the publish tracker, and offering
            `Change destination` on an already-submitted batch is a false
            affordance. Post-submit identity is the tracker's + the batch
            progress page's job. */}
        {step !== 'config' && shopBatchId === null && activeConnection ? (
          <BulkDestinationBar
            connection={activeConnection}
            config={config}
            settingsOpen={destSettingsOpen}
            onToggleSettings={() => setDestSettingsOpen((open) => !open)}
            onChangeDestination={() => setChangeDestOpen(true)}
          />
        ) : null}

        {resumedFromBatchId !== undefined && resumedFromBatchId !== '' ? (
          <Alert tone="info">
            {renderRich(
              copy.resumed,
              { batch: (text) => <span className="mono-text">{text}</span> },
              { batch: resumedFromBatchId.slice(0, 8) },
            )}{' '}
            {copy.resumedLiveExcluded}
          </Alert>
        ) : null}

        {counts.noVariants > 0 ? (
          <Alert tone="warning">
            {plural(counts.noVariants, copy.noVariantsWarning.title, {
              total: format.number(rows.length),
            })}{' '}
            {copy.noVariantsWarning.detail}
          </Alert>
        ) : null}

        {shopBatchId !== null && config ? (
          <div className="bulk-wizard__body">
            <ShopPublishTracker connectionId={config.connectionId} batchId={shopBatchId} />
            <div className="bulk-wizard__footer">
              <div className="bulk-wizard__footer-spacer" />
              <Button tone="primary" onClick={() => { void navigate('/listings'); }}>
                {copy.done}
              </Button>
            </div>
          </div>
        ) : (
          <div
            className={
              step === 'resolve'
                ? ''
                : step === 'review' && !isShop
                  ? 'bulk-wizard__body bulk-wizard__body--flat'
                  : 'bulk-wizard__body'
            }
          >
            {step === 'config' && (
              <BulkConfigStep
                initial={config ?? {}}
                preselectedConnectionId={preselectedConnectionId}
                onConnectionChange={setLiveConnectionId}
                onProceed={handleConfigProceed}
                onCancel={() => { void navigate(-1); }}
              />
            )}
            {step === 'resolve' && config && !isShop && (
              <BulkResolveStep
                rows={rows}
                connectionId={config.connectionId}
                pricingPolicy={config.pricingPolicy}
                stockPolicy={config.stockPolicy}
                currency={config.currency}
                platformValidate={platformValidate}
                destinationResolvesCategoryAtSubmit={destinationResolvesCategoryFromManifest}
                onBack={() => {
                  setStep('config');
                }}
                onComplete={handleResolveComplete}
              />
            )}
            {step === 'review' && config && isShop && (
              <BulkShopReviewStep
                rows={rows}
                connection={activeConnection}
                config={config}
                demoReadOnly={write.demoReadOnly}
                isSubmitting={shopMutation.isPending}
                errorMessage={shopMutation.error ? describeApiError(shopMutation.error, 'listings') : null}
                alreadyListedVariantIds={alreadyListedSet}
                destinationName={dupGuardDestinationName}
                onSetVariantIncluded={setVariantIncluded}
                onSaveEditor={handleSaveEditor}
                onBack={() => { setStep('config'); }}
                onPublish={handleShopPublishRequested}
              />
            )}
            {step === 'review' && config && !isShop && (
              <BulkReviewStep
                rows={rows}
                missingParameterNames={missingParameterNames}
                unlistedParameterNames={unlistedParameterNames}
                connection={batchConnection}
                config={config}
                paramsResolving={paramsResolving}
                platformBlockerChips={platformBlockerChips}
                batchIssues={batchIssues}
                canBrowseCategories={destinationBrowsesCategories}
                batchDeliveryPriceList={
                  typeof config.platformParams.deliveryPriceList === 'string'
                    ? config.platformParams.deliveryPriceList
                    : ''
                }
                demoReadOnly={write.demoReadOnly}
                alreadyListedVariantIds={alreadyListedSet}
                destinationName={dupGuardDestinationName}
                onSetVariantIncluded={setVariantIncluded}
                onSetProductIncluded={setProductIncluded}
                onSaveEditor={handleSaveEditor}
                onUseCardCategory={handleUseCardCategory}
                bundles={bundlePreview}
                onUseBundleCategory={handleUseBundleCategory}
                destinationResolvesCategoryAtSubmit={destinationResolvesCategoryAtSubmit}
                onApproveAll={handleApproveAll}
                onBack={() => { setStep('config'); }}
                projection={projectionItems.length > 0 ? projectionPreview : undefined}
              />
            )}
          </div>
        )}

        {config && !isShop ? (
          <BulkConfirmModal
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            offerCount={counts.includedReady - readyButAlreadyListedCount}
            productCount={willCreate.products}
            excludedCount={counts.excluded}
            blockedCount={counts.includedNeedsAttention}
            alreadyListedCount={readyButAlreadyListedCount}
            alreadyListedBundleCount={alreadyListedBundleCount}
            mixedPublishWarning={counts.mixedPublish}
            bundleSummary={{ sets: willCreate.sets, packs: willCreate.packs }}
            connectionName={resolveConnectionName(config.connectionId)}
            marketplaceName={marketplaceName}
            initialPublishImmediately={config.publishImmediately}
            isSubmitting={mutation.isPending}
            demoReadOnly={write.demoReadOnly}
            errorMessage={mutation.error ? describeApiError(mutation.error, 'listings') : null}
            onConfirm={(publishImmediately) => {
              void handleSubmit(publishImmediately);
            }}
          />
        ) : null}

        <ConfirmDialog
          open={changeDestOpen}
          onOpenChange={setChangeDestOpen}
          title={copy.changeDestination.title}
          description={
            activeConnection
              ? interpolate(copy.changeDestination.descriptionNamed, {
                  connection: displayConnectionName(activeConnection.name),
                })
              : copy.changeDestination.description
          }
          confirmLabel={copy.changeDestination.confirm}
          cancelLabel={copy.changeDestination.cancel}
          tone="danger"
          onConfirm={() => {
            setChangeDestOpen(false);
            setStep('config');
          }}
        />

        {config ? (
          <DuplicateGuardModal
            open={dupGuardOpen}
            onOpenChange={setDupGuardOpen}
            kind={dupGuardKind}
            destinationName={dupGuardDestinationName}
            duplicateCount={duplicateIncludedCount}
            onConfirm={handleDupGuardConfirm}
          />
        ) : null}
      </div>
    </PageLayout>
  );
  return hasBundles ? <BundleGuide defaultOpen="offer">{page}</BundleGuide> : page;
}

/** Order-sensitive blocker-list equality. */
function sameBlockers(a: readonly BulkRowBlocker[], b: readonly BulkRowBlocker[]): boolean {
  return a.length === b.length && a.every((blocker, i) => blocker === b[i]);
}

function dedupById(products: Product[]): Product[] {
  const seen = new Set<string>();
  const out: Product[] = [];
  for (const p of products) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/**
 * Apply a row transform then recompute every touched product's per-variant
 * blockers so inclusion/override edits keep the readiness gate honest.
 */
/**
 * Fold a bundle preview into a row (#3520): stock becomes the sets sellable now,
 * and a missing category is filled with the first component's card category.
 * Returns the same row when nothing changes, so reblocking skips it.
 */
function applyBundlePreview(
  row: BulkWizardRow,
  bundles: ReadonlyMap<string, BundleOfferPreviewOk>,
): BulkWizardRow {
  let changed = false;
  let next: BulkWizardRow = row;
  const variants = row.variants.map((variant) => {
    const preview = bundles.get(variant.variantId);
    if (!preview) return variant;
    let updated = variant;
    const stock = bundleStock(preview, variant);
    if (stock !== variant.masterStock) updated = { ...updated, masterStock: stock };
    if (
      preview.suggestedCategoryId !== null &&
      submitCategoryIdOf(next, variant) === null
    ) {
      next = {
        ...next,
        resolvedCategoryId: preview.suggestedCategoryId,
        resolutionMethod: 'first_component',
      };
      updated = {
        ...updated,
        resolvedCategoryId: preview.suggestedCategoryId,
        resolutionMethod: 'first_component',
      };
    }
    if (updated !== variant) changed = true;
    return updated;
  });
  if (!changed) return row;
  return { ...next, variants, masterStock: variants[0]?.masterStock ?? next.masterStock };
}

function reblockRows(
  rows: BulkWizardRow[],
  config: BulkWizardConfig,
  requiredByCategory: Map<string, readonly string[]>,
  platformValidate: ((input: OfferRowValidationInput) => string[]) | undefined,
  destinationResolvesCategoryAtSubmit: boolean,
  preflightContext: PreflightContext,
  transform: (row: BulkWizardRow) => BulkWizardRow,
): BulkWizardRow[] {
  return rows.map((row) => {
    const next = transform(row);
    if (next === row) return row;
    const isMulti = next.variants.length > 1;
    return {
      ...next,
      variants: next.variants.map((variant) => ({
        ...variant,
        blockers: recomputeVariantBlockers(
          next,
          variant,
          config,
          requiredByCategory,
          platformValidate,
          destinationResolvesCategoryAtSubmit,
          isMulti,
          preflightContext,
        ),
      })),
    };
  });
}

/**
 * Assemble a variant's wire override from its edit override + policy-resolved
 * price/stock. `pricingPolicy` / `stockPolicy` are the ROW-effective policies
 * (the product's shared-base override wins over the batch default, #1741).
 */
/**
 * Drop the FE-only resolution inputs before an override goes on the wire
 * (#1934/F15).
 *
 * `pricingPolicy` / `stockPolicy` exist so the editor can express "this product
 * diverges from the batch policy"; the wizard resolves them into concrete
 * price/stock here. The API's per-override DTO declares only
 * `stock` / `publishImmediately` / `price` / `overrides` and validates each map
 * value with `forbidNonWhitelisted`, so leaving either field on the payload
 * rejects the WHOLE request with `property pricingPolicy should not exist` -
 * after the wizard has already shown the row as ready.
 */
function toWireOverride(override: BulkPerProductOverride): BulkPerProductOverride {
  // Built by allow-list rather than by omission, so a future FE-only field
  // added to `BulkPerProductOverride` cannot silently reach the wire and
  // reintroduce this class of whole-request rejection.
  const wire: BulkPerProductOverride = {};
  if (override.stock !== undefined) wire.stock = override.stock;
  if (override.stockFromMaster === true) wire.stockFromMaster = true;
  if (override.publishImmediately !== undefined) {
    wire.publishImmediately = override.publishImmediately;
  }
  if (override.price !== undefined) wire.price = override.price;
  if (override.overrides !== undefined) {
    wire.overrides = override.overrides;
  }
  return wire;
}

function buildVariantOverride(
  variant: BulkVariantRow,
  config: BulkWizardConfig,
  pricingPolicy: PricingPolicy,
  stockPolicy: StockPolicy,
  isSingleVariant: boolean,
): BulkPerProductOverride {
  const price = computeResolvedPrice(pricingPolicy, variant.masterPrice, variant.override);
  const stock = computeResolvedStock(stockPolicy, variant.masterStock, variant.override);
  // A single-variant offer lists at the `stock` sent here, so the server cannot
  // tell a figure the wizard read from master from one the operator typed.
  // Saying which lets it refuse the first when the variant has no stock
  // position (#3851) - the defence behind the Review step's `stock-unknown`
  // blocker. Multi-variant siblings always list at master stock server-side.
  const stockFromMaster =
    isSingleVariant &&
    variant.override.stock === undefined &&
    (stockPolicy.mode === 'use-master' || stockPolicy.mode === 'cap');
  const noBarcode = hasExplicitNoBarcode(variant);
  return toWireOverride({
    ...variant.override,
    stock: stock.value ?? undefined,
    ...(stockFromMaster ? { stockFromMaster: true } : {}),
    price:
      variant.override.price ??
      (price.value !== null ? { amount: price.value, currency: config.currency } : undefined),
    overrides: {
      ...(variant.override.overrides ?? {}),
      // categoryId is grouping-determining + product-level; the BE strips it
      // from the per-variant map. Keep the resolved card so a self-linking
      // sibling still points at its own catalog product (#824).
      productCardId: variantProductCardIdOf(variant) ?? undefined,
      ...(noBarcode
        ? { ean: '' }
        : effectiveVariantEan(variant)
          ? { ean: effectiveVariantEan(variant)! }
          : {}),
    },
  });
}

interface BatchCounts {
  totalVariants: number;
  includedReady: number;
  includedNeedsAttention: number;
  excluded: number;
  noVariants: number;
  productsWithIncluded: number;
  mixedPublish: boolean;
}

/**
 * The products, sets and multipacks that a submit would actually create offers
 * for: included, free of gating blockers and not already listed on the target.
 */
export function countWillCreate(
  rows: readonly BulkWizardRow[],
  chips: Record<string, ChipDescriptor>,
  alreadyListed: ReadonlySet<string>,
  bundles: ReadonlyMap<string, BundleOfferPreviewOk>,
  isShop = false,
): { products: number; sets: number; packs: number } {
  let products = 0;
  let sets = 0;
  let packs = 0;
  for (const row of rows) {
    let any = false;
    for (const v of row.variants) {
      if (!v.included || gatingBlockers(v.blockers, chips).length > 0) continue;
      if (!isShop && alreadyListed.has(v.variantId)) continue;
      any = true;
      const bundle = bundles.get(v.variantId);
      if (bundle) {
        if (bundleKindOf(bundle) === 'pack') packs += 1;
        else sets += 1;
      }
    }
    if (any) products += 1;
  }
  return { products, sets, packs };
}

function countBatch(rows: BulkWizardRow[], chips: Record<string, ChipDescriptor>): BatchCounts {
  let totalVariants = 0;
  let includedReady = 0;
  let includedNeedsAttention = 0;
  let excluded = 0;
  let noVariants = 0;
  let productsWithIncluded = 0;
  let mixedPublish = false;

  for (const row of rows) {
    if (row.variants.length === 0) {
      noVariants += 1;
      continue;
    }
    let hasIncluded = false;
    let sawPublish = false;
    let sawDraft = false;
    for (const v of row.variants) {
      totalVariants += 1;
      if (!v.included) {
        excluded += 1;
        continue;
      }
      hasIncluded = true;
      if (gatingBlockers(v.blockers, chips).length === 0) includedReady += 1;
      else includedNeedsAttention += 1;
      const publish = v.override.publishImmediately;
      if (publish === false) sawDraft = true;
      else sawPublish = true;
    }
    if (hasIncluded) productsWithIncluded += 1;
    if (sawPublish && sawDraft) mixedPublish = true;
  }

  return {
    totalVariants,
    includedReady,
    includedNeedsAttention,
    excluded,
    noVariants,
    productsWithIncluded,
    mixedPublish,
  };
}

/**
 * Merge resolve-step outcomes into the wizard's rows by product id, then by
 * variant id, preserving each variant's operator `override` + `editFormValues`
 * (re-resolve must not discard edits, plan §8).
 */
export function mergeResolveOutcomes(
  rows: BulkWizardRow[],
  outcomes: BulkResolveOutcome[],
): BulkWizardRow[] {
  const byId = new Map(outcomes.map((o) => [o.productId, o]));
  return rows.map((row) => {
    const o = byId.get(row.productId);
    if (!o) return row;
    const outcomeByVariant = new Map(o.variants.map((v) => [v.variantId, v]));
    const primaryOutcome = row.primaryVariant
      ? outcomeByVariant.get(row.primaryVariant.id)
      : undefined;
    return {
      ...row,
      blockers: primaryOutcome?.blockers ?? row.blockers,
      resolvedCategoryId: primaryOutcome?.resolvedCategoryId ?? row.resolvedCategoryId,
      masterPrice: primaryOutcome?.masterPrice ?? row.masterPrice,
      masterStock: primaryOutcome?.masterStock ?? row.masterStock,
      masterCurrency: primaryOutcome?.masterCurrency ?? row.masterCurrency,
      variants: row.variants.map((variant) => {
        const vo = outcomeByVariant.get(variant.variantId);
        if (!vo) return variant;
        return {
          ...variant,
          blockers: vo.blockers,
          resolvedCategoryId: vo.resolvedCategoryId,
          resolvedProductCardId: vo.resolvedProductCardId,
          resolutionMethod: vo.resolutionMethod,
          overriddenCard: vo.overriddenCard,
          mappingAgrees: vo.mappingAgrees,
          masterStock: vo.masterStock,
          masterPrice: vo.masterPrice,
          masterCurrency: vo.masterCurrency,
          categoryCandidates: vo.categoryCandidates,
          ean: vo.ean,
        };
      }),
    };
  });
}

export function seedRows(
  products: Product[],
  preSelectedVariantIds?: ReadonlySet<string>,
  recoveryPrefill?: ReadonlyMap<string, RecoveryPrefillEntry>,
): BulkWizardRow[] {
  return dedupById(products).map((product) =>
    seedRow(product, preSelectedVariantIds, recoveryPrefill),
  );
}

function seedVariantRow(
  variant: ProductVariant,
  product: Product,
  included: boolean,
): BulkVariantRow {
  const barcode = variant.ean ?? variant.gtin ?? null;
  return {
    variantId: variant.id,
    variant,
    ean: barcode && barcode.trim() !== '' ? barcode.trim() : null,
    distinguishingAttributes: variant.attributes,
    masterStock: null,
    masterPrice: variant.price,
    masterCurrency: product.currency ?? null,
    included,
    blockers: [],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    overriddenCard: null,
    mappingAgrees: false,
    categoryCandidates: [],
    override: {},
  };
}

/**
 * The product-tier override a recovered product opens with. A simple product has
 * no per-variant scope - its barcode, card and images live on the base - so it
 * takes the whole saved request; a family takes only the shared fields.
 */
function recoveredBaseOverride(
  base: RecoveryPrefillEntry,
  isSimpleProduct: boolean,
): BulkPerProductOverride {
  const o = base.overrides;
  if (isSimpleProduct) return { overrides: { ...o } };
  return {
    overrides: {
      ...(o.title !== undefined ? { title: o.title } : {}),
      ...(o.description !== undefined ? { description: o.description } : {}),
      ...(o.categoryId ? { categoryId: o.categoryId } : {}),
      ...(o.parameters ? { parameters: o.parameters } : {}),
      ...(o.platformParams ? { platformParams: o.platformParams } : {}),
    },
  };
}

function seedRow(
  product: Product,
  preSelectedVariantIds?: ReadonlySet<string>,
  recoveryPrefill?: ReadonlyMap<string, RecoveryPrefillEntry>,
): BulkWizardRow {
  // A variant deleted at the master (#1599 `isStale`) is never listed - the
  // submit drops it too - so seeding it would count it, block the batch on it
  // and show it in the editor as a variant the operator cannot list.
  const variants = (product.variants ?? []).filter((v) => !v.isStale);
  // A product is "variant-scoped" only when the picker checked SOME of its
  // variants (#1754). Whole-product picks (and the /products entry point) leave
  // the set empty for this product, so every variant seeds included.
  // Capture the set only when the product is variant-scoped (else null for a
  // whole-product pick), so the closure narrows without a non-null assertion.
  const scopedIds =
    preSelectedVariantIds !== undefined &&
    preSelectedVariantIds.size > 0 &&
    variants.some((v) => preSelectedVariantIds.has(v.id))
      ? preSelectedVariantIds
      : null;
  const isIncluded = (v: ProductVariant): boolean => scopedIds === null || scopedIds.has(v.id);
  // The primary is a representative for row-level resolve mapping - prefer the
  // first INCLUDED variant so a variant-scoped product represents a checked one.
  const primaryVariant: ProductVariant | null =
    variants.find(isIncluded) ?? variants[0] ?? null;
  const seededVariants = variants.map((v) => {
    const seeded = seedVariantRow(v, product, isIncluded(v));
    const prefill = recoveryPrefill?.get(v.id);
    return prefill ? { ...seeded, override: { overrides: prefill.overrides } } : seeded;
  });
  // The product-tier override carries what the editor shows as the shared
  // base (title, category, parameters); the first recovered variant speaks for
  // the product, since a family shares one category (#4037).
  const base = variants
    .map((v) => recoveryPrefill?.get(v.id))
    .find((entry): entry is RecoveryPrefillEntry => entry !== undefined);
  return {
    productId: product.id,
    product,
    primaryVariant,
    variants: seededVariants,
    blockers: primaryVariant ? [] : ['no-variant'],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: null,
    masterStock: null,
    masterCurrency: null,
    categoryCandidates: [],
    override: base ? recoveredBaseOverride(base, variants.length === 1) : {},
    ...(base ? { editFormValues: { parameters: base.formParameters } } : {}),
  };
}

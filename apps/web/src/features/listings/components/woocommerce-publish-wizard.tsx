/**
 * WoocommercePublishWizard
 *
 * Content-only shop-publish wizard for WooCommerce (#1044). The surrounding
 * `<Dialog>` chrome and connection selection live in `ShopPublishLauncher`;
 * this component receives the resolved `Connection` as a prop and renders
 * wizard body + footer actions directly.
 *
 * Two modes, resolved from props OR from the in-dialog picker when the
 * top-level "Publish to shop" CTA opens with no variant context at all:
 *   - **single** - one product. Optional Review step before submit. Submits
 *     via `useShopPublishMutation`, reports `{ recordId }`.
 *   - **bulk** - 2+ products, one per variant. Each product gets its own
 *     Stock + Price override row in Configure (#1414 - these are independent
 *     publish decisions, not one shared value for the batch). Submits via
 *     `useBulkShopPublishMutation`, reports `{ batchId }`.
 *
 * When entered with no `defaultVariantId(s)` (the top-level CTA), the wizard
 * runs a **selection step** first: search + checkbox multi-select collecting
 * into a persistent tray, then "Continue" locks in single vs. bulk mode based
 * on how many variants were checked. Entering with props already set
 * (row-level "Publish"/bulk actions) skips straight to Configure, unchanged.
 *
 * Category placement, attributes, and images are resolved server-side from
 * the master product at publish time (the #1042 builder), so the wizard is
 * deliberately light - only visibility, stock, and an optional price
 * override are operator-editable.
 *
 * Retry-safe: a stable `x-idempotency-key` is generated once per mount
 * (`crypto.randomUUID()`) for the single path so the server returns the same
 * record on retry. The launcher unmounts + remounts on close/re-open, which
 * mints a fresh key naturally.
 *
 * @module apps/web/src/features/listings/components
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Alert, Button, FormErrorSummary, FormField, Input, StatusBadge } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { captureDemoEvent } from '../../demo';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { isAiUiEnabled } from '../../../shared/config/ai-ui';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value';
import type { Connection } from '../../connections';
import { useInventoryAvailabilityBatchQuery } from '../../inventory';
import { useProductQuery, useProductsQuery, VariantThumbnail } from '../../products';
import type { Product, ProductVariant } from '../../products';
import { useShopPublishMutation } from '../hooks/use-shop-publish-mutation';
import { useBulkShopPublishMutation } from '../hooks/use-bulk-shop-publish-mutation';
import type {
  BulkShopPublishItemRequest,
  BulkShopPublishRequest,
  ShopPublishContent,
  ShopPublishPrice,
  ShopPublishRequest,
} from '../api/listings.types';
import {
  WOOCOMMERCE_PUBLISH_BULK_DEFAULTS,
  WOOCOMMERCE_PUBLISH_SINGLE_DEFAULTS,
  createWoocommercePublishWizardSchema,
  type WoocommercePublishWizardSubmission,
  type WoocommercePublishWizardValues,
} from './woocommerce-publish-wizard.schema';
import { describeApiError } from '../../../shared/api/describe-api-error';

interface WoocommercePublishWizardProps {
  connection: Connection;
  defaultVariantId?: string;
  defaultVariantIds?: string[];
  onCancel: () => void;
  onSubmitted: (result: { recordId?: string; batchId?: string }, connectionId: string) => void;
}

type PublishMode = 'single' | 'bulk';

const VARIANT_SEARCH_DEBOUNCE_MS = 300;
const VARIANT_PICKER_PAGE_SIZE = 10;

function variantLabel(product: Product, variant: ProductVariant): string {
  const attrs = variant.attributes ? Object.values(variant.attributes).join(' · ') : '';
  if (attrs) {
    return `${product.name} - ${attrs}`;
  }
  if (variant.sku) {
    return `${product.name} - ${variant.sku}`;
  }
  return product.name;
}

/** Ids supplied directly by props (row-level "Publish"/bulk actions). Empty
 *  when the top-level CTA opened with no variant context - the operator picks
 *  via the in-dialog selection step instead. */
function resolvePropsIds(defaultVariantId?: string, defaultVariantIds?: string[]): string[] {
  const bulkIds = (defaultVariantIds ?? []).filter(Boolean);
  if (bulkIds.length > 0) return bulkIds;
  return defaultVariantId ? [defaultVariantId] : [];
}

function modeForIds(ids: string[]): PublishMode {
  return ids.length > 1 ? 'bulk' : 'single';
}

function buildPrice(
  priceAmount: string,
  priceCurrency: string,
): ShopPublishPrice | undefined {
  if (priceAmount === '') return undefined;
  return { amount: Number(priceAmount), currency: priceCurrency };
}

function buildContent(): ShopPublishContent | undefined {
  // The #1042 builder resolves title / description / images from the master
  // product server-side; the wizard contributes none today.
  return undefined;
}

export function WoocommercePublishWizard({
  connection,
  defaultVariantId,
  defaultVariantIds,
  onCancel,
  onSubmitted,
}: WoocommercePublishWizardProps): ReactElement {
  const copy = useMessages('listings').woocommercePublishWizard;
  const plural = usePlural();
  const schema = useMemo(() => createWoocommercePublishWizardSchema(copy.validation), [copy]);
  const propsIds = useMemo(
    () => resolvePropsIds(defaultVariantId, defaultVariantIds),
    [defaultVariantId, defaultVariantIds],
  );
  // The top-level "Publish to shop" CTA opens this wizard with no variant
  // context at all (no row/product to publish from). In that case the
  // operator runs the selection step below instead of the field silently
  // rendering blank.
  const needsVariantPicker = propsIds.length === 0;

  // Multi-select tray state - only used during the selection step. Map
  // preserves insertion order, matching the tray's expected chip order.
  // Carries master price alongside the label so Configure can prefill the
  // price override field with the real current value instead of leaving it
  // blank behind a "master" placeholder (#1414 follow-up).
  const [selectedVariants, setSelectedVariants] = useState<
    Map<string, { label: string; price: number | null }>
  >(new Map());
  // null while the operator is still picking (selection step showing);
  // locked in once "Continue" is pressed, or immediately when props already
  // supplied ids.
  const [finalMode, setFinalMode] = useState<PublishMode | null>(
    needsVariantPicker ? null : modeForIds(propsIds),
  );
  const [singleVariantId, setSingleVariantId] = useState<string | null>(
    !needsVariantPicker && propsIds.length === 1 ? propsIds[0] : null,
  );
  const [singleVariantLabel, setSingleVariantLabel] = useState<string | null>(null);

  const [productSearchInput, setProductSearchInput] = useState('');
  const [productOffset, setProductOffset] = useState(0);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const debouncedProductSearch = useDebouncedValue(productSearchInput, VARIANT_SEARCH_DEBOUNCE_MS);

  const productsQuery = useProductsQuery(
    { search: debouncedProductSearch || undefined },
    { limit: VARIANT_PICKER_PAGE_SIZE, offset: productOffset },
  );
  const productDetailQuery = useProductQuery(selectedProductId ?? '');

  function toggleVariant(
    variantId: string,
    label: string,
    price: number | null,
    checked: boolean,
  ): void {
    setSelectedVariants((prev) => {
      const next = new Map(prev);
      if (checked) {
        next.set(variantId, { label, price });
      } else {
        next.delete(variantId);
      }
      return next;
    });
  }

  function removeFromTray(variantId: string): void {
    setSelectedVariants((prev) => {
      const next = new Map(prev);
      next.delete(variantId);
      return next;
    });
  }

  const singleMutation = useShopPublishMutation();
  const bulkMutation = useBulkShopPublishMutation();
  const { showToast } = useToast();
  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());

  // A demo viewer can walk the whole wizard (selection, Configure, Review
  // all stay editable); only the final publish submit is gated (#1663),
  // mirroring the visible-but-disabled pattern from ConnectionActionsPanel
  // (#1615).
  const demoMode = useDemoMode();
  const write = useWriteAccess('listings:write', demoMode);

  const [reviewing, setReviewing] = useState(false);

  // Initial defaultValues cover both non-picker entry points synchronously
  // (props ids are stable and known at mount); the picker path starts from
  // the single-mode shape as a placeholder and is fully reset once the
  // operator hits "Continue" (see handleContinue below).
  const initialDefaults: WoocommercePublishWizardValues =
    !needsVariantPicker && propsIds.length > 1
      ? {
          ...WOOCOMMERCE_PUBLISH_BULK_DEFAULTS,
          items: propsIds.map((variantId) => ({
            variantId,
            label: variantId,
            stock: '',
            priceAmount: '',
          })),
        }
      : WOOCOMMERCE_PUBLISH_SINGLE_DEFAULTS;

  const form = useForm<
    WoocommercePublishWizardValues,
    undefined,
    WoocommercePublishWizardSubmission
  >({
    defaultValues: initialDefaults,
    resolver: zodResolver(schema),
    mode: 'onBlur',
  });

  const itemsFieldArray = useFieldArray({ control: form.control, name: 'items' });

  function handleContinue(): void {
    const chosen = Array.from(selectedVariants.entries());
    if (chosen.length === 0) return;
    if (chosen.length > 1) {
      form.reset({
        ...WOOCOMMERCE_PUBLISH_BULK_DEFAULTS,
        items: chosen.map(([variantId, { label, price }]) => ({
          variantId,
          label,
          stock: '',
          priceAmount: price !== null ? String(price) : '',
        })),
      });
      setFinalMode('bulk');
    } else {
      const [[variantId, { label, price }]] = chosen;
      setSingleVariantId(variantId);
      setSingleVariantLabel(label);
      form.reset({
        ...WOOCOMMERCE_PUBLISH_SINGLE_DEFAULTS,
        priceAmount: price !== null ? String(price) : '',
      });
      setFinalMode('single');
    }
  }

  function handleVariantPick(product: Product, variant: ProductVariant, checked: boolean): void {
    const price = variant.price ?? product.price ?? null;
    toggleVariant(variant.id, variantLabel(product, variant), price, checked);
  }

  const mode = finalMode;
  const status = form.watch('status');
  const generateDescription = form.watch('generateDescription');
  const mutationError = mode === 'bulk' ? bulkMutation.error : singleMutation.error;
  const isPending = singleMutation.isPending || bulkMutation.isPending;

  const validationMessages = Object.values(form.formState.errors)
    .map((e) => (Array.isArray(e) ? undefined : e?.message))
    .filter((m): m is string => typeof m === 'string');

  const singleId = !needsVariantPicker ? propsIds[0] : singleVariantId;

  // Master stock, fetched once per row set so Configure can prefill the
  // stock field with the real current value instead of leaving it blank
  // behind a "master" placeholder (#1414 follow-up - mirrors the price
  // prefill, which comes from the picker's already-loaded Product/Variant
  // instead of a dedicated query).
  const relevantVariantIds = useMemo(() => {
    if (mode === 'bulk') return itemsFieldArray.fields.map((f) => f.variantId);
    if (mode === 'single' && singleId) return [singleId];
    return [];
  }, [mode, itemsFieldArray.fields, singleId]);
  const availabilityQuery = useInventoryAvailabilityBatchQuery(relevantVariantIds, {
    enabled: mode !== null && relevantVariantIds.length > 0,
  });
  const masterStockByVariantId = useMemo(
    () => new Map((availabilityQuery.data?.items ?? []).map((i) => [i.productVariantId, i.totalAvailable])),
    [availabilityQuery.data],
  );
  const priceByVariantId = useMemo(
    () => new Map(Array.from(selectedVariants.entries()).map(([id, v]) => [id, v.price])),
    [selectedVariants],
  );

  // Prefill stock once master availability resolves - only for fields the
  // operator hasn't already touched, so a slow/refetching query never
  // clobbers a manual edit.
  useEffect(() => {
    if (masterStockByVariantId.size === 0) return;
    if (mode === 'bulk') {
      itemsFieldArray.fields.forEach((row, index) => {
        if (form.getValues(`items.${index}.stock`) !== '') return;
        const avail = masterStockByVariantId.get(row.variantId);
        if (avail !== undefined) form.setValue(`items.${index}.stock`, String(avail));
      });
    } else if (mode === 'single' && singleId) {
      if (form.getValues('stock') !== '') return;
      const avail = masterStockByVariantId.get(singleId);
      if (avail !== undefined) form.setValue('stock', String(avail));
    }
  }, [masterStockByVariantId, mode, singleId, itemsFieldArray.fields, form]);

  function resetColumn(field: 'stock' | 'priceAmount'): void {
    itemsFieldArray.fields.forEach((row, index) => {
      if (field === 'stock') {
        const avail = masterStockByVariantId.get(row.variantId);
        form.setValue(`items.${index}.stock`, avail !== undefined ? String(avail) : '', {
          shouldDirty: true,
        });
      } else {
        const price = priceByVariantId.get(row.variantId);
        form.setValue(
          `items.${index}.priceAmount`,
          price !== undefined && price !== null ? String(price) : '',
          { shouldDirty: true },
        );
      }
    });
    showToast({
      tone: 'success',
      description:
        field === 'stock' ? copy.toast.stockReset : copy.toast.priceReset,
    });
  }

  function backToSelection(): void {
    setSingleVariantId(null);
    setSingleVariantLabel(null);
    setSelectedVariants(new Map());
    setFinalMode(null);
  }

  const submit = form.handleSubmit(async (values) => {
    const content = buildContent();

    try {
      if (mode === 'bulk') {
        const items: BulkShopPublishItemRequest[] = values.items.map((item) => {
          const price = buildPrice(item.priceAmount, values.priceCurrency);
          return {
            internalVariantId: item.variantId,
            stock: item.stock === '' ? 0 : Number(item.stock),
            ...(price ? { price } : {}),
          };
        });
        const request: BulkShopPublishRequest = {
          connectionId: connection.id,
          items,
          status: values.status,
          ...(content ? { content } : {}),
          ...(values.generateDescription && isAiUiEnabled()
            ? { generateDescription: true, descriptionTone: values.descriptionTone }
            : {}),
        };
        const result = await bulkMutation.mutateAsync({ request });
        showToast({
          tone: 'success',
          title: copy.toast.bulkStartedTitle,
          description: plural(items.length, copy.toast.bulkStartedBody, {
            shop: connection.name,
          }),
        });
        onSubmitted({ batchId: result.batchId }, connection.id);
      } else {
        const stockValue = values.stock === '' ? 0 : Number(values.stock);
        const price = buildPrice(values.priceAmount, values.priceCurrency);
        const request: ShopPublishRequest = {
          internalVariantId: singleId ?? '',
          status: values.status,
          stock: stockValue,
          ...(price ? { price } : {}),
          ...(content ? { content } : {}),
          ...(values.generateDescription && isAiUiEnabled()
            ? { generateDescription: true, descriptionTone: values.descriptionTone }
            : {}),
        };
        const result = await singleMutation.mutateAsync({
          connectionId: connection.id,
          idempotencyKey: idempotencyKeyRef.current,
          request,
        });
        showToast({
          tone: 'success',
          title: copy.toast.startedTitle,
          description: interpolate(copy.toast.startedBody, { shop: connection.name }),
        });
        onSubmitted({ recordId: result.listingCreationRecordId }, connection.id);
      }
    } catch {
      // API error surfaced via the Alert below.
    }
  });

  const visibilitySegmented = (
    <div className="segmented" role="group" aria-label={copy.visibility.label}>
      <button
        type="button"
        className={status === 'draft' ? 'segmented__opt segmented__opt--active' : 'segmented__opt'}
        aria-pressed={status === 'draft'}
        onClick={() => form.setValue('status', 'draft', { shouldDirty: true })}
      >
        <span className="segmented__dot segmented__dot--draft" aria-hidden="true" />
        {copy.visibility.draft}
      </button>
      <button
        type="button"
        className={
          status === 'published' ? 'segmented__opt segmented__opt--active' : 'segmented__opt'
        }
        aria-pressed={status === 'published'}
        onClick={() => form.setValue('status', 'published', { shouldDirty: true })}
      >
        <span className="segmented__dot segmented__dot--pub" aria-hidden="true" />
        {copy.visibility.published}
      </button>
    </div>
  );

  // ── Selection step (top-level CTA, no props ids yet) ──────────────────
  if (needsVariantPicker && mode === null) {
    const selectedList = Array.from(selectedVariants.entries());
    return (
      <div className="wizard-card">
        <FormField
          label={copy.picker.searchLabel}
          name="productSearch"
          description={copy.picker.searchDescription}
        >
          <Input
            value={productSearchInput}
            onChange={(e) => {
              setProductSearchInput(e.target.value);
              setProductOffset(0);
            }}
            placeholder={copy.picker.searchPlaceholder}
          />
        </FormField>

        <div className="shop-publish-picker">
          {productsQuery.isLoading ? (
            <p className="muted-text">{copy.picker.loadingProducts}</p>
          ) : (productsQuery.data?.items.length ?? 0) === 0 ? (
            <p className="muted-text">{copy.picker.noProducts}</p>
          ) : (
            <ul className="create-offer-variant-picker__list">
              {(productsQuery.data?.items ?? []).map((product) => {
                const isExpanded = selectedProductId === product.id;
                return (
                  <li key={product.id} className="create-offer-variant-picker__product">
                    <button
                      type="button"
                      className="create-offer-variant-picker__product-row"
                      onClick={() => setSelectedProductId(isExpanded ? null : product.id)}
                      aria-expanded={isExpanded}
                    >
                      <span className="shop-publish-picker__product-name" title={product.name}>
                        {product.name}
                      </span>
                      <span className="mono-text muted-text shop-publish-picker__code">
                        {product.sku ?? '-'}
                      </span>
                    </button>

                    {isExpanded ? (
                      <ul className="create-offer-variant-picker__variants">
                        {productDetailQuery.isLoading ? (
                          <li className="muted-text">{copy.picker.loadingVariants}</li>
                        ) : (productDetailQuery.data?.variants ?? []).length === 0 ? (
                          <li className="muted-text">{copy.picker.noVariants}</li>
                        ) : (
                          (productDetailQuery.data?.variants ?? []).map((variant) => {
                            const label = variantLabel(productDetailQuery.data ?? product, variant);
                            const checked = selectedVariants.has(variant.id);
                            return (
                              <li key={variant.id}>
                                <label className="create-offer-variant-picker__variant">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) =>
                                      handleVariantPick(
                                        productDetailQuery.data ?? product,
                                        variant,
                                        e.target.checked,
                                      )
                                    }
                                  />
                                  <VariantThumbnail
                                    name={label}
                                    src={variant.imageUrls?.[0]}
                                    size="sm"
                                    dimmed={variant.imagesFromProduct === true}
                                  />
                                  <span
                                    className="create-offer-variant-picker__variant-name shop-publish-picker__variant-name"
                                    title={label}
                                  >
                                    {label}
                                  </span>
                                  <span className="mono-text muted-text shop-publish-picker__code">
                                    {interpolate(copy.picker.variantCodes, {
                                      sku: variant.sku ?? '-',
                                      ean: variant.ean ?? '-',
                                    })}
                                  </span>
                                </label>
                              </li>
                            );
                          })
                        )}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          {(() => {
            const total = productsQuery.data?.total ?? 0;
            if (total <= VARIANT_PICKER_PAGE_SIZE) return null;
            const pageEnd = Math.min(productOffset + VARIANT_PICKER_PAGE_SIZE, total);
            return (
              <div className="create-offer-variant-picker__pagination">
                <span className="muted-text">
                  {interpolate(copy.picker.pageRange, {
                    start: productOffset + 1,
                    end: pageEnd,
                    total,
                  })}
                </span>
                <div className="create-offer-variant-picker__pagination-actions">
                  <Button
                    tone="secondary"
                    type="button"
                    aria-label={copy.picker.previousAria}
                    disabled={productOffset === 0}
                    onClick={() =>
                      setProductOffset((o) => Math.max(0, o - VARIANT_PICKER_PAGE_SIZE))
                    }
                  >
                    {copy.picker.previous}
                  </Button>
                  <Button
                    tone="secondary"
                    type="button"
                    aria-label={copy.picker.nextAria}
                    disabled={productOffset + VARIANT_PICKER_PAGE_SIZE >= total}
                    onClick={() => setProductOffset((o) => o + VARIANT_PICKER_PAGE_SIZE)}
                  >
                    {copy.picker.next}
                  </Button>
                </div>
              </div>
            );
          })()}
        </div>

        <div className="shop-publish-tray">
          <div className="shop-publish-tray__head">
            <span className="shop-publish-tray__count">
              {copy.tray.selectedLabel}{' '}
              <span className="mono-text">{selectedList.length}</span>
            </span>
            {selectedList.length > 0 ? (
              <Button
                tone="ghost"
                type="button"
                className="button--sm"
                onClick={() => setSelectedVariants(new Map())}
              >
                {copy.tray.clearAll}
              </Button>
            ) : null}
          </div>
          {selectedList.length > 0 ? (
            <div className="shop-publish-tray__chips">
              {selectedList.map(([variantId, { label }]) => (
                <span key={variantId} className="shop-publish-chip shop-publish-chip--removable">
                  <span title={label}>{label}</span>
                  <button
                    type="button"
                    aria-label={interpolate(copy.removeFromBatchAria, { name: label })}
                    onClick={() => removeFromTray(variantId)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="shop-publish-tray__empty-hint muted-text">
              {copy.tray.empty}
            </p>
          )}
        </div>

        <div className="wizard-actions">
          <div className="wizard-actions__group">
            <Button type="button" tone="ghost" onClick={onCancel}>
              {copy.actions.cancel}
            </Button>
          </div>
          <div className="wizard-actions__group">
            <Button type="button" disabled={selectedList.length === 0} onClick={handleContinue}>
              {plural(selectedList.length, copy.continueWith)}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ── Single-mode Review step ───────────────────────────────────────────
  if (mode === 'single' && reviewing) {
    const values = form.getValues();
    const priceLabel =
      values.priceAmount === ''
        ? copy.review.priceFromMaster
        : interpolate(copy.review.priceValue, {
            amount: values.priceAmount,
            currency: values.priceCurrency,
          });
    return (
      <form onSubmit={(e) => void submit(e)} noValidate className="wizard-card">
        <Button
          type="button"
          tone="ghost"
          className="button--sm wizard-card__back"
          onClick={() => setReviewing(false)}
        >
          <span aria-hidden="true">←</span> {copy.actions.back}
        </Button>
        {mutationError ? <Alert tone="error">{describeApiError(mutationError, 'listings')}</Alert> : null}
        <dl className="shop-publish-kv">
          <div className="shop-publish-kv__row">
            <dt>{copy.review.shop}</dt>
            <dd>{connection.name}</dd>
          </div>
          <div className="shop-publish-kv__row">
            <dt>{copy.review.variant}</dt>
            <dd>
              {singleVariantLabel ? <div>{singleVariantLabel}</div> : null}
              <span className="mono-text muted-text">{singleId}</span>
            </dd>
          </div>
          <div className="shop-publish-kv__row">
            <dt>{copy.visibility.label}</dt>
            <dd>
              <StatusBadge tone={values.status === 'published' ? 'success' : 'neutral'} withDot>
                {values.status === 'published' ? copy.visibility.published : copy.visibility.draft}
              </StatusBadge>
            </dd>
          </div>
          <div className="shop-publish-kv__row">
            <dt>{copy.fields.stock}</dt>
            <dd className="mono-text">{values.stock === '' ? '0' : values.stock}</dd>
          </div>
          <div className="shop-publish-kv__row">
            <dt>{copy.review.price}</dt>
            <dd className="mono-text">{priceLabel}</dd>
          </div>
        </dl>
        <div className="wizard-actions">
          <div className="wizard-actions__group">
            <Button type="button" tone="ghost" onClick={onCancel}>
              {copy.actions.cancel}
            </Button>
          </div>
          <div className="wizard-actions__group">
            <ReadOnlyLock
              active={write.demoReadOnly}
              message={demoReadOnlyActionMessage()}
              onLockedClick={() =>
                captureDemoEvent('demo_offer_create_attempted', {
                  platform: 'woocommerce',
                  mode: mode ?? 'unknown',
                })
              }
            >
              <Button type="submit" disabled={isPending || write.demoReadOnly}>
                {isPending ? copy.actions.publishing : copy.actions.confirmPublish}
              </Button>
            </ReadOnlyLock>
          </div>
        </div>
      </form>
    );
  }

  // ── Configure step (single + bulk share the field layout) ─────────────
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="wizard-card">
      {mutationError ? <Alert tone="error">{describeApiError(mutationError, 'listings')}</Alert> : null}
      {form.formState.submitCount > 0 && validationMessages.length > 0 ? (
        <FormErrorSummary errors={validationMessages} />
      ) : null}

      <div className="form-field">
        <span className="form-field__label">
          {copy.visibility.label}{' '}
          {mode === 'bulk' ? <span className="shop-publish-hint">{copy.appliesToAll}</span> : null}
        </span>
        {visibilitySegmented}
        {mode === 'single' ? (
          <p className="form-field__description">
            {copy.visibility.description}
          </p>
        ) : null}
      </div>

      {/* AI-only section, withheld until the assistant launches (#4549). */}
      {isAiUiEnabled() ? (
          <div className="form-field">
            <span className="form-field__label">
              {copy.description.label}{' '}
              {mode === 'bulk' ? <span className="shop-publish-hint">{copy.appliesToAll}</span> : null}
            </span>
            <label className="shop-publish-ai-toggle">
              <input
                type="checkbox"
                checked={generateDescription}
                onChange={(e) =>
                  form.setValue('generateDescription', e.target.checked, { shouldDirty: true })
                }
              />
              <span>{mode === 'bulk' ? copy.description.generateBulk : copy.description.generateSingle}</span>
            </label>
            <p className="form-field__description">
              {mode === 'bulk'
                ? copy.description.helpBulk
                : copy.description.helpSingle}
            </p>
            {generateDescription ? (
              <FormField label={copy.description.tone} name="descriptionTone">
                <select
                  className="input"
                  value={form.watch('descriptionTone')}
                  onChange={(e) =>
                    form.setValue('descriptionTone', e.target.value as 'concise' | 'detailed', {
                      shouldDirty: true,
                    })
                  }
                >
                  <option value="concise">{copy.description.toneConcise}</option>
                  <option value="detailed">{copy.description.toneDetailed}</option>
                </select>
              </FormField>
            ) : null}
          </div>
      ) : null}

      {/*
        Per-row AI description override lives in the publish edit modal (#1830),
        which is not merged yet. When it lands, add a per-item generateDescription
        toggle there; the payload + worker already honor a per-item explicit
        content.description (which always wins over this batch-level AI flag).
      */}

      {mode === 'bulk' ? (
        <div className="form-field">
          <span className="form-field__label">
            {copy.bulk.label}{' '}
            <span className="shop-publish-hint">
              {plural(itemsFieldArray.fields.length, copy.bulk.selected)}
            </span>{' '}
            <span className="shop-publish-hint">{copy.bulk.perProductHint}</span>
          </span>
          <div className="shop-publish-config-table">
            <div className="shop-publish-config-table__body">
              {itemsFieldArray.fields.map((field, index) => (
                <div key={field.id} className="shop-publish-config-row">
                  <div className="shop-publish-config-row__top">
                    <span className="shop-publish-config-row__name" title={field.label}>
                      {field.label}
                    </span>
                    <button
                      type="button"
                      className="shop-publish-config-row__remove"
                      aria-label={interpolate(copy.removeFromBatchAria, { name: field.label })}
                      onClick={() => itemsFieldArray.remove(index)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="shop-publish-config-row__fields">
                    <FormField
                      label={copy.fields.stock}
                      name={`items.${index}.stock`}
                      error={form.formState.errors.items?.[index]?.stock?.message}
                    >
                      <Input
                        inputMode="numeric"
                        className="input--mono"
                        placeholder={copy.fields.masterPlaceholder}
                        {...form.register(`items.${index}.stock`)}
                      />
                    </FormField>
                    <FormField
                      label={copy.fields.priceOverride}
                      name={`items.${index}.priceAmount`}
                      error={form.formState.errors.items?.[index]?.priceAmount?.message}
                    >
                      <div className="shop-publish-affix">
                        <span className="shop-publish-affix__pre mono-text">
                          {form.watch('priceCurrency')}
                        </span>
                        <Input
                          inputMode="decimal"
                          className="input--mono shop-publish-affix__input"
                          placeholder={copy.fields.masterPlaceholder}
                          {...form.register(`items.${index}.priceAmount`)}
                        />
                      </div>
                    </FormField>
                  </div>
                </div>
              ))}
            </div>
            <div className="shop-publish-config-table__foot">
              <span className="form-field__description">
                {copy.bulk.blankFallback}
              </span>
              <div className="shop-publish-config-table__foot-actions">
                <Button
                  tone="ghost"
                  type="button"
                  className="button--sm"
                  onClick={() => resetColumn('stock')}
                >
                  {copy.bulk.useMasterStock}
                </Button>
                <Button
                  tone="ghost"
                  type="button"
                  className="button--sm"
                  onClick={() => resetColumn('priceAmount')}
                >
                  {copy.bulk.useMasterPrice}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="form-field">
            <span className="form-field__label">{copy.review.variant}</span>
            <div className="shop-publish-variant-line">
              {singleVariantLabel ? <span>{singleVariantLabel}</span> : null}
              <span className="mono-text muted-text" title={singleId ?? ''}>
                {singleId}
              </span>
              {needsVariantPicker ? (
                <Button type="button" tone="ghost" className="button--sm" onClick={backToSelection}>
                  {copy.actions.change}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="shop-publish-field-row">
            <FormField label={copy.fields.stock} name="stock" error={form.formState.errors.stock?.message}>
              <Input
                inputMode="numeric"
                className="input--mono"
                placeholder={copy.fields.masterPlaceholder}
                {...form.register('stock')}
              />
            </FormField>
            <FormField
              label={
                <>
                  {copy.fields.priceOverride}{' '}
                  <span className="shop-publish-hint">{copy.fields.optional}</span>
                </>
              }
              name="priceAmount"
              error={form.formState.errors.priceAmount?.message}
            >
              <div className="shop-publish-affix">
                <span className="shop-publish-affix__pre mono-text">
                  {form.watch('priceCurrency')}
                </span>
                <Input
                  inputMode="decimal"
                  className="input--mono shop-publish-affix__input"
                  placeholder={copy.fields.fromMasterPlaceholder}
                  {...form.register('priceAmount')}
                />
              </div>
            </FormField>
          </div>
        </>
      )}

      {mode === 'bulk' ? (
        <Alert tone="info">
          {copy.bulk.independentNote}
        </Alert>
      ) : (
        <div className="shop-publish-callout">
          {interpolate(copy.singleCallout, { shop: connection.name })}
        </div>
      )}

      <div className="wizard-actions">
        <div className="wizard-actions__group">
          {needsVariantPicker ? (
            <Button type="button" tone="ghost" onClick={backToSelection}>
              <span aria-hidden="true">←</span> {copy.actions.back}
            </Button>
          ) : null}
          <Button type="button" tone="ghost" onClick={onCancel}>
            {copy.actions.cancel}
          </Button>
        </div>
        <div className="wizard-actions__group">
          {mode === 'single' ? (
            <Button
              type="button"
              tone="secondary"
              disabled={isPending || !singleId}
              onClick={() => {
                void form.trigger().then((ok) => {
                  if (ok) {
                    captureDemoEvent('demo_offer_wizard_review_reached', {
                      platform: 'woocommerce',
                    });
                    setReviewing(true);
                  }
                });
              }}
            >
              {copy.actions.review}
            </Button>
          ) : null}
          <ReadOnlyLock
            active={write.demoReadOnly}
            message={demoReadOnlyActionMessage()}
            onLockedClick={() =>
              captureDemoEvent('demo_offer_create_attempted', {
                platform: 'woocommerce',
                mode: mode ?? 'unknown',
              })
            }
          >
            <Button
              type="submit"
              disabled={
                isPending ||
                write.demoReadOnly ||
                (mode === 'bulk' ? itemsFieldArray.fields.length === 0 : !singleId)
              }
            >
              {isPending
                ? copy.actions.publishing
                : mode === 'bulk'
                  ? plural(itemsFieldArray.fields.length, copy.actions.publishBulk)
                  : copy.actions.publish}
            </Button>
          </ReadOnlyLock>
        </div>
      </div>
    </form>
  );
}

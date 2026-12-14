/**
 * Product overview (#3935, mockup "Kawa ziarnista 250 g")
 *
 * What the Overview tab of a plain product shows: a compact KPI row, the
 * bundles the product is a component of, the variants with their stock and the
 * channels they are listed on, the offers per channel, and a side rail with the
 * product's source and pictures.
 *
 * The stock correction, cost, per-variant detail and stock history are not
 * dropped: they sit one step down, behind "More", so the page reads at a glance
 * and nothing it could do before is out of reach.
 *
 * The price tile carries the VAT rate and the margin (#4561), and offers to
 * record the purchase price when it is missing, because without it there is no
 * margin to show.
 *
 * @module apps/web/src/pages/products
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';
import { ComposerSection } from '../../shared/ui/composer-section';
import { RichTextView } from '../../shared/ui';
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  StatusBadge,
  TimeDisplay,
} from '@openlinker/ui';
import type { StatusBadgeTone } from '@openlinker/ui';
import { CollapsibleList, OverflowChips, type OverflowItem } from '../../shared/ui/overflow-list';
import {
  ConnectionChip,
  readConnectionEnvironment,
  useConnectionsQuery,
} from '../../features/connections';
import type { Connection } from '../../features/connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import { useVariantListingsQueries } from '../../features/listings';
import type { OfferLifecycle } from '../../features/listings';
import { ProductUsedInBundles } from '../../features/bundles/components/product-used-in-bundles';
import {
  computeProductMargin,
  useSetVariantCostMutation,
  useVariantCostsQuery,
} from '../../features/products';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import { describeApiError } from '../../shared/api/describe-api-error';
import { ProductGallery } from '../../features/products/components/product-gallery';
import type { Product, ProductVariant } from '../../features/products';
import type { StockRowModel } from '../../features/inventory';

const LIFECYCLE_TONE: Record<OfferLifecycle, StatusBadgeTone> = {
  Active: 'success',
  Draft: 'neutral',
  Invalid: 'error',
  Ended: 'neutral',
  Unsynced: 'neutral',
};

export interface ProductOverviewProps {
  product: Product;
  variants: readonly ProductVariant[];
  stockRows: ReadonlyMap<string, StockRowModel>;
  /** To-sell quantity, `null` when OpenLinker does not know (never zero). */
  availableQuantity: number | null;
  availableSub: ReactNode;
  availableTone: 'success' | 'warning' | 'error' | 'neutral';
  stockSyncedAt: string | null;
  offerConnections: readonly Connection[];
  canCreateOffers: boolean;
  onCreateOffer: (connectionId: string) => void;
  usedInVariantIds: readonly string[];
  bundleCount: number;
  makeBundleAction: ReactNode;
  /** Stock alerts, per-variant detail, correction and history: the "More" body. */
  more: ReactNode;
  moreOpen: boolean;
  onMoreOpenChange: (open: boolean) => void;
}

export function ConnectionChips({
  connectionIds,
}: {
  connectionIds: readonly string[];
}): ReactElement {
  const connections = useConnectionsQuery();
  const platforms = usePlatforms();
  const byId = new Map((connections.data ?? []).map((c) => [c.id, c]));
  const items: OverflowItem[] = connectionIds.map((id) => {
    const connection = byId.get(id);
    return {
      key: id,
      searchText: `${connection?.name ?? ''} ${connection?.platformType ?? ''}`,
      node: (
        <ConnectionChip
          connectionId={id}
          name={connection?.name ?? null}
          loading={connections.isLoading}
          channel={{
            platformType: connection?.platformType,
            label: connection ? resolvePlatformLabel(platforms, connection.platformType) : null,
            shortLabel: connection
              ? resolvePlatformShortLabel(platforms, connection.platformType)
              : null,
            environment: readConnectionEnvironment(connection?.config),
          }}
        />
      ),
    };
  });
  return <OverflowChips className="gift-chans" items={items} />;
}

const COST_AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/;

/**
 * The line under the price: the margin when one cost covers every variant in
 * the price's currency, the "set purchase price" nudge when a single-variant
 * product has none, and nothing otherwise. Variants with different costs share
 * one price on this tile, so any single margin there would be wrong.
 */
function PriceMarginLine({
  product,
  variants,
  taxRate,
}: {
  product: Product;
  variants: readonly ProductVariant[];
  taxRate: string | null;
}): ReactElement | null {
  const copy = useMessages('products');
  const overview = copy.productDetailPage.overview;
  const format = useFormat();
  const write = useWriteAccess('products:write', useDemoMode());
  // Cost is a separate, role-gated read: when it fails the tile shows the VAT line only.
  const costs = useVariantCostsQuery(product.id);
  const mutation = useSetVariantCostMutation(product.id);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const rows = Array.isArray(costs.data) ? costs.data : undefined;
  if (rows === undefined) return null;

  const currency = product.currency ?? null;
  const recorded = rows.filter((row) => row.netUnitCost !== null);
  if (recorded.length === 0) {
    const variant = variants.length === 1 ? variants[0] : undefined;
    if (variant === undefined || !write.canWrite) return null;
    // Same default the cost drawer uses when the product carries no currency.
    const costCurrency = currency ?? 'PLN';
    const save = (): void => {
      const amount = draft.trim().replace(',', '.');
      if (!COST_AMOUNT_RE.test(amount)) {
        setInvalid(true);
        return;
      }
      setInvalid(false);
      mutation.mutate(
        { variantId: variant.id, input: { netUnitCost: amount, currency: costCurrency } },
        {
          onSuccess: () => {
            setOpen(false);
          },
        }
      );
    };
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="pm-textbtn pm-textbtn--nudge"
            title={overview.setCostTitle}
            data-testid="product-set-cost"
          >
            {overview.setCost}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start">
          <form
            className="pm-cost-pop"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <label className="pm-cost-pop__label" htmlFor="product-cost-input">
              {overview.costPopoverLabel}
            </label>
            <div className="pm-cost-pop__row">
              <Input
                id="product-cost-input"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                value={draft}
                aria-invalid={invalid ? true : undefined}
                data-testid="product-cost-input"
                onChange={(event) => {
                  setDraft(event.target.value);
                }}
              />
              <span className="pm-cost-pop__unit">{costCurrency}</span>
            </div>
            {invalid ? (
              <p className="form-field__error" role="alert">
                {copy.variantCost.form.amountError}
              </p>
            ) : null}
            {mutation.isError ? (
              <p className="form-field__error" role="alert">
                {describeApiError(mutation.error, 'products')}
              </p>
            ) : null}
            <p className="pm-cost-pop__hint">{overview.costPopoverHint}</p>
            <Button
              type="submit"
              className="button--sm"
              disabled={mutation.isPending}
              data-testid="product-cost-save"
            >
              {overview.costPopoverSave}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    );
  }

  const amounts = new Set(recorded.map((row) => Number(row.netUnitCost)));
  const costCurrencies = new Set(recorded.map((row) => row.costCurrency ?? currency));
  const [onlyAmount] = [...amounts];
  const [onlyCurrency] = [...costCurrencies];
  const oneCostForAll =
    recorded.length === variants.length && amounts.size === 1 && costCurrencies.size === 1;
  // A cost in another currency than the price cannot be taken off it without a rate.
  if (!oneCostForAll || (currency !== null && onlyCurrency !== currency)) return null;
  const margin = computeProductMargin(product.price, taxRate, onlyAmount ?? null);
  if (margin === null) return null;
  return (
    <span className="pm-kpi__s pm-kpi__margin" data-testid="product-margin">
      {overview.marginLabel}{' '}
      <b className="mono tabular">
        {format.money(margin.amount, currency ?? onlyCurrency ?? undefined)}
      </b>
      <span className="mono tabular"> · {margin.percent}%</span>
    </span>
  );
}

export function ProductOverview(props: ProductOverviewProps): ReactElement {
  const {
    product,
    variants,
    stockRows,
    availableQuantity,
    availableSub,
    stockSyncedAt,
    offerConnections,
    canCreateOffers,
    onCreateOffer,
    usedInVariantIds,
    bundleCount,
    makeBundleAction,
    more,
  } = props;
  const copy = useMessages('products').productDetailPage;
  const view = useMessages('bundles').view;
  const sourceCopy = useMessages('products').productSourceSection;
  const format = useFormat();
  const plural = usePlural();
  const { moreOpen, onMoreOpenChange } = props;
  const [descriptionOpen, setDescriptionOpen] = useState(false);

  // One read per variant: the listings API filters by the variant it maps.
  const { byVariant: listingsByVariant, loaded: listingsLoaded } = useVariantListingsQueries(
    variants.map((variant) => variant.id)
  );
  const allListings = [...listingsByVariant.values()].flat();
  const offerRows = offerConnections.map((connection) => ({
    connection,
    listings: allListings.filter((l) => l.connectionId === connection.id),
  }));
  const missing = offerRows
    .filter((row) => row.listings.length === 0)
    .map((row) => row.connection.name);
  const currency = product.currency ?? undefined;
  const sourceMapping = product.externalIds?.[0];
  const taxRate = product.taxRate ?? variants[0]?.taxRate ?? null;
  const images = product.images ?? [];

  return (
    <div className="pm-grid" data-testid="product-overview">
      <div className="pm-col">
        <ComposerSection
          title={copy.kpis.title}
          aside={
            stockSyncedAt ? (
              <>
                {copy.variants.stockSynced} <TimeDisplay iso={stockSyncedAt} />
              </>
            ) : undefined
          }
          riseIndex={2}
        >
          <div className="pm-kpis" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>
            <div className="pm-kpi" data-tone={props.availableTone}>
              <span className="pm-kpi__l">{copy.kpis.available}</span>
              <span className="pm-kpi__n mono tabular" data-testid="stock-summary-atp">
                {availableQuantity === null ? '—' : format.number(availableQuantity)}{' '}
                <small>{view.unit}</small>
              </span>
              <span className="pm-kpi__s">{availableSub}</span>
            </div>
            <div className="pm-kpi">
              <span className="pm-kpi__l">{copy.kpis.price}</span>
              <span className="pm-kpi__n mono tabular">
                {product.price === null ? '—' : format.money(product.price, currency)}
              </span>
              <span className="pm-kpi__s">
                {taxRate
                  ? interpolate(copy.overview.vatSub, { rate: taxRate })
                  : copy.overview.noVatRate}
              </span>
              <PriceMarginLine product={product} variants={variants} taxRate={taxRate} />
            </div>
            <div className="pm-kpi">
              <span className="pm-kpi__l">{copy.kpis.listings}</span>
              <span className="pm-kpi__n mono tabular">{format.number(allListings.length)}</span>
              <span className="pm-kpi__s">
                {listingsLoaded && missing.length > 0
                  ? interpolate(copy.overview.missingOn, { list: missing.join(', ') })
                  : ''}
              </span>
            </div>
            <div className="pm-kpi">
              <span className="pm-kpi__l">{view.inBundles}</span>
              <span className="pm-kpi__n mono tabular">{format.number(bundleCount)}</span>
              {makeBundleAction ? <span className="pm-kpi__action">{makeBundleAction}</span> : null}
            </div>
          </div>
        </ComposerSection>

        {bundleCount > 0 ? <ProductUsedInBundles card variantIds={usedInVariantIds} /> : null}

        <ComposerSection
          title={
            variants.length > 1
              ? interpolate(copy.variants.headingWithCount, { n: format.number(variants.length) })
              : copy.variants.heading
          }
          aside={plural(variants.length, copy.hero.variantCount, {
            n: format.number(variants.length),
          })}
          riseIndex={4}
          data-testid="variant-table-section"
        >
          {variants.length === 0 ? (
            <p className="text-muted">{copy.variants.empty}</p>
          ) : (
            <table className="data-table" style={{ minWidth: 0 }}>
              <thead>
                <tr>
                  <th>{copy.overview.variantCol}</th>
                  <th>{copy.overview.stockCol}</th>
                  <th>{copy.overview.reservedCol}</th>
                  <th>{copy.overview.listedOnCol}</th>
                </tr>
              </thead>
              <tbody>
                {variants.map((variant) => {
                  const row = stockRows.get(variant.id);
                  const known = row !== undefined && (row.state === 'ok' || row.state === 'staled');
                  const label =
                    variants.length === 1
                      ? copy.overview.defaultVariant
                      : Object.values(variant.attributes ?? {}).join(' / ') ||
                        variant.sku ||
                        variant.id;
                  const channelIds = [
                    ...new Set(
                      (listingsByVariant.get(variant.id) ?? []).map((l) => l.connectionId)
                    ),
                  ];
                  return (
                    <tr key={variant.id}>
                      <td>
                        {label}
                        {variant.sku ? <span className="cx-sub mono"> {variant.sku}</span> : null}
                      </td>
                      <td className="mono tabular">
                        {row === undefined || !known ? '—' : format.number(row.masterAvailable)}
                      </td>
                      <td className="mono tabular">
                        {row === undefined || !known ? '—' : format.number(row.masterReserved)}
                      </td>
                      <td>
                        {channelIds.length > 0 ? (
                          <ConnectionChips connectionIds={channelIds} />
                        ) : (
                          <span className="cx-sub">{view.notListed}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </ComposerSection>

        <ComposerSection
          title={copy.kpis.listings}
          aside={plural(allListings.length, copy.hero.listingCount, {
            n: format.number(allListings.length),
          })}
          riseIndex={5}
          data-testid="product-offers"
        >
          <CollapsibleList
            title={copy.overview.offersAccordionTitle}
            alwaysSearchable
            itemsClassName="cx-offers"
            items={offerRows.map(({ connection, listings }): OverflowItem => {
              const listing = listings[0];
              return {
                key: connection.id,
                searchText: `${connection.name} ${connection.platformType}`,
                node: (
                <>
                  <span>
                    <ConnectionChips connectionIds={[connection.id]} />
                  </span>
                  {listing ? (
                    <>
                      <span>
                        <StatusBadge
                          compact
                          withDot
                          tone={LIFECYCLE_TONE[listing.channelStatus?.lifecycle ?? 'Unsynced']}
                        >
                          {view.status[listing.channelStatus?.lifecycle ?? 'Unsynced']}
                        </StatusBadge>
                      </span>
                      <span className="mono tabular">
                        {listing.commercial?.availableQuantity != null
                          ? interpolate(view.offerQty, { n: listing.commercial.availableQuantity })
                          : ''}
                        {listing.commercial?.price
                          ? ` · ${format.money(Number(listing.commercial.price), listing.commercial.currency ?? currency)}`
                          : ''}
                      </span>
                      <Link
                        className="button button--ghost button--sm"
                        to={`/listings?search=${encodeURIComponent(listing.externalId)}`}
                      >
                        {view.open}
                      </Link>
                    </>
                  ) : (
                    <>
                      <span className="cx-sub">{view.notListed}</span>
                      <span />
                      {canCreateOffers ? (
                        <button
                          type="button"
                          className="button button--secondary button--sm"
                          onClick={() => {
                            onCreateOffer(connection.id);
                          }}
                        >
                          {view.listHere}
                        </button>
                      ) : (
                        <span />
                      )}
                    </>
                  )}
                </>
                ),
              };
            })}
          />
        </ComposerSection>

        {product.features && product.features.length > 0 ? (
          <ComposerSection title={copy.attributes} riseIndex={6}>
            <div className="attr-chips">
              {product.features.map((feature) => (
                <span className="attr-chip" key={`${feature.name}:${feature.value}`}>
                  <b>{feature.name}</b>
                  {feature.value}
                </span>
              ))}
            </div>
          </ComposerSection>
        ) : null}

        <div className="pm-disc pm-rise" style={{ ['--rise-i' as string]: 7 }}>
          <button
            type="button"
            className="pm-disc__btn"
            aria-expanded={moreOpen}
            data-testid="product-more-toggle"
            onClick={() => {
              onMoreOpenChange(!moreOpen);
            }}
          >
            <span className="pm-disc__caret" aria-hidden="true" />
            <span>{copy.overview.moreTitle}</span>
            <span className="pm-disc__sum">{copy.overview.moreSummary}</span>
          </button>
          <div className={`pm-disc__body${moreOpen ? ' is-open' : ''}`}>
            <div>
              <div className="pm-disc__inner pm-more">{more}</div>
            </div>
          </div>
        </div>
      </div>

      <aside className="pm-col pm-rail">
        <ComposerSection
          title={copy.overview.photos}
          aside={
            images.length > 0
              ? plural(images.length, copy.overview.photoCount, { n: format.number(images.length) })
              : undefined
          }
          riseIndex={3}
        >
          <ProductGallery images={images} name={product.name} productId={product.id} />
        </ComposerSection>
        {product.description ? (
          <ComposerSection
            title={copy.description.title}
            aside={copy.description.readOnlyBadge}
            riseIndex={4}
          >
            <div className={descriptionOpen ? 'pm-desc' : 'pm-desc pm-desc--clamp'}>
              <RichTextView
                html={product.description}
                className="description-block"
                emptyLabel={copy.description.empty}
              />
            </div>
            <button
              type="button"
              className="pm-textbtn"
              aria-expanded={descriptionOpen}
              onClick={() => {
                setDescriptionOpen((isOpen) => !isOpen);
              }}
            >
              {descriptionOpen
                ? copy.overview.collapseDescription
                : copy.overview.showFullDescription}
            </button>
          </ComposerSection>
        ) : null}
        <ComposerSection title={copy.source} riseIndex={5}>
          <table className="pm-kv" data-testid="product-source-table">
            <tbody>
              <tr>
                <th scope="row">{copy.overview.sourceConnection}</th>
                <td>
                  {sourceMapping ? (
                    <span className="pm-kv__conn">
                      <ConnectionChips connectionIds={[sourceMapping.connectionId]} />
                      <StatusBadge tone="neutral" compact>
                        {sourceCopy.masterTag}
                      </StatusBadge>
                    </span>
                  ) : (
                    <span className="text-muted">{copy.overview.noSource}</span>
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row">{copy.overview.sourceExternalId}</th>
                <td className="mono tabular">{sourceMapping?.externalId ?? '—'}</td>
              </tr>
              <tr>
                <th scope="row">{copy.hero.category}</th>
                <td>
                  {product.categoryBreadcrumb && product.categoryBreadcrumb.length > 0
                    ? product.categoryBreadcrumb.map((n) => n.name).join(' › ')
                    : '—'}
                </td>
              </tr>
              <tr>
                <th scope="row">{copy.hero.created}</th>
                <td>
                  <TimeDisplay iso={product.createdAt} />
                </td>
              </tr>
              <tr>
                <th scope="row">{copy.overview.lastSync}</th>
                <td>
                  <TimeDisplay iso={product.updatedAt} />
                </td>
              </tr>
              <tr>
                <th scope="row">{copy.overview.productId}</th>
                <td>
                  <code className="mono-text" title={product.id}>
                    {product.id}
                  </code>
                </td>
              </tr>
            </tbody>
          </table>
        </ComposerSection>
      </aside>
    </div>
  );
}

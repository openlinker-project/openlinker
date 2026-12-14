/**
 * Product peek body (#4560)
 *
 * The photo beside the four facts an operator opens a product for - what can
 * be sold, the main shop's own count, the VAT rate and the margin - then
 * sections that all read the same way: a heading, a count and hairline rows.
 * No boxes inside the panel and no table header rows. Offers appear once, with
 * their live status and a refresh; the numbers are the ones the list shows.
 * Mounted only while the peek shows the product, so its queries fire lazily.
 *
 * @module apps/web/src/pages/products
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge, TimeDisplay } from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';
import { useProductQuery } from '../../features/products/hooks/use-product-query';
import { useInventoryQuery } from '../../features/inventory/hooks/use-inventory-query';
import {
  computeProductMargin,
  deriveStockStatus,
  STOCK_STATUS_BADGE_TONE,
  STOCK_STATUS_LABEL,
  useVariantCostsQuery,
  type Product,
} from '../../features/products';
import type { ProductVariant } from '../../features/products/api/products.types';
import { ProductGallery } from '../../features/products/components/product-gallery';
import { useOfferPublicationStatusQuery } from '../../features/listings/hooks/use-offer-publication-status-query';
import { OfferPublicationStatusBadge } from '../../features/listings/components/offer-publication-status-badge';
import { useRefreshOfferPublicationStatusMutation } from '../../features/listings/hooks/use-refresh-offer-publication-status-mutation';
import { BundleComposition, useBundleUsedInManyQuery } from '../../features/bundles';
import {
  ConnectionChip,
  toConnectionChipChannel,
  useConnectionsQuery,
  type Connection,
} from '../../features/connections';

/** Past this many variants the section shows a prefix and a toggle. */
const VARIANT_LIMIT = 6;

function PeekSection({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="product-peek-section">
      <header className="product-peek-section__head">
        <h3>{title}</h3>
        {count !== undefined ? <span className="product-peek-section__count tabular">{count}</span> : null}
      </header>
      {children}
    </section>
  );
}

export function ProductPeekBody({ product }: { product: Product }): ReactElement {
  const copy = useMessages('products').productsListPage.peek;
  const listingsCopy = useMessages('listings').offerPublicationStatusPanel;
  const format = useFormat();
  const platforms = usePlatforms();
  const productQuery = useProductQuery(product.id);
  const inventoryQuery = useInventoryQuery({ productId: product.id });
  const costsQuery = useVariantCostsQuery(product.id);
  const offersQuery = useOfferPublicationStatusQuery(product.id);
  const connectionsQuery = useConnectionsQuery();
  const [showAllVariants, setShowAllVariants] = useState(false);

  const variants: ProductVariant[] = productQuery.data?.variants ?? [];
  const usedInQuery = useBundleUsedInManyQuery(variants.map((v) => v.id));
  const stockItems = inventoryQuery.data?.items ?? [];
  const available = stockItems.reduce((n, i) => n + (i.availableQuantity ?? 0), 0);
  const reserved = stockItems.reduce((n, i) => n + (i.reservedQuantity ?? 0), 0);
  const stockByVariant = new Map(
    stockItems.filter((i) => i.productVariantId !== null).map((i) => [i.productVariantId as string, i]),
  );
  // The list's numbers: what can be sold (ATP, `null` = unknown) and the main shop's own count.
  const sellable = product.availableToPromise === undefined ? available : product.availableToPromise;
  const masterCount = product.totalAvailable ?? available + reserved;
  const held = sellable !== null ? masterCount - sellable : 0;
  const stockStatus = deriveStockStatus(sellable ?? 0);

  const taxRate = product.taxRate ?? variants[0]?.taxRate ?? null;
  const currency = product.currency ?? undefined;
  // Like the product page: a margin only when every variant carries one cost in the price currency.
  const recorded = (costsQuery.data ?? []).filter((row) => row.netUnitCost !== null);
  const amounts = new Set(recorded.map((row) => Number(row.netUnitCost)));
  const costCurrencies = new Set(recorded.map((row) => row.costCurrency ?? product.currency));
  const oneCost =
    variants.length > 0 &&
    recorded.length === variants.length &&
    amounts.size === 1 &&
    costCurrencies.size === 1 &&
    (product.currency === null || [...costCurrencies][0] === product.currency);
  const margin = oneCost ? computeProductMargin(product.price, taxRate, [...amounts][0] ?? null) : null;

  const connectionOf = (id: string): Connection | undefined => (connectionsQuery.data ?? []).find((c) => c.id === id);
  const refresh = useRefreshOfferPublicationStatusMutation(product.id);
  const offers = offersQuery.data ?? [];
  const bundles = usedInQuery.data ?? [];
  const multiVariant = variants.length > 1;
  const shownVariants = showAllVariants ? variants : variants.slice(0, VARIANT_LIMIT);

  return (
    <div className="product-peek">
      <div className="product-peek-summary">
        <div className="product-peek-summary__photo">
          <ProductGallery images={product.images ?? []} name={product.name} productId={product.id} />
        </div>
        <dl className="product-peek-facts">
          <div>
            <dt>{copy.available}</dt>
            <dd>
              {sellable === null ? (
                <span className="product-peek-muted">{copy.stockUnknown}</span>
              ) : (
                <>
                  <span className="product-peek-big tabular">{format.number(sellable)}</span> {copy.unit}
                  <StatusBadge tone={STOCK_STATUS_BADGE_TONE[stockStatus]} withDot compact>
                    {STOCK_STATUS_LABEL[stockStatus]}
                  </StatusBadge>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt>{copy.masterStock}</dt>
            <dd className="tabular">
              {format.number(masterCount)} {copy.unit}
              {held > 0 ? (
                <span className="product-peek-muted">{interpolate(copy.heldInOrders, { n: format.number(held) })}</span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>{copy.taxRate}</dt>
            <dd className="tabular">
              {taxRate !== null ? (
                `${taxRate}${Number.isFinite(Number(taxRate)) ? '%' : ''}`
              ) : (
                <span className="product-peek-warn">{copy.taxMissing}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>{copy.margin}</dt>
            <dd className="tabular">
              {margin !== null ? (
                <>
                  {format.money(margin.amount, currency)}{' '}
                  <span className="product-peek-muted">({margin.percent}%)</span>
                </>
              ) : (
                <Link className="product-peek-link" to={`/products/${product.id}`}>
                  {copy.setCost}
                </Link>
              )}
            </dd>
          </div>
        </dl>
      </div>

      {product.bundle ? (
        <PeekSection title={copy.bundleComposition}>
          <BundleComposition variantId={product.bundle.variantId} testId={`peek-composition-${product.id}`} />
        </PeekSection>
      ) : (
        <PeekSection title={copy.variants} count={variants.length}>
          <ul className="product-peek-list">
            {shownVariants.map((variant) => {
              const stock = stockByVariant.get(variant.id);
              const qty = stock?.availableQuantity ?? 0;
              const attrs =
                variant.attributes && Object.keys(variant.attributes).length > 0
                  ? Object.entries(variant.attributes)
                      .map(([key, value]: [string, string]) => `${key}: ${value}`)
                      .join(', ')
                  : null;
              return (
                <li key={variant.id} className="product-peek-row">
                  <span className="product-peek-row__main">
                    <span className="product-peek-row__title">{attrs ?? variant.sku ?? variant.id}</span>
                    <span className="product-peek-row__sub mono-text">
                      {[attrs ? variant.sku : null, variant.ean ? interpolate(copy.ean, { ean: variant.ean }) : null]
                        .filter(Boolean)
                        .join('   ')}
                    </span>
                  </span>
                  <span className="product-peek-row__end">
                    {variant.isStale ? (
                      <StatusBadge tone="error" withDot compact>
                        {copy.variantDeleted}
                      </StatusBadge>
                    ) : (
                      <span className={`product-peek-qty product-peek-qty--${deriveStockStatus(qty)}`}>
                        <b className="tabular">{format.number(qty)}</b> {copy.unit}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {variants.length > VARIANT_LIMIT ? (
            <button
              type="button"
              className="product-peek-more"
              onClick={() => {
                setShowAllVariants((v) => !v);
              }}
            >
              {showAllVariants
                ? copy.showFewerVariants
                : interpolate(copy.showAllVariants, { n: format.number(variants.length) })}
            </button>
          ) : null}
        </PeekSection>
      )}

      {bundles.length > 0 ? (
        <PeekSection title={copy.inBundles} count={bundles.length}>
          <ul className="product-peek-list">
            {bundles.map((entry) => (
              <li key={`${entry.bundleVariantId}:${entry.componentVariantId ?? ''}`} className="product-peek-row">
                <span className="product-peek-row__main">
                  <Link
                    className="product-peek-row__title product-peek-row__link"
                    to={`/products/bundles/${entry.bundleVariantId}`}
                  >
                    {entry.bundle.name ?? entry.bundle.sku ?? entry.bundleVariantId}
                  </Link>
                  <span className="product-peek-row__sub mono-text">{entry.bundle.sku ?? ''}</span>
                </span>
                <span className="product-peek-row__end">
                  <span className="product-peek-muted tabular">
                    {interpolate(copy.inBundleQuantity, { n: format.number(entry.quantity) })}
                  </span>
                  {entry.bundle.price !== null ? (
                    <span className="tabular">{format.money(entry.bundle.price, entry.bundle.currency ?? undefined)}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </PeekSection>
      ) : null}

      <PeekSection title={copy.offers} count={offersQuery.isLoading ? undefined : offers.length}>
        {offersQuery.isLoading ? (
          <p className="product-peek-empty">{copy.offersLoading}</p>
        ) : offers.length === 0 ? (
          <p className="product-peek-empty">{copy.offersEmpty}</p>
        ) : (
          <ul className="product-peek-list">
            {offers.map((offer) => {
              const pending = refresh.isPending && refresh.variables?.externalOfferId === offer.externalOfferId;
              const variant = multiVariant ? variants.find((v) => v.id === offer.internalVariantId) : undefined;
              const connection = connectionOf(offer.connectionId);
              return (
                <li key={`${offer.connectionId}:${offer.externalOfferId}`} className="product-peek-row product-peek-row--offer">
                  <span className="product-peek-row__main">
                    <span className="product-peek-row__title">
                      <ConnectionChip
                        connectionId={offer.connectionId}
                        name={connection?.name ?? null}
                        loading={connectionsQuery.isLoading}
                        channel={
                          toConnectionChipChannel(connection, platforms) ?? {
                            platformType: '',
                            label: '',
                            shortLabel: '',
                          }
                        }
                      />
                    </span>
                    <span className="product-peek-row__sub mono-text">
                      {offer.externalOfferId}
                      {variant?.sku ? `   ${variant.sku}` : ''}
                    </span>
                  </span>
                  <span className="product-peek-row__end">
                    <OfferPublicationStatusBadge status={offer.publicationStatus} compact />
                    <span className="product-peek-muted product-peek-when">
                      {offer.lastStatusSyncedAt === null ? (
                        listingsCopy.neverSynced
                      ) : (
                        <TimeDisplay iso={offer.lastStatusSyncedAt} format="relative" />
                      )}
                    </span>
                    <button
                      type="button"
                      className="product-peek-link"
                      disabled={refresh.isPending}
                      onClick={() => {
                        refresh.mutate(offer);
                      }}
                    >
                      {pending
                        ? listingsCopy.refreshing
                        : offer.publicationStatus === null
                          ? listingsCopy.checkStatus
                          : listingsCopy.refresh}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </PeekSection>

      <PeekSection title={copy.identifiers}>
        <dl className="product-peek-kv">
          <div>
            <dt>{copy.productId}</dt>
            <dd className="mono-text">{product.id}</dd>
          </div>
          {product.externalIds?.[0] ? (
            <div>
              <dt>{copy.externalId}</dt>
              <dd className="mono-text">{product.externalIds[0].externalId}</dd>
            </div>
          ) : null}
          {product.createdAt ? (
            <div>
              <dt>{copy.createdAt}</dt>
              <dd>
                <TimeDisplay iso={product.createdAt} format="datetime" />
              </dd>
            </div>
          ) : null}
          {product.updatedAt ? (
            <div>
              <dt>{copy.syncedAt}</dt>
              <dd>
                <TimeDisplay iso={product.updatedAt} format="datetime" />
              </dd>
            </div>
          ) : null}
        </dl>
      </PeekSection>
    </div>
  );
}

/**
 * ProductPeek (#4027)
 *
 * What a products row opens (row click, the arrow column or a card): the shared
 * `PeekPanel` with the product name linking to its page, the SKU, origin and
 * variant count, the gross price, then Open product / Edit content / + Publish
 * and the peek body (#4560): the photo with the stock, VAT and margin facts and
 * the variants, bundles, offers and identifiers sections. ↑ ↓ / j k walk the rows.
 *
 * The page builds the cells (the same renderers the table uses), so the peek
 * and the row can never disagree about a product.
 *
 * @module apps/web/src/pages/products
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { renderRich, useMessages } from '../../shared/i18n';
import { PeekPanel } from '../../shared/ui/peek-panel';
import { productImagePath, VariantThumbnail, type Product } from '../../features/products';
import { ProductPeekBody } from './product-peek-body';

export interface ProductPeekView {
  product: Product;
  /** The origin connection chip, or null when the product has none. */
  source: ReactNode;
  /** "3 variants"; null for a simple product. */
  variants: string | null;
  price: ReactNode;
  /** Present only when the operator may publish and the product has no offer yet. */
  onPublish?: () => void;
}

export interface ProductPeekProps {
  view: ProductPeekView | null;
  position: number;
  count: number;
  onNavigate: (step: -1 | 1) => void;
  onOpenChange: (open: boolean) => void;
  /** Opens the panel before the view exists; defaults to `view !== null`. */
  open?: boolean;
  /** The body while `view` is null and the panel is open (loading, an error). */
  placeholder?: ReactNode;
  /** Opened on top of another peek; see `PeekPanel.stacked`. */
  stacked?: boolean;
}

export function ProductPeek({
  view,
  position,
  count,
  onNavigate,
  onOpenChange,
  open,
  placeholder,
  stacked,
}: ProductPeekProps): ReactElement {
  const page = useMessages('products').productsListPage;
  const copy = page.peek;
  const product = view?.product;
  return (
    <PeekPanel
      open={open ?? view !== null}
      stacked={stacked}
      onOpenChange={onOpenChange}
      position={position}
      count={count}
      onNavigate={onNavigate}
      bodyKey={product?.id}
      description={copy.description}
      title={
        product ? (
          <span className="peek-panel__ref product-peek__id">
            <VariantThumbnail
              src={productImagePath(product)}
              name={product.name}
              size="sm"
            />
            <Link className="peek-panel__title-link" to={`/products/${product.id}`}>
              {product.name}
              <span className="peek-panel__title-arrow" aria-hidden="true">
                ↗
              </span>
            </Link>
          </span>
        ) : (
          copy.kicker
        )
      }
      meta={
        view && product ? (
          <span className="peek-panel__meta">
            {product.sku ? (
              <span>
                {renderRich(
                  page.row.sku,
                  { value: (text: string) => <span className="mono-text">{text}</span> },
                  { sku: product.sku },
                )}
              </span>
            ) : null}
            {view.source}
            {view.variants ? <span>{view.variants}</span> : null}
          </span>
        ) : null
      }
      headerAside={
        view ? (
          <>
            <span className="peek-panel__total tabular">{view.price}</span>
            {view.product.price !== null ? <span className="product-peek-gross">{copy.grossPrice}</span> : null}
          </>
        ) : null
      }
    >
      {view && product ? (
        <>
          <div className="peek-panel__actions">
            <Link className="button button--primary button--sm" to={`/products/${product.id}`}>
              {copy.openProduct}
            </Link>
            <Link className="button button--secondary button--sm" to={`/products/${product.id}?view=content`}>
              {copy.editContent}
            </Link>
            {view.onPublish ? (
              <button type="button" className="button button--secondary button--sm" onClick={view.onPublish}>
                {page.row.publish}
              </button>
            ) : null}
          </div>
          <ProductPeekBody product={product} />
        </>
      ) : (
        (placeholder ?? null)
      )}
    </PeekPanel>
  );
}


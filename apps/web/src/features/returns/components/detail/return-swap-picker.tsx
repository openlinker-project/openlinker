/**
 * "Wymiana na" (#4624 E5, mockup rma-v2 SwapTo): what the buyer gets instead
 * of the money - any catalogue product, by name, SKU or EAN, with a quantity.
 * A product with several variants asks which one.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useEffect, useState, type ReactElement } from 'react';
import { Input } from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { formatAmount } from '../../../../shared/format/format-amount';
import { interpolate, useMessages } from '../../../../shared/i18n';

export interface SwapItem {
  variantId: string;
  name: string;
  price: number;
  qty: number;
}

/** The stepper glyph, a typographic minus rather than a hyphen. */
const MINUS = '\u2212';

interface Hit {
  productId: string;
  name: string;
  price: number | null;
}

interface VariantChoice {
  variantId: string;
  label: string;
  price: number;
}

export function ReturnSwapPicker({
  items,
  setItems,
  currency,
  shopId,
}: {
  items: SwapItem[];
  setItems: (next: SwapItem[]) => void;
  currency: string;
  /** Only products this shop knows can go on its order. */
  shopId: string;
}): ReactElement {
  const copy = useMessages('returns').swap;
  const api = useApiClient();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [choices, setChoices] = useState<{ name: string; variants: VariantChoice[] } | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void api.products
        .listRows({ search: term, connectionId: shopId }, { limit: 6, offset: 0 })
        .then((page) => {
          if (live) setHits(page.items.map((p) => ({ productId: p.id, name: p.name, price: p.price })));
        })
        .catch(() => live && setHits([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, q, shopId]);

  const add = (item: SwapItem): void => {
    setItems(items.some((i) => i.variantId === item.variantId) ? items : [...items, item]);
    setQ('');
    setHits([]);
    setChoices(null);
  };

  const pick = async (hit: Hit): Promise<void> => {
    const product = await api.products.getById(hit.productId);
    const variants = (product.variants ?? [])
      .map((v) => ({
        variantId: v.id,
        label: Object.values(v.attributes ?? {}).join(', ') || v.sku || product.name,
        price: v.price ?? product.price ?? null,
      }))
      .filter((v): v is VariantChoice => v.price !== null);
    if (variants.length === 1) {
      add({ variantId: variants[0].variantId, name: product.name, price: variants[0].price, qty: 1 });
    } else {
      setChoices({ name: product.name, variants });
      setHits([]);
    }
  };

  const setQty = (variantId: string, qty: number): void =>
    setItems(items.map((i) => (i.variantId === variantId ? { ...i, qty: Math.max(1, qty) } : i)));

  return (
    <div className="rv-swap">
      <span className="rv-swap__label">{copy.label}</span>
      {items.length > 0 ? (
        <ul className="rv-swap__list">
          {items.map((i) => (
            <li key={i.variantId}>
              <span className="rv-swap__name">
                <b>{i.name}</b>
                <small>{formatAmount(i.price, currency)}</small>
              </span>
              <span className="rv-stepper">
                <button type="button" aria-label={copy.less} disabled={i.qty <= 1} onClick={() => setQty(i.variantId, i.qty - 1)}>
                  {MINUS}
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  aria-label={interpolate(copy.qty, { name: i.name })}
                  value={i.qty}
                  onChange={(e) => setQty(i.variantId, Number(e.target.value) || 1)}
                />
                <button type="button" aria-label={copy.more} onClick={() => setQty(i.variantId, i.qty + 1)}>
                  +
                </button>
              </span>
              <button type="button" className="rv-link rv-link--quiet" onClick={() => setItems(items.filter((x) => x.variantId !== i.variantId))}>
                {copy.remove}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {choices ? (
        <div className="rv-swap__add">
          <span className="rv-swap__label">{interpolate(copy.whichVariant, { name: choices.name })}</span>
          <ul className="rv-swap__hits rv-swap__hits--inline" role="listbox" aria-label={copy.variants}>
            {choices.variants.map((v) => (
              <li key={v.variantId}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => add({ variantId: v.variantId, name: `${choices.name}, ${v.label}`, price: v.price, qty: 1 })}
                >
                  <b>{v.label}</b>
                  <span className="rv-muted">{formatAmount(v.price, currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rv-swap__add">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={copy.search} aria-label={copy.searchLabel} />
          {hits.length > 0 ? (
            <ul className="rv-swap__hits" role="listbox" aria-label={copy.products}>
              {hits.map((h) => (
                <li key={h.productId}>
                  <button type="button" role="option" aria-selected={false} onClick={() => void pick(h)}>
                    <b>{h.name}</b>
                    {h.price !== null ? <span className="rv-muted">{formatAmount(h.price, currency)}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * Product stock number (UI cleanup)
 *
 * The products list's stock cell: the number alone, coloured by the same rule
 * the "Low stock" / "Out of stock" views filter on (`deriveStockStatus`,
 * threshold `DEFAULT_LOW_STOCK_THRESHOLD`, which mirrors the backend's
 * `LOW_STOCK_THRESHOLD`). The hover card says what the colour means, and
 * carries what the row used to spell out beside it: the master system's own
 * count (#4526) and the reserved units.
 *
 * @module apps/web/src/pages/products
 */
import type { ReactElement } from 'react';
import { PopoverOnHover } from '@openlinker/ui';
import {
  deriveStockStatus,
  DEFAULT_LOW_STOCK_THRESHOLD,
  STOCK_STATUS_LABEL,
  type StockStatus,
} from '../../features/products';
import { interpolate, useFormat, useMessages } from '../../shared/i18n';

type StockTone = 'ok' | 'low' | 'zero';

const TONE_BY_STATUS: Record<StockStatus, StockTone> = {
  'in-stock': 'ok',
  'low-stock': 'low',
  'out-of-stock': 'zero',
  oversold: 'zero',
};

/** Sample numbers for the colour legend: one in stock, one at the threshold, none. */
const LEGEND_SAMPLES: Record<StockTone, number> = {
  ok: DEFAULT_LOW_STOCK_THRESHOLD * 2 + 2,
  low: DEFAULT_LOW_STOCK_THRESHOLD,
  zero: 0,
};

export interface ProductStockNumberProps {
  readonly quantity: number;
  /**
   * What `quantity` counts. `toSell` is available-to-promise (after reservations
   * and the safety buffer); `onHand` is the physical count, which is what "On
   * hand" means everywhere else (`inventory.json`).
   */
  readonly basis?: 'toSell' | 'onHand';
  /** The master system's own count, shown only when it differs from `quantity`. */
  readonly master?: number;
  readonly reserved?: number;
}

export function ProductStockNumber({
  quantity,
  basis = 'onHand',
  master,
  reserved,
}: ProductStockNumberProps): ReactElement {
  const copy = useMessages('products').productsListPage.stock;
  const format = useFormat();
  const status = deriveStockStatus(quantity);
  const tone = TONE_BY_STATUS[status];
  const title = STOCK_STATUS_LABEL[status];
  const units = (n: number): string => interpolate(copy.units, { n: format.number(n) });
  const legend: { tone: StockTone; text: string }[] = [
    { tone: 'ok', text: copy.legendOk },
    { tone: 'low', text: copy.legendLow },
    { tone: 'zero', text: copy.legendZero },
  ];
  const label = interpolate(copy.numberAria, { n: format.number(quantity), status: title });
  return (
    <PopoverOnHover
      title={title}
      ariaLabel={label}
      width={280}
      align="end"
      trigger={(props) => (
        <button
          type="button"
          className={`products-stock-num products-stock-num--${tone} mono tabular`}
          aria-label={label}
          data-tone={tone}
          {...props}
        >
          {format.number(quantity)}
        </button>
      )}
    >
      <div className="products-stock-pop">
        <div className="products-stock-pop__row">
          <span>{basis === 'toSell' ? copy.toSell : copy.onHand}</span>
          <strong>{units(quantity)}</strong>
        </div>
        {master !== undefined && master !== quantity ? (
          <div className="products-stock-pop__row">
            <span>{copy.masterTitle}</span>
            <strong>{units(master)}</strong>
          </div>
        ) : null}
        {reserved !== undefined && reserved > 0 ? (
          <div className="products-stock-pop__row">
            <span>{copy.reservedLabel}</span>
            <strong>{units(reserved)}</strong>
          </div>
        ) : null}
        <div className="products-stock-pop__row">
          <span>{copy.threshold}</span>
          <strong>{units(DEFAULT_LOW_STOCK_THRESHOLD)}</strong>
        </div>
        {master !== undefined && master !== quantity ? (
          <p className="products-stock-pop__note">{copy.masterNote}</p>
        ) : null}
        <ul className="products-stock-pop__legend">
          {legend.map((entry) => (
            <li key={entry.tone} data-current={entry.tone === tone || undefined}>
              <span className={`products-stock-num products-stock-num--${entry.tone} mono tabular`}>
                {format.number(LEGEND_SAMPLES[entry.tone])}
              </span>
              {entry.text}
            </li>
          ))}
        </ul>
      </div>
    </PopoverOnHover>
  );
}

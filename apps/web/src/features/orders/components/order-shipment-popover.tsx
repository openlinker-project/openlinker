/**
 * OrderShipmentPopover (#4526)
 *
 * The shipment counterpart of the sales-document popover: the carrier line is
 * the trigger, and the popover holds a few facts (state, ship-by deadline,
 * pickup point, packing) and one action. The action always lands on the order's
 * shipment section - "Generate label" when OpenLinker can buy one, otherwise
 * "Show shipment". Facts arrive prepared, so the list row and the peek cannot
 * disagree about what they say.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Popover, PopoverContent, PopoverTrigger, TruckIcon } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';

export interface OrderShipmentPopoverFact {
  key: string;
  label: string;
  value: ReactNode;
}

export interface OrderShipmentPopoverProps {
  internalOrderId: string;
  /** The carrier or delivery method; the trigger's words and the popover's title. */
  carrier: string;
  facts: readonly OrderShipmentPopoverFact[];
  /** Present when OpenLinker can generate a label for this order. */
  generateLabelHref?: string;
}

export function OrderShipmentPopover({
  internalOrderId,
  carrier,
  facts,
  generateLabelHref,
}: OrderShipmentPopoverProps): ReactElement {
  const copy = useMessages('orders').shipmentPopover;
  return (
    <Popover dismissOnViewportChange>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="ship-trigger"
          aria-label={interpolate(copy.spoken, { carrier })}
          title={carrier}
        >
          <span className="ship-trigger__glyph" aria-hidden="true">
            <TruckIcon size={14} />
          </span>
          <span className="ship-trigger__word">{carrier}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent animated align="start" className="ship-pop">
        <div className="ship-pop__head">
          <span className="ship-pop__glyph" aria-hidden="true">
            <TruckIcon size={16} />
          </span>
          <span>{carrier}</span>
        </div>
        {facts.length > 0 ? (
          <div className="ship-pop__body">
            {facts.map((fact) => (
              <div key={fact.key} className="ship-pop__fact">
                <span className="ship-pop__fact-label">{fact.label}</span>
                <span className="ship-pop__fact-value">{fact.value}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="ship-pop__foot">
          {generateLabelHref ? (
            <Link className="button button--primary button--sm" to={generateLabelHref}>
              {copy.generateLabel}
            </Link>
          ) : (
            <Link className="button button--secondary button--sm" to={`/orders/${internalOrderId}#shipment`}>
              {copy.showShipment}
            </Link>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

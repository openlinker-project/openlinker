/**
 * Shipment action word (#1826, #4665)
 *
 * What to do with a row of the shipments list, in one word, and nothing where
 * there is nothing to do or the person may only read. The word goes with the
 * status the API decided. Colour only repeats it.
 *
 * The screen-reader context ("Suggested action: ...") is a visually-hidden
 * prefix: `aria-label` on a plain `<span>` is not reliably announced.
 *
 * @module apps/web/src/features/shipments/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import type { Shipment } from '../api/shipments.types';
import { shipmentTodo, type ShipmentTodo } from '../lib/display-status-guide';

/** The three colours of the action column. */
const COLOUR: Record<ShipmentTodo, 'Fix' | 'Finish' | 'Send'> = {
  fix: 'Fix',
  check: 'Fix',
  finish: 'Finish',
  stop: 'Finish',
  send: 'Send',
};

export function ShipmentSeverityLabel({
  shipment,
  canWrite,
}: {
  shipment: Shipment;
  canWrite: boolean;
}): ReactElement | null {
  const copy = useMessages('shipments');
  const todo = canWrite ? shipmentTodo(shipment.displayStatus) : null;
  if (todo === null) return null;
  return (
    <span className="shipments-page__severity" data-severity={COLOUR[todo]}>
      <span className="sr-only">{copy.shipmentSeverityLabel.srPrefix} </span>
      <span>{copy.displayStatus.action[todo]}</span>
    </span>
  );
}

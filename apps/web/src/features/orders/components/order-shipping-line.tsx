/**
 * OrderShippingLine, OrderCarrierLine (#4661)
 *
 * The orders list's shipment column in plain words: packed or not and by whom,
 * then who carries it. Nothing here opens; the status beside it does that.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { OrderRecord } from '../api/orders.types';
import { derivePackingStage } from '../lib/handled-in-openlinker';

export interface OrderShippingLineProps {
  order: OrderRecord;
  /** Who packs it: a name, "Unassigned", or nothing. */
  who: string | null;
  /** The destination shop packs its own orders, so OpenLinker's tick says nothing about them. */
  packedElsewhere: boolean;
}

export function OrderShippingLine({ order, who, packedElsewhere }: OrderShippingLineProps): ReactElement | null {
  const words = useMessages('shipments').displayStatus.packing;
  const kind = order.displayStatus?.kind;
  const packed = !packedElsewhere && Boolean(order.packedAt);
  const stage = packed ? 'packed' : derivePackingStage(order.handledInOpenLinker)?.stage;
  // A packed parcel that must not leave has to be unpacked, so it keeps the word.
  const isShown = kind === 'todo' || (stage === 'packed' && (kind === 'hold' || kind === 'off'));
  if (stage === undefined || !isShown) return null;
  const isAssigned = Boolean(order.handledInOpenLinker?.assignedToUserId);
  return (
    <span className="orders-shipping">
      <span>
        <strong>{words[stage]}</strong>
        {who && isAssigned ? ` · ${who}` : null}
      </span>
      {who && !isAssigned ? <span>{who}</span> : null}
    </span>
  );
}

/** "InPost · kurier": the connection that ships it, then the buyer's delivery method. */
export function OrderCarrierLine({
  carrier,
  method,
}: {
  carrier: string | null | undefined;
  method: string | null;
}): ReactElement | null {
  // A plain word goes in lower case after the carrier; a brand name keeps its letters.
  const said = method && /^\p{Lu}[^\p{Lu}]*$/u.test(method) && carrier ? method.toLocaleLowerCase() : method;
  const line = [carrier, said].filter(Boolean).join(' · ');
  return line ? <span className="orders-shipping">{line}</span> : null;
}

/**
 * OrderBuyerMessageHint (#3609): the orders-list marker for an order with an
 * unread buyer message. The same quiet dot + label idiom as the buyer-note
 * hint; renders nothing when there is nothing new.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';

export function OrderBuyerMessageHint({
  unread,
}: {
  unread: number | undefined;
}): ReactElement | null {
  const copy = useMessages('buyer-messages').list;
  if (!unread || unread <= 0) return null;
  return (
    <span className="bm-hint" data-testid="order-message-hint">
      <span className="bm-dot" aria-hidden="true" />
      {copy.hintNew}
    </span>
  );
}

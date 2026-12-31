/**
 * Keeps the last open hold after it is released (#3599).
 *
 * Releasing refetches the order before the mutation settles, so a release
 * dialog rendered from `activeHold` alone would unmount first and never report
 * whether the order started moving again.
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useState } from 'react';
import type { OrderHold } from '../api/orders.types';

export function useLastHold(activeHold: OrderHold | null | undefined): OrderHold | null {
  const [last, setLast] = useState<OrderHold | null>(activeHold ?? null);
  if (activeHold && activeHold !== last) setLast(activeHold);
  return activeHold ?? last;
}

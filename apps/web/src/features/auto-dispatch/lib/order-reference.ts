/**
 * What a row calls its order: the source's order number, shortened when it is a
 * long id (Allegro's is a UUID), else OpenLinker's own id, shortened.
 *
 * @module apps/web/src/features/auto-dispatch/lib
 */
import { shortenId } from '@openlinker/ui';

export function orderReference(orderNumber: string | null, orderId: string): string {
  return shortenId(orderNumber ?? orderId);
}

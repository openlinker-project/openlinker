/**
 * Order routing facts (#4437 S7)
 *
 * What sales-document routing reads from an order, rebuilt from the order record so the order page
 * can show the routing trace beside the facts it was decided on. An absent fact stays unknown,
 * never false: "the buyer gave no tax number" and "we do not know" route differently.
 *
 * @module features/orders/lib
 */
import type { SalesDocumentIssuedRef, SalesDocumentOrderFacts } from '../../sales-documents';
import type { OrderRecord, SalesDocumentView } from '../api/orders.types';
import { parseOrderSnapshot } from '../api/order-snapshot.schema';

export function orderRoutingFacts(order: OrderRecord): SalesDocumentOrderFacts {
  const snapshot = parseOrderSnapshot(order.orderSnapshot);
  const wants = order.orderSnapshot.buyerWantsInvoice;
  const facts: SalesDocumentOrderFacts = {
    country: snapshot.shippingAddress?.country ?? null,
    sourceConnectionId: order.sourceConnectionId,
    totalGross: String(snapshot.totals?.total ?? 0),
    currency: snapshot.totals?.currency ?? 'PLN',
    paymentMethod: snapshot.paymentMethod && snapshot.paymentMethod !== 'unknown' ? snapshot.paymentMethod : null,
    placedAt: snapshot.placedAt ?? order.createdAt,
  };
  // `buyerTaxId`: absent = not asserted, null = asserted none, a string = given.
  if (order.buyerTaxId !== undefined) facts.buyerHasTaxId = order.buyerTaxId !== null;
  if (typeof wants === 'boolean') facts.buyerWantsInvoice = wants;
  return facts;
}

/** The order's document once it exists; a pending or failed one is not issued yet. */
export function issuedRefOf(view: SalesDocumentView | undefined): SalesDocumentIssuedRef | null {
  const doc = view?.document;
  if (!doc) return null;
  const done = doc.kind === 'invoice' ? doc.status === 'issued' : doc.status === 'registered';
  return done ? { number: doc.identity.documentNumber, kind: doc.kind, connectionId: doc.identity.connectionId } : null;
}

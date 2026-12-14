/**
 * Order Reference Resolver Capability
 *
 * Optional sub-capability of `OrderSourcePort` (#4458): turn whatever number an
 * operator pasted into the source's own order id. The number a buyer or a
 * seller has at hand is not always the id `getOrder` needs - on Allegro the
 * "Dziękujemy" page shows the payment (transaction) id, while the order is
 * addressed by its checkout-form id.
 *
 * Contract:
 * - Returns the source's order id, or `null` when the source positively knows
 *   no order for that reference.
 * - Must THROW when the source cannot be asked (network, auth, 5xx): core
 *   reports that as "could not check", never as "no such order".
 * - A reference that already is an order id may be returned unchanged.
 *
 * **Advertised-without-dispatch**, like `OrderWindowReader`: resolved only by
 * narrowing the dispatched `OrderSource` adapter with
 * {@link isOrderReferenceResolver}. A source that does not declare it treats
 * the reference as the order id itself.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */

export interface OrderReferenceResolver {
  resolveExternalOrderId(reference: string): Promise<string | null>;
}

export function isOrderReferenceResolver<T extends object>(
  adapter: T
): adapter is T & OrderReferenceResolver {
  const candidate = adapter as Partial<OrderReferenceResolver>;
  return typeof candidate.resolveExternalOrderId === 'function';
}

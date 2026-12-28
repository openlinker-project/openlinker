/**
 * Delivery Kind (ADR-093)
 *
 * Whether an order goes to a locker or point, or to the buyer's door. Read off
 * what the source reported: the chosen point, and the name of the method. A
 * method that is neither (collected in person, a letter, a file) and one that
 * names a point the source did not report have no kind, so an account's default
 * carrier never applies to them.
 *
 * @module libs/core/src/orders/domain/types
 */
export const DeliveryKindValues = ['locker', 'courier'] as const;
export type DeliveryKind = (typeof DeliveryKindValues)[number];

const NOT_A_COURIER =
  /osobi|odbi[oó]r|pickup|pick-up|pick up|collect|paczkomat|locker|automat|punkt|one\s*box|\blist\b|listowa|polecon|letter|e-?mail|elektron|digital|download|osobn[íi]|szem[ée]lyes/i;

export function readDeliveryKind(order: {
  readonly methodId: string | null;
  readonly methodName: string | null;
  readonly hasPickupPoint: boolean;
}): DeliveryKind | null {
  if (order.hasPickupPoint) return 'locker';
  if (order.methodId === null) return null;
  return NOT_A_COURIER.test(`${order.methodName ?? ''} ${order.methodId}`) ? null : 'courier';
}

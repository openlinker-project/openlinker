/**
 * Complaints (#4624 E4, mockup rma-v2): a return whose buyer claims a defect
 * rather than withdrawing from the purchase. Same aggregate, a different
 * question: not "do we refund" but "what remedy do we grant, by when".
 *
 * Every vocabulary here is neutral. An adapter maps its channel's words
 * (Allegro `expectations[].name`, `/sale/issues/{id}/status` values) onto them.
 *
 * @module libs/core/src/returns/domain/types
 */

export const ReturnKindValues = ['return', 'complaint'] as const;
export type ReturnKind = (typeof ReturnKindValues)[number];

/** What the buyer asks for, and what an accepting decision grants. */
export const ComplaintRemedyValues = ['repair', 'exchange', 'refund', 'partial_refund'] as const;
export type ComplaintRemedy = (typeof ComplaintRemedyValues)[number];

export const ComplaintDecisionValues = [...ComplaintRemedyValues, 'reject'] as const;
export type ComplaintDecision = (typeof ComplaintDecisionValues)[number];

/**
 * Whether the item has to come back before the decision, and how:
 * `free_label` - the channel's own free return (Allegro Smart),
 * `seller_label` - a label the seller sends, `custom` - another way the
 * message describes, `not_required` - decided without the parcel.
 */
export const ComplaintItemReturnValues = ['free_label', 'seller_label', 'custom', 'not_required'] as const;
export type ComplaintItemReturn = (typeof ComplaintItemReturnValues)[number];

/**
 * What happens when the decision deadline passes unanswered:
 * `deemed-accepted` - the law treats the complaint as accepted (PL rękojmia,
 * 14 days), `channel-decides` - the channel takes the decision.
 */
export const ComplaintDeadlineEffectValues = ['deemed-accepted', 'channel-decides'] as const;
export type ComplaintDeadlineEffect = (typeof ComplaintDeadlineEffectValues)[number];

/** The complaint state on a return. `null` on a plain return. */
export interface ReturnComplaintState {
  deadlineAt: Date | null;
  deadlineEffect: ComplaintDeadlineEffect | null;
  customerWants: ComplaintRemedy | null;
  itemReturn: ComplaintItemReturn | null;
  itemReturnAt: Date | null;
  decision: ComplaintDecision | null;
  decisionAt: Date | null;
  decisionMessage: string | null;
}

function member<T extends string>(values: readonly T[], value: unknown): T | null {
  return typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T) : null;
}

export const readComplaintRemedy = (v: unknown): ComplaintRemedy | null => member(ComplaintRemedyValues, v);
export const readComplaintDecision = (v: unknown): ComplaintDecision | null => member(ComplaintDecisionValues, v);
export const readComplaintItemReturn = (v: unknown): ComplaintItemReturn | null =>
  member(ComplaintItemReturnValues, v);
export const readComplaintDeadlineEffect = (v: unknown): ComplaintDeadlineEffect | null =>
  member(ComplaintDeadlineEffectValues, v);

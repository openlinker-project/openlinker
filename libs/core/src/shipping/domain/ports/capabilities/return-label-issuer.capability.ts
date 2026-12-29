/**
 * ReturnLabelIssuer (#4624 E5)
 *
 * A carrier adapter that honours `GenerateLabelCommand.direction = 'return'`
 * (buyer as sender, merchant point as destination). Declared explicitly: an
 * adapter that ignores the field would buy an ordinary label TO the buyer.
 *
 * @module libs/core/src/shipping/domain/ports/capabilities
 */
export interface ReturnLabelIssuer {
  readonly issuesReturnLabels: true;
}

export function isReturnLabelIssuer(adapter: unknown): adapter is ReturnLabelIssuer {
  return (
    typeof adapter === 'object' &&
    adapter !== null &&
    (adapter as { issuesReturnLabels?: unknown }).issuesReturnLabels === true
  );
}

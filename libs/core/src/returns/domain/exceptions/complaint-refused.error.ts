/**
 * A complaint answer OpenLinker would not, or the channel did not, accept
 * (#4624 E4). `reason` is a closed code so the API maps it without reading the
 * message; `channelMessage` is the channel's own words when it refused.
 *
 * @module libs/core/src/returns/domain/exceptions
 */
export const ComplaintRefusedReasonValues = [
  'not-a-complaint',
  'not-attributed',
  'already-decided',
  'partial-refund-amount-required',
  'channel-unsupported',
  'channel-refused',
  // The channel call failed in a way that may still have delivered the answer.
  'channel-in-doubt',
] as const;
export type ComplaintRefusedReason = (typeof ComplaintRefusedReasonValues)[number];

export class ComplaintRefusedError extends Error {
  constructor(
    public readonly returnId: string,
    public readonly reason: ComplaintRefusedReason,
    public readonly channelMessage: string | null = null,
  ) {
    super(`Complaint answer for return ${returnId} refused: ${reason}${channelMessage ? ` (${channelMessage})` : ''}`);
    this.name = 'ComplaintRefusedError';
  }
}

/** Thrown by an adapter when the channel answers the complaint write with a refusal. */
export class ComplaintRefusedByChannelError extends Error {
  constructor(public readonly channelMessage: string) {
    super(channelMessage);
    this.name = 'ComplaintRefusedByChannelError';
  }
}

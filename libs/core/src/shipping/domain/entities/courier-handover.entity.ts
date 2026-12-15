/**
 * Courier Handover Domain Entity (#831)
 *
 * One handover of a batch of parcels from one carrier account. The protocol
 * document is optional: a carrier with no protocol concept (InPost or Orlen
 * through Allegro) still takes the parcels, just without paper. The bytes are
 * read separately so a list never loads them.
 *
 * @module libs/core/src/shipping/domain/entities
 */
/**
 * Why a handover has no protocol although the carrier issues them:
 * `later` - the carrier will have it later (DHL, before the shipment day);
 * `failed` - the carrier refused it. The parcels are handed over either way.
 */
export const HandoverProtocolIssueValues = ['later', 'failed'] as const;
export type HandoverProtocolIssue = (typeof HandoverProtocolIssueValues)[number];

export class CourierHandover {
  constructor(
    public readonly id: string,
    public readonly connectionId: string,
    public readonly shipmentIds: readonly string[],
    /** `null` when the carrier issues no protocol. */
    public readonly protocolContentType: string | null,
    public readonly createdByUserId: string | null,
    public readonly createdAt: Date,
    public readonly protocolIssue: HandoverProtocolIssue | null = null,
    /** The carrier's own words when `protocolIssue` is set. */
    public readonly protocolIssueMessage: string | null = null,
  ) {}

  get hasProtocol(): boolean {
    return this.protocolContentType !== null;
  }
}

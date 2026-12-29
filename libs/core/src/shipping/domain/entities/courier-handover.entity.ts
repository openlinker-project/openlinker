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
/**
 * Who said the parcels left: the operator handing them over at the desk, or
 * the carrier reporting the pickup itself (a locker drop-off, a courier that
 * scanned them) - so nobody has to click for what the carrier already knows.
 */
export const HandoverSourceValues = ['operator', 'carrier'] as const;
export type HandoverSource = (typeof HandoverSourceValues)[number];

export type HandoverProtocolIssue = (typeof HandoverProtocolIssueValues)[number];

export interface HandoverProtocolPart {
  part: number;
  label: string | null;
}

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
    public readonly source: HandoverSource = 'operator',
    /** The stored protocol parts, in order; one for most carriers, one per label day for DHL. */
    public readonly protocolParts: readonly HandoverProtocolPart[] = [],
  ) {}

  get hasProtocol(): boolean {
    return this.protocolContentType !== null;
  }
}

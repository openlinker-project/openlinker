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
export class CourierHandover {
  constructor(
    public readonly id: string,
    public readonly connectionId: string,
    public readonly shipmentIds: readonly string[],
    /** `null` when the carrier issues no protocol. */
    public readonly protocolContentType: string | null,
    public readonly createdByUserId: string | null,
    public readonly createdAt: Date,
  ) {}

  get hasProtocol(): boolean {
    return this.protocolContentType !== null;
  }
}

/**
 * InPost Von Halsky Price Write Entity (#4764)
 *
 * The newest price that OpenLinker wrote to one offer, and what a later read of
 * the offer said about it. There is one per offer: a newer write replaces it
 * and raises `version`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/entities
 */
import type { VonHalskyPriceWriteStatus } from '../types/vonhalsky-price-write.types';

export class VonHalskyPriceWrite {
  constructor(
    public readonly id: string,
    public readonly connectionId: string,
    public readonly offerId: string,
    /** In grosze. */
    public readonly amountMinor: number,
    public readonly amountBeforeMinor: number | null,
    public readonly status: VonHalskyPriceWriteStatus,
    public readonly version: number,
    public readonly commandId: string | null,
    /** When InPost accepted the write; null while no answer arrived. */
    public readonly sentAt: Date | null,
    public readonly amountReadMinor: number | null,
    public readonly reason: string | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date,
  ) {}
}

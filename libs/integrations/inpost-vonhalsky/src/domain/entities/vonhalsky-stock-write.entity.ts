/**
 * InPost Von Halsky Stock Write Entity
 *
 * The newest quantity that OpenLinker wrote to one offer, and what a later read
 * of the offer said about it. There is one per offer: a newer write replaces
 * it and raises `version`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/entities
 */
import type { VonHalskyStockWriteStatus } from '../types/vonhalsky-stock-write.types';

export class VonHalskyStockWrite {
  constructor(
    public readonly id: string,
    public readonly connectionId: string,
    public readonly offerId: string,
    public readonly quantity: number,
    public readonly quantityBefore: number | null,
    public readonly status: VonHalskyStockWriteStatus,
    public readonly version: number,
    public readonly commandId: string | null,
    /** When InPost accepted the write; null while no answer arrived. */
    public readonly sentAt: Date | null,
    public readonly quantityRead: number | null,
    public readonly reason: string | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date,
  ) {}
}

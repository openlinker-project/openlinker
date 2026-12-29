/**
 * Firm Domain Entity
 *
 * A company that owns connections (ADR-093). A small shop has one, a warehouse
 * has one per customer.
 *
 * @module libs/core/src/firms/domain/entities
 */
import type { SetupPlan, SetupStep } from '../types/firm.types';

export class Firm {
  constructor(
    public readonly id: string,
    /** `null` = never named by an operator. Shown as "Moja firma" / "My company". */
    public readonly name: string | null,
    /** `#rrggbb`: what the firm's connections are marked with. */
    public readonly color: string,
    /** Holds the connections that existed before firms did. */
    public readonly isDefault: boolean,
    public readonly skippedSteps: readonly SetupStep[],
    public readonly setupPlan: SetupPlan | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date
  ) {}
}

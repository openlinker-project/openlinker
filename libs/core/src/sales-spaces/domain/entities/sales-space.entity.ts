/**
 * Sales space Domain Entity
 *
 * A company that owns connections (ADR-093). A small shop has one, a warehouse
 * has one per customer.
 *
 * @module libs/core/src/sales-spaces/domain/entities
 */
import type { SetupPlan, SetupStep } from '../types/sales-space.types';

export class SalesSpace {
  constructor(
    public readonly id: string,
    /** `null` = never named by an operator. Shown as "Moja przestrzeń" / "My space". */
    public readonly name: string | null,
    /** `#rrggbb`: what the sales space's connections are marked with. */
    public readonly color: string,
    /** Holds the connections that existed before sales spaces did. */
    public readonly isDefault: boolean,
    public readonly skippedSteps: readonly SetupStep[],
    public readonly setupPlan: SetupPlan | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date
  ) {}
}

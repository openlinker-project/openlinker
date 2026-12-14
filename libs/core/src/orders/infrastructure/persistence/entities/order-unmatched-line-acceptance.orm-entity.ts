/**
 * Order Unmatched Line Acceptance ORM Entity (#4461)
 *
 * TypeORM entity for `order_unmatched_line_acceptances`. Composite primary key
 * `(internalOrderId, lineId)`: one decision per order line.
 *
 * No FK to `order_records` - the `order_cancellation_signals` / `order_holds`
 * precedent of an indexed reference by value. `apps/api/test/integration/setup.ts`
 * lists this table in `tablesToTruncate` explicitly: nothing cascades into it.
 *
 * @module libs/core/src/orders/infrastructure/persistence/entities
 */
import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('order_unmatched_line_acceptances')
export class OrderUnmatchedLineAcceptanceOrmEntity {
  @PrimaryColumn({ type: 'text' })
  internalOrderId!: string;

  @PrimaryColumn({ type: 'text' })
  lineId!: string;

  @Column({ type: 'text', nullable: true })
  taxRate!: string | null;

  @Column({ type: 'uuid', nullable: true })
  acceptedByUserId!: string | null;

  @Column({ type: 'timestamptz' })
  acceptedAt!: Date;
}

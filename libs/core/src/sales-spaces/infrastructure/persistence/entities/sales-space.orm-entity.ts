/**
 * Sales space ORM Entity
 *
 * `nameKey` is the name in the form it is compared in (`salesSpaceNameKey`). It is a
 * column and not an index on `lower(name)`, because the test schema is built by
 * `synchronize`, which cannot express that index. An unnamed sales space has none.
 *
 * @module libs/core/src/sales-spaces/infrastructure/persistence/entities
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { SALES_SPACE_COLORS } from '../../../domain/types/sales-space.types';

@Entity('sales_spaces')
@Index('UQ_sales_spaces_name_key', ['nameKey'], { unique: true })
@Index('UQ_sales_spaces_default', ['isDefault'], { unique: true, where: '"isDefault" = true' })
export class SalesSpaceOrmEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_sales_spaces' })
  id!: string;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ type: 'text', nullable: true })
  nameKey!: string | null;

  @Column({ type: 'text', default: SALES_SPACE_COLORS[0] })
  color!: string;

  @Column({ type: 'boolean', default: false })
  isDefault!: boolean;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  skippedSteps!: unknown;

  @Column({ type: 'jsonb', nullable: true })
  setupPlan!: unknown;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

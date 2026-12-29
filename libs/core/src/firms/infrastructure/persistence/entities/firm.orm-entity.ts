/**
 * Firm ORM Entity
 *
 * `nameKey` is the name in the form it is compared in (`firmNameKey`). It is a
 * column and not an index on `lower(name)`, because the test schema is built by
 * `synchronize`, which cannot express that index. An unnamed firm has none.
 *
 * @module libs/core/src/firms/infrastructure/persistence/entities
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { FIRM_COLORS } from '../../../domain/types/firm.types';

@Entity('firms')
@Index('UQ_firms_name_key', ['nameKey'], { unique: true })
@Index('UQ_firms_default', ['isDefault'], { unique: true, where: '"isDefault" = true' })
export class FirmOrmEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_firms' })
  id!: string;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ type: 'text', nullable: true })
  nameKey!: string | null;

  @Column({ type: 'text', default: FIRM_COLORS[0] })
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

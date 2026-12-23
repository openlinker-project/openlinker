/**
 * Allegro Quantity Command ORM Entity
 *
 * TypeORM entity representing the allegro_quantity_commands table in PostgreSQL.
 * Stores Allegro offer quantity change command status for observability and debugging.
 *
 * @module libs/integrations/allegro/src/infrastructure/persistence/entities
 */
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { AllegroQuantityCommandStatus } from '../../../domain/entities/allegro-quantity-command.entity';

@Entity('allegro_quantity_commands')
// A batch command (#2622) covers several offers under one Allegro commandId,
// so uniqueness is per (commandId, offerId) — not commandId alone.
@Index(['commandId', 'offerId'], { unique: true })
@Index(['connectionId', 'createdAt'])
@Index(['status', 'createdAt'])
export class AllegroQuantityCommandOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  commandId!: string;

  @Column('uuid')
  connectionId!: string;

  @Column({ type: 'varchar' })
  offerId!: string;

  @Column({ type: 'integer' })
  quantity!: number;

  @Column({ type: 'varchar' })
  status!: AllegroQuantityCommandStatus;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}




/**
 * Return line photo (#4624 E3). The bytes stay out of every list read:
 * `content` is `select: false` and loaded only for the single-photo read.
 *
 * @module libs/core/src/returns/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('return_line_photos')
@Index('IDX_return_line_photos_return', ['returnId'])
@Index('IDX_return_line_photos_line', ['returnLineId'])
export class ReturnLinePhotoOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  returnId!: string;

  @Column({ type: 'uuid' })
  returnLineId!: string;

  @Column({ type: 'varchar', length: 32 })
  contentType!: string;

  @Column({ type: 'integer' })
  byteSize!: number;

  @Column({ type: 'bytea', select: false })
  content!: Buffer;

  @Column({ type: 'text', nullable: true })
  actorUserId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}

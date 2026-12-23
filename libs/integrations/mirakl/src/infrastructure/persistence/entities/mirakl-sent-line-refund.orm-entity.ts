/**
 * Mirakl Sent Line Refund ORM Entity
 *
 * Table `mirakl_sent_line_refunds`: the Mirakl line refund ids OpenLinker
 * created through OR28. The refund reader skips them, so a refund OpenLinker
 * sent is not recorded again as a refund made outside OpenLinker once the
 * operator pays it out.
 *
 * @module libs/integrations/mirakl/src/infrastructure/persistence/entities
 */
import { CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('mirakl_sent_line_refunds')
export class MiraklSentLineRefundOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_mirakl_sent_line_refunds' })
  connectionId!: string;

  @PrimaryColumn({ type: 'varchar', primaryKeyConstraintName: 'PK_mirakl_sent_line_refunds' })
  lineRefundId!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}

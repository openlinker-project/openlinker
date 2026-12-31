/**
 * Connection Sales Space Share ORM Entity
 *
 * A carrier contract that a sales space uses without owning it. The foreign keys live
 * in the migration only, so this context does not name the connections entity.
 *
 * @module libs/core/src/sales-spaces/infrastructure/persistence/entities
 */
import { Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('connection_sales_space_shares')
@Index('IDX_connection_sales_space_shares_sales_space', ['salesSpaceId'])
export class ConnectionSalesSpaceShareOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_connection_sales_space_shares' })
  connectionId!: string;

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_connection_sales_space_shares' })
  salesSpaceId!: string;
}

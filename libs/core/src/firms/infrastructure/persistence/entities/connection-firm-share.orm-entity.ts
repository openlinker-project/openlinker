/**
 * Connection Firm Share ORM Entity
 *
 * A carrier contract that a firm uses without owning it. The foreign keys live
 * in the migration only, so this context does not name the connections entity.
 *
 * @module libs/core/src/firms/infrastructure/persistence/entities
 */
import { Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('connection_firm_shares')
@Index('IDX_connection_firm_shares_firm', ['firmId'])
export class ConnectionFirmShareOrmEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_connection_firm_shares' })
  connectionId!: string;

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_connection_firm_shares' })
  firmId!: string;
}

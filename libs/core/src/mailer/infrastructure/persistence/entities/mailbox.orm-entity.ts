/**
 * Mailbox ORM Entity
 *
 * @module mailer/infrastructure/persistence/entities
 */
import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('mailboxes')
// At most one mailbox sends OpenLinker's account emails.
@Index('UQ_mailboxes_account', ['isAccount'], { unique: true, where: '"is_account" = true' })
export class MailboxOrmEntity {
  @PrimaryColumn({ type: 'uuid', name: 'id' })
  id!: string;

  @Column({ type: 'text', name: 'from_address' })
  fromAddress!: string;

  @Column({ type: 'text', name: 'from_name' })
  fromName!: string;

  @Column({ type: 'text', name: 'reply_to', nullable: true })
  replyTo!: string | null;

  @Column({ type: 'text', name: 'smtp_host' })
  smtpHost!: string;

  @Column({ type: 'integer', name: 'smtp_port' })
  smtpPort!: number;

  @Column({ type: 'boolean', name: 'smtp_secure', default: false })
  smtpSecure!: boolean;

  @Column({ type: 'text', name: 'smtp_user' })
  smtpUser!: string;

  @Column({ type: 'text', name: 'credentials_ref' })
  credentialsRef!: string;

  @Column({ type: 'boolean', name: 'is_account', default: false })
  isAccount!: boolean;

  @Column({ type: 'timestamptz', name: 'last_test_at', nullable: true })
  lastTestAt!: Date | null;

  @Column({ type: 'text', name: 'last_test_error', nullable: true })
  lastTestError!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}

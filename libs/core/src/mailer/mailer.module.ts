/**
 * Mailer Module (core)
 *
 * NestJS module for the mailer bounded context. Wires the singleton
 * `mailer_settings` repository and `MailerSettingsService`, which resolves
 * the effective outbound-email transport configuration (console vs SMTP)
 * at runtime: DB row → env var fallback → console default. The SMTP
 * password is stored via the shared encrypted `integration_credentials`
 * store (`CoreIntegrationsModule`), not on this module's own table.
 *
 * The concrete `MailerPort` adapter (console/SMTP transport + nodemailer)
 * is bound by `MailerTransportModule` (#3552), which both `apps/api` and
 * `apps/worker` import - this module only owns settings persistence +
 * resolution.
 *
 * @module libs/core/src/mailer
 */
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IntegrationsModule as CoreIntegrationsModule } from '@openlinker/core/integrations';
import {
  MAILBOX_REPOSITORY_TOKEN,
  MAILBOX_SERVICE_TOKEN,
  MAILER_SETTINGS_REPOSITORY_TOKEN,
  MAILER_SETTINGS_SERVICE_TOKEN,
} from './mailer.tokens';
import { MailboxService } from './application/services/mailbox.service';
import { MailboxOrmEntity } from './infrastructure/persistence/entities/mailbox.orm-entity';
import { MailboxRepository } from './infrastructure/persistence/repositories/mailbox.repository';
import { MailerSettingsService } from './application/services/mailer-settings.service';
import { MailerSettingsOrmEntity } from './infrastructure/persistence/entities/mailer-settings.orm-entity';
import { MailerSettingsRepository } from './infrastructure/persistence/repositories/mailer-settings.repository';

@Module({
  imports: [
    ConfigModule,
    // For CREDENTIALS_SERVICE_TOKEN, consumed by MailerSettingsService to
    // store/resolve the SMTP password.
    CoreIntegrationsModule,
    TypeOrmModule.forFeature([MailerSettingsOrmEntity, MailboxOrmEntity]),
  ],
  providers: [
    MailerSettingsRepository,
    { provide: MAILER_SETTINGS_REPOSITORY_TOKEN, useExisting: MailerSettingsRepository },
    MailerSettingsService,
    { provide: MAILER_SETTINGS_SERVICE_TOKEN, useExisting: MailerSettingsService },
    MailboxRepository,
    { provide: MAILBOX_REPOSITORY_TOKEN, useExisting: MailboxRepository },
    MailboxService,
    { provide: MAILBOX_SERVICE_TOKEN, useExisting: MailboxService },
  ],
  exports: [
    MAILER_SETTINGS_REPOSITORY_TOKEN,
    MAILER_SETTINGS_SERVICE_TOKEN,
    MAILBOX_REPOSITORY_TOKEN,
    MAILBOX_SERVICE_TOKEN,
  ],
})
export class MailerModule {}

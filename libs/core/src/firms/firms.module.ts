/**
 * Firms Module (core)
 *
 * @module libs/core/src/firms
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { FirmsService } from './application/services/firms.service';
import { FIRM_REPOSITORY_TOKEN, FIRMS_SERVICE_TOKEN } from './firms.tokens';
import { ConnectionFirmShareOrmEntity } from './infrastructure/persistence/entities/connection-firm-share.orm-entity';
import { FirmOrmEntity } from './infrastructure/persistence/entities/firm.orm-entity';
import { FirmRepository } from './infrastructure/persistence/repositories/firm.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([FirmOrmEntity, ConnectionFirmShareOrmEntity]),
    IdentifierMappingModule,
  ],
  providers: [
    FirmRepository,
    { provide: FIRM_REPOSITORY_TOKEN, useExisting: FirmRepository },
    FirmsService,
    { provide: FIRMS_SERVICE_TOKEN, useExisting: FirmsService },
  ],
  exports: [FIRMS_SERVICE_TOKEN],
})
export class FirmsModule {}

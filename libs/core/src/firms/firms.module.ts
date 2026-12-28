/**
 * Firms Module (core)
 *
 * @module libs/core/src/firms
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { FirmScopeService } from './application/services/firm-scope.service';
import { FirmsService } from './application/services/firms.service';
import { FIRM_REPOSITORY_TOKEN, FIRM_SCOPE_SERVICE_TOKEN, FIRMS_SERVICE_TOKEN } from './firms.tokens';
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
    FirmScopeService,
    { provide: FIRM_SCOPE_SERVICE_TOKEN, useExisting: FirmScopeService },
  ],
  exports: [FIRMS_SERVICE_TOKEN, FIRM_SCOPE_SERVICE_TOKEN],
})
export class FirmsModule {}

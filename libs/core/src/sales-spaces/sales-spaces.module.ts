/**
 * Sales spaces Module (core)
 *
 * @module libs/core/src/sales-spaces
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { SalesSpaceScopeService } from './application/services/sales-space-scope.service';
import { SalesSpacesService } from './application/services/sales-spaces.service';
import {
  SALES_SPACE_REPOSITORY_TOKEN,
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  SALES_SPACES_SERVICE_TOKEN,
} from './sales-spaces.tokens';
import { ConnectionSalesSpaceShareOrmEntity } from './infrastructure/persistence/entities/connection-sales-space-share.orm-entity';
import { SalesSpaceOrmEntity } from './infrastructure/persistence/entities/sales-space.orm-entity';
import { SalesSpaceRepository } from './infrastructure/persistence/repositories/sales-space.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([SalesSpaceOrmEntity, ConnectionSalesSpaceShareOrmEntity]),
    IdentifierMappingModule,
  ],
  providers: [
    SalesSpaceRepository,
    { provide: SALES_SPACE_REPOSITORY_TOKEN, useExisting: SalesSpaceRepository },
    SalesSpacesService,
    { provide: SALES_SPACES_SERVICE_TOKEN, useExisting: SalesSpacesService },
    SalesSpaceScopeService,
    { provide: SALES_SPACE_SCOPE_SERVICE_TOKEN, useExisting: SalesSpaceScopeService },
  ],
  exports: [SALES_SPACES_SERVICE_TOKEN, SALES_SPACE_SCOPE_SERVICE_TOKEN],
})
export class SalesSpacesModule {}

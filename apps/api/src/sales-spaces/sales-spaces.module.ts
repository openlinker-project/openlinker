/**
 * Sales spaces API Module (ADR-093)
 *
 * @module apps/api/src/sales-spaces
 */
import { Module } from '@nestjs/common';
import { SalesSpacesModule as CoreSalesSpacesModule } from '@openlinker/core/sales-spaces';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { MappingsModule } from '@openlinker/core/mappings';
import { OrdersModule } from '@openlinker/core/orders';
import { SalesDocumentsModule } from '@openlinker/core/sales-documents';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ConnectionSalesSpaceService } from './application/connection-sales-space.service';
import { CONNECTION_SALES_SPACE_SERVICE_TOKEN } from './application/connection-sales-space.service.interface';
import { SalesSpacesOverviewService } from './application/sales-spaces-overview.service';
import { SALES_SPACES_OVERVIEW_SERVICE_TOKEN } from './application/sales-spaces-overview.service.interface';
import { ConnectionSalesSpacesController } from './http/connection-sales-spaces.controller';
import { SalesSpacesController } from './http/sales-spaces.controller';

@Module({
  imports: [
    CoreSalesSpacesModule,
    IdentifierMappingModule,
    IntegrationsModule,
    MappingsModule,
    OrdersModule,
    SalesDocumentsModule,
  ],
  controllers: [SalesSpacesController, ConnectionSalesSpacesController],
  providers: [
    { provide: CONNECTION_SALES_SPACE_SERVICE_TOKEN, useClass: ConnectionSalesSpaceService },
    { provide: SALES_SPACES_OVERVIEW_SERVICE_TOKEN, useClass: SalesSpacesOverviewService },
  ],
})
export class SalesSpacesApiModule {}

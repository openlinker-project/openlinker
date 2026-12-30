/**
 * Firms API Module (ADR-093)
 *
 * @module apps/api/src/firms
 */
import { Module } from '@nestjs/common';
import { FirmsModule as CoreFirmsModule } from '@openlinker/core/firms';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { MappingsModule } from '@openlinker/core/mappings';
import { OrdersModule } from '@openlinker/core/orders';
import { SalesDocumentsModule } from '@openlinker/core/sales-documents';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ConnectionFirmService } from './application/connection-firm.service';
import { CONNECTION_FIRM_SERVICE_TOKEN } from './application/connection-firm.service.interface';
import { FirmsOverviewService } from './application/firms-overview.service';
import { FIRMS_OVERVIEW_SERVICE_TOKEN } from './application/firms-overview.service.interface';
import { ConnectionFirmsController } from './http/connection-firms.controller';
import { FirmsController } from './http/firms.controller';

@Module({
  imports: [
    CoreFirmsModule,
    IdentifierMappingModule,
    IntegrationsModule,
    MappingsModule,
    OrdersModule,
    SalesDocumentsModule,
  ],
  controllers: [FirmsController, ConnectionFirmsController],
  providers: [
    { provide: CONNECTION_FIRM_SERVICE_TOKEN, useClass: ConnectionFirmService },
    { provide: FIRMS_OVERVIEW_SERVICE_TOKEN, useClass: FirmsOverviewService },
  ],
})
export class FirmsApiModule {}

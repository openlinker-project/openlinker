/**
 * Fiscalization API Module (#1908)
 *
 * NestJS module for the fiscalization HTTP surface. Named `FiscalizationApiModule`
 * to avoid clashing with the core `FiscalizationModule` it imports (which supplies
 * `FISCAL_REGISTRATION_SERVICE_TOKEN`); `OrdersModule` supplies the order-record
 * service the controller composes the command from.
 *
 * @module apps/api/src/fiscalization
 */
import { SalesSpacesModule } from '@openlinker/core/sales-spaces';
import { Module } from '@nestjs/common';
import { FiscalizationModule } from '@openlinker/core/fiscalization';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { IntegrationsModule as CoreIntegrationsModule } from '@openlinker/core/integrations';
import { OrdersModule } from '@openlinker/core/orders';
import { SalesDocumentsModule } from '@openlinker/core/sales-documents';

import { IntegrationsModule } from '../integrations/integrations.module';
import { FiscalizationController } from './http/fiscalization.controller';

@Module({
  imports: [FiscalizationModule, OrdersModule, SalesDocumentsModule, IdentifierMappingModule, SalesSpacesModule, CoreIntegrationsModule, IntegrationsModule],
  controllers: [FiscalizationController],
})
export class FiscalizationApiModule {}

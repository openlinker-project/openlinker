/**
 * Customers API Module
 *
 * NestJS module for the customer projection read API and the buyer blocklist.
 *
 * @module apps/api/src/customers
 */
import { Module } from '@nestjs/common';
import { CustomersModule as CoreCustomersModule } from '@openlinker/core/customers';
import { OrdersModule as CoreOrdersModule } from '@openlinker/core/orders';
import { BuyerBlocklistController } from './http/buyer-blocklist.controller';
import { CustomersController } from './http/customers.controller';

@Module({
  // CoreOrdersModule: a blocklisted buyer account is looked up by order number (#3597).
  // One way only: the API orders module takes the CORE customers module, never this one.
  imports: [CoreCustomersModule, CoreOrdersModule],
  controllers: [CustomersController, BuyerBlocklistController],
})
export class CustomersApiModule {}

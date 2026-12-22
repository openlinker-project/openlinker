/**
 * Return Actions API Module
 *
 * Every return WRITE. A sibling of `CatalogTrustApiModule` — the same thin
 * composition over a core context that owns its own persistence.
 *
 * It carried exactly one route when it was written (`decline`, #2333); #2376
 * added `ReturnWritesController` beside it with nine more — record, authorize,
 * match-order, the three per-line custody acts, mark-stock-handled, refund and
 * the correction proposal. Two controllers rather than one because they were
 * built a wave apart and their route sets are independently reviewable; one
 * module because they share this module's imports and auth posture exactly.
 *
 * Named for the ACTIONS half deliberately: the returns read API (#2334) ships
 * concurrently and brings its own module into this directory. Keeping the two
 * files and class names distinct makes that a textual merge.
 *
 * @module apps/api/src/returns
 */
import { Module } from '@nestjs/common';
import { OrdersModule } from '@openlinker/core/orders';
import { ProductsModule } from '@openlinker/core/products';
import { ShippingModule } from '@openlinker/core/shipping';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ReturnsModule } from '@openlinker/core/returns';
import { SyncModule } from '@openlinker/core/sync';
import { ReturnActionsController } from './http/return-actions.controller';
import { ReturnGiftsController } from './http/return-gifts.controller';
import { ReturnWritesController } from './http/return-writes.controller';
import { ReturnComplaintsController } from './http/return-complaints.controller';
import { ReturnLabelController } from './http/return-label.controller';
import { ReturnExchangeController } from './http/return-exchange.controller';
import { ReturnPhotosController } from './http/return-photos.controller';

@Module({
  imports: [
    ReturnsModule,
    // #2376: the refund route writes the linked `RefundRecord` itself, through
    // `IOrderRefundService` — that is the #2100 report-don't-persist seam, and
    // it is exactly what keeps `OrdersModule` OUT of core's `ReturnsModule`.
    //
    // This edge is INTERFACE-LAYER and acyclic: `OrdersModule` does not import
    // `ReturnsModule`, and eight other `apps/api` modules already import it.
    // It superficially resembles the core rule it does not breach — that rule
    // forbids `OrdersModule` in **`ReturnsModule.imports`**, and `apps/api` sits
    // above both.
    OrdersModule,
    // #3943: the gift's standalone price for the deduct hint.
    ProductsModule,
    // #4624 E5: the buyer's return label (core `ShippingModule`, acyclic here).
    ShippingModule,
    // #4624 E5: the exchange creates its replacement order through the shop adapter.
    IntegrationsModule,
    // #4624 E5: the shop plugin's retry classifier tells a definite refusal from an in-doubt create.
    SyncModule,
  ],
  controllers: [
    ReturnActionsController,
    ReturnWritesController,
    ReturnComplaintsController,
    ReturnLabelController,
    ReturnExchangeController,
    ReturnGiftsController,
    ReturnPhotosController,
  ],
})
export class ReturnActionsApiModule {}

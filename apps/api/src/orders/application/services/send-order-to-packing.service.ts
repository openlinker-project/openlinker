/**
 * Send-to-packing application service (#4463)
 *
 * Runs `IOrderIngestionService.sendOrderToPacking` and, for a routed order,
 * reads the created work's locations so the answer can say WHERE the order
 * went - on one order and on every row of the bulk result alike. Composed in
 * the API because the location names live in `inventory` and the work in
 * `fulfillment`; the core action needs neither.
 *
 * @module apps/api/src/orders/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  ORDER_INGESTION_SERVICE_TOKEN,
  type IOrderIngestionService,
  type SendOrderToPackingOptions,
} from '@openlinker/core/orders';
import {
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  type IFulfillmentWorkQueryService,
} from '@openlinker/core/fulfillment';
import { LOCATION_SERVICE_TOKEN, type ILocationService } from '@openlinker/core/inventory';
import { Logger } from '@openlinker/shared/logging';
import type {
  ISendOrderToPackingService,
  SendOrderToPackingOutcome,
} from '../interfaces/send-order-to-packing.service.interface';

@Injectable()
export class SendOrderToPackingService implements ISendOrderToPackingService {
  private readonly logger = new Logger(SendOrderToPackingService.name);

  constructor(
    @Inject(ORDER_INGESTION_SERVICE_TOKEN)
    private readonly ingestion: IOrderIngestionService,
    @Inject(FULFILLMENT_WORK_QUERY_SERVICE_TOKEN)
    private readonly works: IFulfillmentWorkQueryService,
    @Inject(LOCATION_SERVICE_TOKEN)
    private readonly locations: ILocationService
  ) {}

  async send(
    internalOrderId: string,
    options: SendOrderToPackingOptions = {}
  ): Promise<SendOrderToPackingOutcome> {
    const result = await this.ingestion.sendOrderToPacking(internalOrderId, options);
    if (result.status !== 'routed') return result;
    return { ...result, locationNames: await this.locationNamesOf(result.workIds) };
  }

  /** The routing already happened; a failed name read must not hide that. */
  private async locationNamesOf(workIds: readonly string[]): Promise<string[]> {
    try {
      const works = await Promise.all(workIds.map((id) => this.works.findWorkById(id)));
      const locationIds = [
        ...new Set(works.flatMap((work) => (work?.locationId ? [work.locationId] : []))),
      ];
      if (locationIds.length === 0) return [];
      const byId = new Map(
        (await this.locations.getLocationsByIds(locationIds)).map((l) => [l.id, l.name])
      );
      return locationIds.flatMap((id) => {
        const name = byId.get(id);
        return name ? [name] : [];
      });
    } catch (error) {
      this.logger.warn(
        `Routed, but the location names could not be read: ` +
          (error instanceof Error ? error.name : 'UnknownError')
      );
      return [];
    }
  }
}

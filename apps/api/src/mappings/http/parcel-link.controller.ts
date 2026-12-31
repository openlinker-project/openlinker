/**
 * Parcel Link Controller
 *
 * `GET /connections/:connectionId/parcel-link` (#4739): for an order source
 * that links parcels by itself (InPost Buy), whether each shipping connection's
 * labels link to its orders. `:connectionId` is the order source.
 *
 * A read for every role that sees a label form or a routing rule. The routing
 * rules controller is admin-only, and an operator buys labels too, so the read
 * lives here. Unknown connection: 404 through the global connection filter.
 *
 * @module apps/api/src/mappings/http
 */

import { Controller, Get, Inject, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ParcelLinkResponseDto } from './dto/parcel-link-response.dto';

@Roles('admin', 'operator', 'viewer')
@ApiBearerAuth()
@ApiTags('mappings')
@Controller('connections/:connectionId/parcel-link')
export class ParcelLinkController {
  constructor(
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Whether each shipping connection's labels link to this order source's orders",
  })
  @ApiParam({ name: 'connectionId', type: String, description: 'The order source connection' })
  @ApiResponse({ status: 200, type: ParcelLinkResponseDto })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getParcelLink(@Param('connectionId') connectionId: string): Promise<ParcelLinkResponseDto> {
    return ParcelLinkResponseDto.fromDomain(await this.routing.getParcelLink(connectionId));
  }
}

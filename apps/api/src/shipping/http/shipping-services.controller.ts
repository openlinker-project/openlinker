/**
 * Shipping Services Controller
 *
 * Lists a shipping connection's service catalog (#4497) - the carrier services a
 * broker (e.g. Furgonetka) can buy labels for, which a routing rule names by id.
 * Resolves the connection's `ShippingProviderManager` adapter and narrows it with
 * `isShippingServiceCatalogReader`; a connection without a catalog (an
 * own-contract carrier) answers 422. Admin + operator, like the label routes.
 *
 * @module apps/api/src/shipping/http
 */
import { Controller, Get, HttpStatus, Inject, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  CapabilityNotSupportedException,
  type IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import { isShippingServiceCatalogReader } from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { ShippingServicesResponseDto } from './dto/shipping-services-response.dto';

const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';

@ApiBearerAuth()
@ApiTags('shipments')
@Controller('connections/:connectionId/shipping-services')
export class ShippingServicesController {
  private readonly logger = new Logger(ShippingServicesController.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
  ) {}

  @Roles('admin', 'operator')
  @Get()
  @ApiOperation({ summary: "List a shipping connection's service catalog" })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: ShippingServicesResponseDto })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 422, description: 'Connection has no shipping-service catalog' })
  @ApiResponse({ status: 502, description: 'Shipping provider failed to list its services' })
  async list(@Param('connectionId') connectionId: string): Promise<ShippingServicesResponseDto> {
    const unsupported = (message: string): Error =>
      codedHttpError(HttpStatus.UNPROCESSABLE_ENTITY, 'SHIPPING_SERVICE_CATALOG_UNSUPPORTED', message, {
        connectionId,
      });

    let adapter: unknown;
    try {
      adapter = await this.integrations.getCapabilityAdapter<unknown>(
        connectionId,
        SHIPPING_PROVIDER_MANAGER_CAPABILITY,
      );
    } catch (error) {
      // Covers CapabilityNotEnabledException too (it extends the supported one).
      // Connection-lifecycle errors propagate to the global ConnectionExceptionFilter.
      if (error instanceof CapabilityNotSupportedException) {
        throw unsupported(error.message);
      }
      throw error;
    }
    if (!isShippingServiceCatalogReader(adapter)) {
      throw unsupported(`Connection ${connectionId} offers no shipping-service catalog`);
    }

    try {
      return ShippingServicesResponseDto.fromDomain(await adapter.listShippingServices());
    } catch (error) {
      this.logger.warn(
        `Shipping-service catalog read failed for connection ${connectionId}: ` +
          (error instanceof Error ? error.message : String(error)),
      );
      throw codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'SHIPPING_SERVICE_CATALOG_FAILED',
        'Shipping provider failed to list its services',
        { connectionId },
      );
    }
  }
}

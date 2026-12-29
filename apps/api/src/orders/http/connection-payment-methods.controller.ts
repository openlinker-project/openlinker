/**
 * Connection Payment Methods Controller (#3774)
 *
 * Discovery read for the operator's payment-method map: which native payment
 * identifiers a connection's recent orders carried and how each is classified.
 * Read-only; a payment gateway id is a technical name, not buyer data.
 *
 * @module apps/api/src/orders/http
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CONNECTION_PAYMENT_METHODS_SERVICE_TOKEN,
  type IConnectionPaymentMethodsService,
} from '../application/interfaces/connection-payment-methods.service.interface';
import {
  ConnectionPaymentMethodsResponseDto,
  PaymentMethodMapEntryResponseDto,
  PaymentMethodMapSupportResponseDto,
  SetPaymentMethodMapEntryDto,
  toConnectionPaymentMethodsDto,
  toPaymentMethodMapEntryDto,
} from './dto/connection-payment-methods-response.dto';
import { PaymentMethodMapUnsupportedError } from '../application/errors/payment-method-map.errors';
import { paymentMethodMapUnsupported } from './orders-errors';

@ApiBearerAuth()
@ApiTags('orders')
@Controller('connections/:connectionId/payment-methods')
export class ConnectionPaymentMethodsController {
  constructor(
    @Inject(CONNECTION_PAYMENT_METHODS_SERVICE_TOKEN)
    private readonly service: IConnectionPaymentMethodsService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('observed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Payment identifiers a connection's recent orders carried, and how each is classified.",
  })
  @ApiResponse({ status: 200, type: ConnectionPaymentMethodsResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown connection.' })
  async listObserved(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<ConnectionPaymentMethodsResponseDto> {
    return toConnectionPaymentMethodsDto(await this.service.listObserved(connectionId));
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('map-support')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Whether the connection's integration uses the payment map. Reads no orders.",
  })
  @ApiResponse({ status: 200, type: PaymentMethodMapSupportResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown connection.' })
  async getMapSupport(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<PaymentMethodMapSupportResponseDto> {
    return { mapSupport: await this.service.getMapSupport(connectionId) };
  }

  // Same audience as PATCH /connections/:id: the map lives in Connection.config.
  @Roles('admin')
  @Put('map')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Say what one payment identifier means (or remove it with null), then fill the orders ' +
      'already waiting on it that have no courier label and no sales document yet.',
  })
  @ApiResponse({ status: 200, type: PaymentMethodMapEntryResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid identifier or method.' })
  @ApiResponse({ status: 404, description: 'Unknown connection.' })
  @ApiResponse({
    status: 409,
    description: "The connection's source sets the payment kind itself and ignores the map.",
  })
  async setMapEntry(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() body: SetPaymentMethodMapEntryDto
  ): Promise<PaymentMethodMapEntryResponseDto> {
    try {
      return toPaymentMethodMapEntryDto(
        await this.service.setMapEntry(connectionId, body.sourcePaymentMethod, body.method)
      );
    } catch (error) {
      if (error instanceof PaymentMethodMapUnsupportedError) {
        throw paymentMethodMapUnsupported(error);
      }
      throw error;
    }
  }
}


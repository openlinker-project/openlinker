/**
 * Payment Methods Controller (#3775)
 *
 * Every order-source connection's payment identifiers in one read, for the
 * Orders > Payments page. A static `payment-methods` prefix with no
 * connection id; per-connection reads and the map write stay on
 * `ConnectionPaymentMethodsController`.
 *
 * @module apps/api/src/orders/http
 */
import { Controller, Get, HttpCode, HttpStatus, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CONNECTION_PAYMENT_METHODS_SERVICE_TOKEN,
  type IConnectionPaymentMethodsService,
} from '../application/interfaces/connection-payment-methods.service.interface';
import {
  AllPaymentMethodsResponseDto,
  toAllPaymentMethodsDto,
} from './dto/connection-payment-methods-response.dto';

@ApiBearerAuth()
@ApiTags('orders')
@Controller('payment-methods')
export class PaymentMethodsController {
  constructor(
    @Inject(CONNECTION_PAYMENT_METHODS_SERVICE_TOKEN)
    private readonly service: IConnectionPaymentMethodsService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('observed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Payment identifiers every active order source's recent orders carried.",
  })
  @ApiResponse({ status: 200, type: AllPaymentMethodsResponseDto })
  async listObservedAll(): Promise<AllPaymentMethodsResponseDto> {
    return toAllPaymentMethodsDto(await this.service.listObservedAll());
  }
}

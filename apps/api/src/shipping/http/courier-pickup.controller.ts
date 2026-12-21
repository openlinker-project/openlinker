/**
 * Courier Pickup Controller (#831)
 *
 * "Zamów kuriera": what the carrier allows, its windows, booking, the
 * carrier's later answer, retry and cancel. A carrier's own refusal comes back
 * as a `refused` pickup (200), not an error, so the operator reads it in place.
 *
 * @module apps/api/src/shipping/http
 */
import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  COURIER_PICKUP_SERVICE_TOKEN,
  CourierPickupNotFoundException,
  InvalidPickupBatchException,
  PickupCancellationNotSupportedException,
  PickupRetryNotSafeException,
  PickupSchedulingNotSupportedException,
  ShipmentAlreadyInPickupException,
  ShippingProviderRejectionException,
  type ICourierPickupService,
} from '@openlinker/core/shipping';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  BookCourierPickupDto,
  CourierPickupResponseDto,
  ListCourierPickupsQueryDto,
  PickupBatchDto,
  PickupCapabilitiesQueryDto,
  PickupCapabilitiesResponseDto,
  PickupWindowsResponseDto,
} from './dto/courier-pickup.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

@ApiBearerAuth()
@ApiTags('shipments')
@Controller('courier-pickups')
export class CourierPickupController {
  constructor(
    @Inject(COURIER_PICKUP_SERVICE_TOKEN)
    private readonly pickups: ICourierPickupService,
  ) {}

  @Get('capabilities')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Whether a carrier account can book, propose windows and cancel a courier' })
  @ApiResponse({ status: 200, type: PickupCapabilitiesResponseDto })
  capabilities(@Query() query: PickupCapabilitiesQueryDto): Promise<PickupCapabilitiesResponseDto> {
    return this.run(() => this.pickups.describeCapabilities(query.connectionId, query.carrier ?? null));
  }

  @Post('windows')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Pickup windows valid for every given parcel, and whether the day alone can be booked when there are none',
  })
  @ApiResponse({ status: 200, type: PickupWindowsResponseDto })
  windows(@Body() dto: PickupBatchDto): Promise<PickupWindowsResponseDto> {
    return this.run(() =>
      this.pickups.listWindows({
        connectionId: dto.connectionId,
        shipmentIds: dto.shipmentIds,
        readyDate: dto.readyDate ?? null,
      }),
    );
  }

  @Post()
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Book one courier visit for a batch of one carrier account\'s parcels' })
  @ApiResponse({ status: 200, type: CourierPickupResponseDto })
  @ApiResponse({ status: 409, description: 'A parcel already has a live courier pickup' })
  async book(
    @Body() dto: BookCourierPickupDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CourierPickupResponseDto> {
    const pickup = await this.run(() =>
      this.pickups.book({
        connectionId: dto.connectionId,
        shipmentIds: dto.shipmentIds,
        readyDate: dto.readyDate ?? null,
        window: dto.window ?? null,
        contactPhone: dto.contactPhone ?? null,
        note: dto.note ?? null,
        actorUserId: user.id,
      }),
    );
    return CourierPickupResponseDto.fromDomain(pickup);
  }

  @Get()
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'A carrier account\'s courier pickups, newest first' })
  @ApiResponse({ status: 200, type: [CourierPickupResponseDto] })
  async list(@Query() query: ListCourierPickupsQueryDto): Promise<CourierPickupResponseDto[]> {
    const since = query.since ? new Date(query.since) : new Date(Date.now() - DAY_MS);
    const pickups = await this.pickups.listPickups(query.connectionId, since);
    return pickups.map((pickup) => CourierPickupResponseDto.fromDomain(pickup));
  }

  @Post(':id/refresh')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ask the carrier again about a pickup it has not answered yet' })
  @ApiResponse({ status: 200, type: CourierPickupResponseDto })
  async refresh(@Param('id') id: string): Promise<CourierPickupResponseDto> {
    return CourierPickupResponseDto.fromDomain(await this.run(() => this.pickups.refreshStatus(id)));
  }

  @Post(':id/retry')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a booking that got no carrier answer again, under the same reference' })
  @ApiResponse({ status: 200, type: CourierPickupResponseDto })
  @ApiResponse({ status: 409, description: 'The carrier does not dedupe a resend; check its panel first' })
  async retry(@Param('id') id: string): Promise<CourierPickupResponseDto> {
    return CourierPickupResponseDto.fromDomain(await this.run(() => this.pickups.retry(id)));
  }

  @Post(':id/cancel')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Call a booked courier off, where the carrier allows it' })
  @ApiResponse({ status: 200, type: CourierPickupResponseDto })
  @ApiResponse({ status: 422, description: 'The carrier does not allow cancelling' })
  async cancel(@Param('id') id: string): Promise<CourierPickupResponseDto> {
    return CourierPickupResponseDto.fromDomain(await this.run(() => this.pickups.cancel(id)));
  }

  @Post(':id/missed')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Record that the courier never came (or the carrier never answered), so the parcels can be booked again',
  })
  @ApiResponse({ status: 200, type: CourierPickupResponseDto })
  async missed(@Param('id') id: string): Promise<CourierPickupResponseDto> {
    return CourierPickupResponseDto.fromDomain(await this.run(() => this.pickups.markMissed(id)));
  }

  private async run<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  private toHttpException(error: unknown): unknown {
    if (error instanceof CourierPickupNotFoundException) {
      return codedHttpError(HttpStatus.NOT_FOUND, 'COURIER_PICKUP_NOT_FOUND', error.message, {
        pickupId: error.pickupId,
      });
    }
    if (error instanceof InvalidPickupBatchException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'PICKUP_BATCH_INVALID', error.message, {
        reason: error.reason,
      });
    }
    if (error instanceof ShipmentAlreadyInPickupException) {
      return codedHttpError(HttpStatus.CONFLICT, 'SHIPMENT_ALREADY_IN_PICKUP', error.message, {
        shipmentIds: error.shipmentIds.join(','),
      });
    }
    if (error instanceof PickupRetryNotSafeException) {
      return codedHttpError(HttpStatus.CONFLICT, 'PICKUP_RETRY_UNSAFE', error.message, {
        pickupId: error.pickupId,
        connectionId: error.connectionId,
      });
    }
    if (error instanceof PickupSchedulingNotSupportedException) {
      return codedHttpError(HttpStatus.UNPROCESSABLE_ENTITY, 'PICKUP_SCHEDULING_UNSUPPORTED', error.message, {
        connectionId: error.connectionId,
      });
    }
    if (error instanceof PickupCancellationNotSupportedException) {
      return codedHttpError(HttpStatus.UNPROCESSABLE_ENTITY, 'PICKUP_CANCELLATION_UNSUPPORTED', error.message, {
        connectionId: error.connectionId,
      });
    }
    if (error instanceof ShippingProviderRejectionException) {
      // Write-gated routes: the caller may read the carrier's own message.
      return codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'SHIPPING_PROVIDER_REJECTED',
        error.message,
        {
          provider: error.providerName,
          ...(error.providerCode !== null ? { providerCode: error.providerCode } : {}),
        },
        { providerCode: error.providerCode, details: error.providerDetails },
      );
    }
    return error;
  }
}

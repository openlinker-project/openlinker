/**
 * Unlinked Offers Controller (#4749)
 *
 * Marketplace offers without a product in OpenLinker: the list, its count for
 * the listings page, and the link a person makes. The link and the restart of the
 * orders that waited for the offer meet here because core `listings` must not
 * depend on the order services.
 *
 * Registered BEFORE `ListingsController` in the module, whose `GET :id` would
 * otherwise swallow these routes.
 *
 * @module apps/api/src/listings/http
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
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  OfferLinkRefusedException,
  UNLINKED_OFFERS_SERVICE_TOKEN,
  type IUnlinkedOffersService,
  type OfferLinkRefusalReason,
  type UnlinkedOffer,
} from '@openlinker/core/listings';
import {
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  type IOrderProvisioningResumeService,
} from '@openlinker/core/orders';
import type { ApiErrorCode } from '@openlinker/shared/errors';

import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  CountUnlinkedOffersQueryDto,
  LinkOfferRequestDto,
  LinkOfferResponseDto,
  ListUnlinkedOffersQueryDto,
  PaginatedUnlinkedOffersResponseDto,
  UnlinkedOffersCountResponseDto,
  type UnlinkedOfferDto,
} from './dto/unlinked-offers.dto';

const REFUSALS: Record<OfferLinkRefusalReason, { status: HttpStatus; code: ApiErrorCode }> = {
  'offer-not-found': { status: HttpStatus.NOT_FOUND, code: 'UNLINKED_OFFER_NOT_FOUND' },
  'variant-not-found': { status: HttpStatus.BAD_REQUEST, code: 'UNLINKED_OFFER_VARIANT_NOT_FOUND' },
  'offer-already-linked': { status: HttpStatus.CONFLICT, code: 'UNLINKED_OFFER_ALREADY_LINKED' },
};

@ApiTags('listings')
@ApiBearerAuth()
@Controller('listings')
export class UnlinkedOffersController {
  constructor(
    @Inject(UNLINKED_OFFERS_SERVICE_TOKEN)
    private readonly unlinkedOffers: IUnlinkedOffersService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly orderResume: IOrderProvisioningResumeService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('unlinked-offers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Marketplace offers without a product in OpenLinker' })
  @ApiResponse({ status: 200, type: PaginatedUnlinkedOffersResponseDto })
  async list(
    @Query() { limit = 20, offset = 0, ...filters }: ListUnlinkedOffersQueryDto
  ): Promise<PaginatedUnlinkedOffersResponseDto> {
    const page = await this.unlinkedOffers.list(filters, { limit, offset });
    return { items: page.items.map((offer) => this.toDto(offer)), total: page.total };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('unlinked-offers/count')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'How many marketplace offers have no product' })
  @ApiResponse({ status: 200, type: UnlinkedOffersCountResponseDto })
  async count(
    @Query() filters: CountUnlinkedOffersQueryDto
  ): Promise<UnlinkedOffersCountResponseDto> {
    return { total: await this.unlinkedOffers.count(filters) };
  }

  @Roles('admin', 'operator')
  @Post('connections/:connectionId/unlinked-offers/:externalOfferId/link')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Link an offer to a product',
    description:
      'Saves the link in OpenLinker and starts the orders that waited for this offer again. Nothing is written to the marketplace.',
  })
  @ApiResponse({ status: 200, type: LinkOfferResponseDto })
  @ApiResponse({ status: 404, description: 'OpenLinker does not know this offer' })
  @ApiResponse({ status: 409, description: 'The offer already has another product' })
  async link(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Param('externalOfferId') externalOfferId: string,
    @Body() { variantId }: LinkOfferRequestDto
  ): Promise<LinkOfferResponseDto> {
    try {
      await this.unlinkedOffers.link({ connectionId, externalOfferId, variantId });
    } catch (error) {
      if (error instanceof OfferLinkRefusedException) {
        const { status, code } = REFUSALS[error.reason];
        throw codedHttpError(status, code, error.message, { externalOfferId });
      }
      throw error;
    }
    const orders = await this.orderResume.resumeOrdersAwaitingOffer({
      connectionId,
      externalOfferId,
    });
    return { ordersEnqueued: orders.enqueued };
  }

  private toDto(offer: UnlinkedOffer): UnlinkedOfferDto {
    return {
      id: offer.id,
      connectionId: offer.connectionId,
      externalOfferId: offer.externalOfferId,
      name: offer.name,
      sku: offer.sku ?? offer.externalRef,
      barcode: offer.ean ?? offer.gtin,
      publicationStatus: offer.publicationStatus,
      reason: offer.reason,
      firstSeenAt: offer.firstSeenAt.toISOString(),
      lastSeenAt: offer.lastSeenAt.toISOString(),
    };
  }
}

/**
 * Shop Product Link Controller (#4729)
 *
 * Products that are in a shop already: check the shop, see what matches the catalogue,
 * approve the pairs and remove a link.
 *
 * @module apps/api/src/listings/http
 */
import {
  Body,
  Controller,
  Delete,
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
  SHOP_PRODUCT_LINK_SERVICE_TOKEN,
  ShopProductLinkBlockedException,
  ShopProductLinkBusyException,
  ShopProductLinkNotFoundException,
  type IShopProductLinkService,
  type ShopProductLinkView,
} from '@openlinker/core/listings';

import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  ApproveShopProductLinksDto,
  ListShopProductLinksQueryDto,
  ShopProductLinkApprovalResponseDto,
  ShopProductLinkAttentionDto,
  ShopProductLinkOverviewDto,
  ShopProductLinkRowDto,
  StartShopProductCheckDto,
} from './dto/shop-product-link.dto';

@ApiTags('listings')
@ApiBearerAuth()
@Controller('shop-product-links')
export class ShopProductLinkController {
  constructor(
    @Inject(SHOP_PRODUCT_LINK_SERVICE_TOKEN)
    private readonly links: IShopProductLinkService
  ) {}

  @Get('attention')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Shops whose last check found pairs that wait for an approval' })
  @ApiResponse({ status: 200, type: [ShopProductLinkAttentionDto] })
  listAttention(): Promise<ShopProductLinkAttentionDto[]> {
    return this.links.listAttention();
  }

  @Get('connections/:connectionId')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'The last check of one shop and how many products it matched' })
  @ApiResponse({ status: 200, type: ShopProductLinkOverviewDto })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getOverview(
    @Param('connectionId', ParseUUIDPipe) connectionId: string
  ): Promise<ShopProductLinkOverviewDto> {
    const { blocker, check, counts } = await this.links.getOverview(connectionId);
    return {
      blocker,
      counts,
      check: check && {
        checkId: check.checkId,
        phase: check.phase,
        readCount: check.readCount,
        startedAt: check.startedAt.toISOString(),
        finishedAt: check.finishedAt?.toISOString() ?? null,
        failedAt: check.failedAt?.toISOString() ?? null,
      },
    };
  }

  @Get('connections/:connectionId/links')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: 'Products of the shop, each beside the catalogue variants it matches' })
  @ApiResponse({ status: 200, type: [ShopProductLinkRowDto] })
  async list(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Query() { status, limit, offset }: ListShopProductLinksQueryDto
  ): Promise<ShopProductLinkRowDto[]> {
    return (await this.links.list(connectionId, { status, limit, offset })).map(toRow);
  }

  @Post('connections/:connectionId/check')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Read the products of the shop in the background' })
  @ApiResponse({ status: 202 })
  @ApiResponse({ status: 409, description: 'A check runs, or this shop cannot be checked' })
  async startCheck(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() { resume }: StartShopProductCheckDto
  ): Promise<void> {
    await withCodes(this.links.startCheck(connectionId, { resume: resume === true }));
  }

  @Post('connections/:connectionId/approve')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Link the given pairs' })
  @ApiResponse({ status: 200, type: ShopProductLinkApprovalResponseDto })
  @ApiResponse({ status: 409, description: 'A check or the linking runs' })
  approve(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Body() { links }: ApproveShopProductLinksDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ShopProductLinkApprovalResponseDto> {
    return withCodes(this.links.approve(connectionId, links, user.id));
  }

  @Post('connections/:connectionId/approve-all')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Link every clear pair in the background' })
  @ApiResponse({ status: 202 })
  @ApiResponse({ status: 409, description: 'A check or the linking runs' })
  async approveAll(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<void> {
    await withCodes(this.links.approveAllSuggested(connectionId, user.id));
  }

  @Delete('connections/:connectionId/links/:linkId')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a link. The product stays in the shop' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'No approved link has this id' })
  async unlink(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string
  ): Promise<void> {
    await withCodes(this.links.unlink(connectionId, linkId));
  }
}

function toRow({ link, variants }: ShopProductLinkView): ShopProductLinkRowDto {
  return {
    id: link.id,
    status: link.status,
    reason: link.status === 'unclear' ? link.reason : null,
    method: link.method,
    name: link.name,
    variantName: link.variantName,
    sku: link.sku,
    barcode: link.barcode,
    url: link.url,
    removable: link.status === 'linked' && link.approvedAt !== null,
    variants,
  };
}

async function withCodes<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ShopProductLinkBlockedException) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        error.blocker === 'no-master-catalogue'
          ? 'SHOP_PRODUCT_LINK_NEEDS_MASTER'
          : 'SHOP_PRODUCT_LINK_UNSUPPORTED',
        error.message
      );
    }
    if (error instanceof ShopProductLinkBusyException) {
      throw codedHttpError(HttpStatus.CONFLICT, 'SHOP_PRODUCT_LINK_BUSY', error.message);
    }
    if (error instanceof ShopProductLinkNotFoundException) {
      throw codedHttpError(HttpStatus.NOT_FOUND, 'SHOP_PRODUCT_LINK_NOT_FOUND', error.message);
    }
    throw error;
  }
}

/**
 * Buyer Blocklist Controller (#3597)
 *
 * Admin-only management of the values whose new orders are held for a fraud
 * review. A buyer account is given as an order number, because operators know
 * the order and not the channel's internal buyer id.
 *
 * @module apps/api/src/customers/http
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
  BUYER_BLOCKLIST_SERVICE_TOKEN,
  BuyerAccountUnknownError,
  BuyerBlocklistEntryNotFoundError,
  DuplicateBuyerBlocklistEntryError,
  IBuyerBlocklistService,
  InvalidBuyerBlocklistValueError,
} from '@openlinker/core/customers';
import type { AddBuyerBlocklistEntryInput, BuyerBlocklistEntry } from '@openlinker/core/customers';
import { IOrderRecordService, ORDER_RECORD_SERVICE_TOKEN } from '@openlinker/core/orders';
import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  AddBuyerBlocklistEntryDto,
  BuyerAccountQueryDto,
  BuyerAccountResponseDto,
  BuyerBlocklistEntryResponseDto,
} from './dto/buyer-blocklist.dto';

/** Enough to notice that one number exists in several shops. */
const ORDER_NUMBER_MATCH_LIMIT = 10;

@ApiBearerAuth()
@ApiTags('buyer-blocklist')
@Controller('buyer-blocklist')
export class BuyerBlocklistController {
  constructor(
    @Inject(BUYER_BLOCKLIST_SERVICE_TOKEN)
    private readonly blocklist: IBuyerBlocklistService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService
  ) {}

  @Roles('admin')
  @Get()
  @ApiOperation({ summary: 'List the buyer blocklist, newest first' })
  @ApiResponse({ status: 200, type: [BuyerBlocklistEntryResponseDto] })
  async list(): Promise<BuyerBlocklistEntryResponseDto[]> {
    return (await this.blocklist.list()).map(toDto);
  }

  @Roles('admin')
  @Get('buyer-account')
  @ApiOperation({ summary: 'The buyer account behind an order number' })
  @ApiResponse({ status: 200, type: BuyerAccountResponseDto })
  @ApiResponse({ status: 404, description: 'No order with this number.' })
  @ApiResponse({ status: 409, description: 'Several shops have an order with this number.' })
  @ApiResponse({ status: 422, description: 'The channel reports no buyer account.' })
  async findBuyerAccount(@Query() query: BuyerAccountQueryDto): Promise<BuyerAccountResponseDto> {
    const buyer = await this.resolveBuyer(query.orderNumber);
    try {
      return { connectionId: buyer.connectionId, account: await this.blocklist.findBuyerAccount(buyer) };
    } catch (error) {
      throw toHttpError(error);
    }
  }

  @Roles('admin')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Add an entry',
    description: 'Applies to orders that arrive from now on. Orders already here are not re-checked.',
  })
  @ApiResponse({ status: 201, type: BuyerBlocklistEntryResponseDto })
  @ApiResponse({ status: 409, description: 'The value is already on the list.' })
  @ApiResponse({ status: 422, description: 'Nothing in the value to compare orders by.' })
  async add(
    @Body() dto: AddBuyerBlocklistEntryDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<BuyerBlocklistEntryResponseDto> {
    const input = await this.toInput(dto);
    try {
      return toDto(
        await this.blocklist.add(input, dto.reason ?? null, {
          userId: user.id,
          username: user.username,
        })
      );
    } catch (error) {
      throw toHttpError(error);
    }
  }

  @Roles('admin')
  @Delete(':entryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove an entry',
    description: 'Orders it already held stay held until somebody releases them.',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404 })
  async remove(@Param('entryId', ParseUUIDPipe) entryId: string): Promise<void> {
    try {
      await this.blocklist.remove(entryId);
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private async toInput(dto: AddBuyerBlocklistEntryDto): Promise<AddBuyerBlocklistEntryInput> {
    // The DTO's conditional validation guarantees the field each type needs.
    if (dto.type === 'address') {
      return { type: 'address', address: dto.address as NonNullable<typeof dto.address> };
    }
    const value = dto.value as string;
    return dto.type === 'buyer-account'
      ? { type: 'buyer-account', ...(await this.resolveBuyer(value)) }
      : { type: dto.type, value };
  }

  private async resolveBuyer(
    orderNumber: string
  ): Promise<{ connectionId: string; internalCustomerId: string }> {
    const number = orderNumber.trim();
    const ids = await this.orders.findInternalIdsByOrderNumber(number, ORDER_NUMBER_MATCH_LIMIT);
    const buyers = new Map<string, { connectionId: string; internalCustomerId: string | null }>();
    for (const id of ids) {
      const order = await this.orders.getOrderRecord(id);
      if (!order) continue;
      buyers.set(`${order.sourceConnectionId}|${order.customerId ?? ''}`, {
        connectionId: order.sourceConnectionId,
        internalCustomerId: order.customerId,
      });
    }
    if (buyers.size === 0) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'BUYER_BLOCKLIST_ORDER_NOT_FOUND',
        `No order has the number ${number}`,
        { orderNumber: number }
      );
    }
    if (buyers.size > 1) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'BUYER_BLOCKLIST_ORDER_AMBIGUOUS',
        `Several shops have an order with the number ${number}`,
        { orderNumber: number }
      );
    }
    const [buyer] = buyers.values();
    if (buyer.internalCustomerId === null) {
      throw toHttpError(new BuyerAccountUnknownError(buyer.connectionId));
    }
    return { connectionId: buyer.connectionId, internalCustomerId: buyer.internalCustomerId };
  }
}

function toHttpError(error: unknown): unknown {
  if (error instanceof DuplicateBuyerBlocklistEntryError) {
    return codedHttpError(HttpStatus.CONFLICT, 'BUYER_BLOCKLIST_ENTRY_DUPLICATE', error.message);
  }
  if (error instanceof InvalidBuyerBlocklistValueError) {
    return codedHttpError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'BUYER_BLOCKLIST_VALUE_INVALID',
      error.message,
      { type: error.type }
    );
  }
  if (error instanceof BuyerAccountUnknownError) {
    return codedHttpError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'BUYER_BLOCKLIST_ACCOUNT_UNKNOWN',
      error.message,
      { connectionId: error.connectionId }
    );
  }
  if (error instanceof BuyerBlocklistEntryNotFoundError) {
    return codedHttpError(
      HttpStatus.NOT_FOUND,
      'BUYER_BLOCKLIST_ENTRY_NOT_FOUND',
      error.message,
      { entryId: error.entryId }
    );
  }
  return error;
}

function toDto(entry: BuyerBlocklistEntry): BuyerBlocklistEntryResponseDto {
  return {
    id: entry.id,
    type: entry.type,
    value: entry.value,
    valueHash: entry.valueHash,
    connectionId: entry.connectionId,
    reason: entry.reason,
    addedByUsername: entry.addedByUsername,
    createdAt: entry.createdAt.toISOString(),
  };
}

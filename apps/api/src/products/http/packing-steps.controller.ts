/**
 * Packing Steps Controller (#4370)
 *
 * The office stores "do this before the box closes" steps once per product, with
 * an optional per-variant override. Reads are for anyone who may see products;
 * writes are `admin` / `operator`. A rule violation is a coded 400 naming the
 * reason, never a message to parse.
 *
 * The routes are static-prefixed (`:id/packing-steps`) so they cannot be mistaken
 * for a product lookup by id. A variant route answers 404 when the variant
 * belongs to another product: the path names a parent and the service checks it.
 *
 * @module apps/api/src/products/http
 */
import { Body, Controller, Get, HttpStatus, Inject, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  InvalidPackingStepsError,
  PACKING_STEPS_SERVICE_TOKEN,
  ProductNotFoundError,
  ProductVariantNotFoundError,
  type IPackingStepsService,
  type PackingStep,
} from '@openlinker/core/products';
import { IsArray } from 'class-validator';

import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { productNotFound, productVariantNotFound } from './products-errors';

export class PackingStepDto {
  @ApiProperty() text!: string;
}

export class PackingStepsDto {
  @ApiProperty({ type: [PackingStepDto], description: 'At most nine steps, each 1-120 characters' })
  @IsArray()
  steps!: unknown[];
}

export class PackingStepsResponseDto {
  @ApiProperty({ type: [PackingStepDto] }) steps!: PackingStepDto[];
}

@ApiBearerAuth()
@ApiTags('products')
@Controller('products')
export class PackingStepsController {
  constructor(
    @Inject(PACKING_STEPS_SERVICE_TOKEN)
    private readonly packingSteps: IPackingStepsService
  ) {}

  @Get(':productId/packing-steps')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: "A product's packing steps" })
  @ApiResponse({ status: 200, type: PackingStepsResponseDto })
  async getProductSteps(@Param('productId') productId: string): Promise<PackingStepsResponseDto> {
    const steps = await this.packingSteps.getProductSteps(productId);
    if (steps === null) throw productNotFound(productId);
    return { steps };
  }

  @Put(':productId/packing-steps')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: "Replace a product's packing steps",
    description:
      'OpenLinker-owned: a product sync never touches them. At most nine steps (keys 1-9 on the bench), ' +
      'each 1-120 characters; `PACKING_STEPS_INVALID` names the broken rule.',
  })
  @ApiResponse({ status: 200, type: PackingStepsResponseDto })
  async setProductSteps(
    @Param('productId') productId: string,
    @Body() body: PackingStepsDto
  ): Promise<PackingStepsResponseDto> {
    return await this.write(
      () => this.packingSteps.setProductSteps(productId, body.steps),
      () => productNotFound(productId)
    );
  }

  @Get(':productId/variants/:variantId/packing-steps')
  @Roles('admin', 'operator', 'viewer')
  @ApiOperation({ summary: "A variant's own packing steps (empty = it uses its product's)" })
  @ApiResponse({ status: 200, type: PackingStepsResponseDto })
  async getVariantSteps(
    @Param('productId') productId: string,
    @Param('variantId') variantId: string
  ): Promise<PackingStepsResponseDto> {
    const steps = await this.packingSteps.getVariantSteps(productId, variantId);
    if (steps === null) throw productVariantNotFound(variantId, `Variant not found: ${variantId}`);
    return { steps };
  }

  @Put(':productId/variants/:variantId/packing-steps')
  @Roles('admin', 'operator')
  @ApiOperation({
    summary: "Replace a variant's own packing steps",
    description: 'A non-empty list overrides the product\'s steps for this variant; an empty one removes the override.',
  })
  @ApiResponse({ status: 200, type: PackingStepsResponseDto })
  async setVariantSteps(
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
    @Body() body: PackingStepsDto
  ): Promise<PackingStepsResponseDto> {
    return await this.write(
      () => this.packingSteps.setVariantSteps(productId, variantId, body.steps),
      () => productVariantNotFound(variantId, `Variant not found: ${variantId}`)
    );
  }

  private async write(
    run: () => Promise<PackingStep[]>,
    notFound: () => Error
  ): Promise<PackingStepsResponseDto> {
    try {
      return { steps: await run() };
    } catch (error) {
      if (error instanceof InvalidPackingStepsError) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'PACKING_STEPS_INVALID',
          'These packing steps are not valid',
          { reason: error.reason }
        );
      }
      if (error instanceof ProductNotFoundError || error instanceof ProductVariantNotFoundError) {
        throw notFound();
      }
      throw error;
    }
  }
}

/**
 * Packing Steps Controller Unit Tests (#4370)
 *
 * @module apps/api/src/products/http
 */
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import {
  ProductNotFoundError,
  ProductVariantNotFoundError,
  type IPackingStepsService,
} from '@openlinker/core/products';

import { PackingStepsController } from './packing-steps.controller';

function build(overrides: Partial<IPackingStepsService>) {
  return new PackingStepsController(overrides as IPackingStepsService);
}

function codeOf(error: unknown): unknown {
  return error instanceof HttpException ? (error.getResponse() as { code?: unknown }).code : undefined;
}

describe('PackingStepsController', () => {
  it('should pass the product from the path to the variant write', async () => {
    const setVariantSteps = jest.fn().mockResolvedValue([{ text: 'Wrap' }]);

    await build({ setVariantSteps }).setVariantSteps('p1', 'v1', { steps: [{ text: 'Wrap' }] });

    expect(setVariantSteps).toHaveBeenCalledWith('p1', 'v1', [{ text: 'Wrap' }]);
  });

  it('should answer a variant 404 for a typed variant not-found', async () => {
    const controller = build({
      setVariantSteps: jest.fn().mockRejectedValue(new ProductVariantNotFoundError('v1')),
    });

    const error = await controller.setVariantSteps('p1', 'v1', { steps: [] }).catch((e: unknown) => e);

    expect(codeOf(error)).toBe('PRODUCT_VARIANT_NOT_FOUND');
  });

  it('should answer a product 404 for a typed product not-found', async () => {
    const controller = build({
      setProductSteps: jest.fn().mockRejectedValue(new ProductNotFoundError('p1')),
    });

    const error = await controller.setProductSteps('p1', { steps: [] }).catch((e: unknown) => e);

    expect(codeOf(error)).toBe('PRODUCT_NOT_FOUND');
  });

  it('should not turn an unrelated "not found" error into a 404', async () => {
    const raw = new Error('relation "x" not found');
    const controller = build({ setProductSteps: jest.fn().mockRejectedValue(raw) });

    await expect(controller.setProductSteps('p1', { steps: [] })).rejects.toBe(raw);
  });

  it('should answer a variant 404 on a read of a variant of another product', async () => {
    const controller = build({ getVariantSteps: jest.fn().mockResolvedValue(null) });

    const error = await controller.getVariantSteps('p1', 'v1').catch((e: unknown) => e);

    expect(codeOf(error)).toBe('PRODUCT_VARIANT_NOT_FOUND');
  });
});

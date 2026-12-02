/**
 * Packing Steps Service Unit Tests (#4370)
 *
 * @module libs/core/src/products/application/services
 */
import { ProductNotFoundError } from '../../domain/exceptions/product-not-found.error';
import { ProductVariantNotFoundError } from '../../domain/exceptions/product-variant-not-found.error';
import type { ProductRepositoryPort } from '../../domain/ports/product-repository.port';
import type { ProductVariantRepositoryPort } from '../../domain/ports/product-variant-repository.port';
import { PackingStepsService } from './packing-steps.service';

function build(variantProductId: string | null = 'p1') {
  const products = { setPackingSteps: jest.fn().mockResolvedValue(false) };
  const variants = {
    findById: jest
      .fn()
      .mockResolvedValue(variantProductId === null ? null : { id: 'v1', productId: variantProductId }),
    setPackingSteps: jest.fn().mockResolvedValue(true),
    getPackingSteps: jest.fn().mockResolvedValue([{ text: 'Wrap' }]),
  };
  const service = new PackingStepsService(
    products as unknown as ProductRepositoryPort,
    variants as unknown as ProductVariantRepositoryPort
  );
  return { service, products, variants };
}

const steps = [{ text: 'Wrap' }];

describe('PackingStepsService', () => {
  it('should throw a typed error when the product does not exist', async () => {
    const { service } = build();

    await expect(service.setProductSteps('nope', steps)).rejects.toBeInstanceOf(ProductNotFoundError);
  });

  it('should write a variant that belongs to the product in the path', async () => {
    const { service, variants } = build('p1');

    await expect(service.setVariantSteps('p1', 'v1', steps)).resolves.toEqual(steps);
    expect(variants.setPackingSteps).toHaveBeenCalledWith('v1', steps);
  });

  it.each([
    ['belongs to another product', 'other'],
    ['does not exist', null],
  ])('should refuse to write a variant that %s', async (_label, owner) => {
    const { service, variants } = build(owner);

    await expect(service.setVariantSteps('p1', 'v1', steps)).rejects.toBeInstanceOf(
      ProductVariantNotFoundError
    );
    expect(variants.setPackingSteps).not.toHaveBeenCalled();
  });

  it('should read nothing for a variant of another product', async () => {
    const { service, variants } = build('other');

    await expect(service.getVariantSteps('p1', 'v1')).resolves.toBeNull();
    expect(variants.getPackingSteps).not.toHaveBeenCalled();
  });
});

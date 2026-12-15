/**
 * Source Order DTOs - validation spec (#4458)
 *
 * A whitespace-only reference must be refused at the boundary: past it, the
 * service trims it to an empty string and a source without a reference
 * resolver would be asked for an order with no id.
 *
 * @module apps/api/src/orders/http/dto
 */
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { SourceOrderReferenceDto } from './source-order.dto';

describe('SourceOrderReferenceDto', () => {
  const build = (payload: Record<string, unknown>): SourceOrderReferenceDto =>
    plainToInstance(SourceOrderReferenceDto, payload);

  it('should trim the reference before validating it', async () => {
    const dto = build({ reference: '  3e895572-9297-4d80-b151-353deb95bff6 ' });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
    expect(dto.reference).toBe('3e895572-9297-4d80-b151-353deb95bff6');
  });

  it('should reject a reference made only of whitespace', async () => {
    const errors = await validate(build({ reference: '   ' }));

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('reference');
  });

  it('should reject a reference longer than 200 characters', async () => {
    const errors = await validate(build({ reference: 'x'.repeat(201) }));

    expect(errors.map((e) => e.property)).toContain('reference');
  });
});

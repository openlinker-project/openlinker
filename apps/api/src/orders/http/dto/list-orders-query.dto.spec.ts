/**
 * Orders list query DTO — the `paymentStatus` filter (#4439)
 *
 * The filter arrives as `?paymentStatus=paid,cod` or as a repeated key. These
 * specs pin both spellings to one array, and prove an unknown value is a 400
 * rather than silently dropped - a dropped value would widen the list without
 * the operator noticing.
 *
 * @module apps/api/src/orders/http/dto
 */
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ListOrdersQueryDto } from './list-orders-query.dto';

async function parse(
  query: Record<string, unknown>
): Promise<{ dto: ListOrdersQueryDto; errors: string[] }> {
  const dto = plainToInstance(ListOrdersQueryDto, query);
  const errors = await validate(dto);
  return { dto, errors: errors.map((error) => error.property) };
}

describe('ListOrdersQueryDto — paymentStatus', () => {
  it('should split a comma list into statuses', async () => {
    const { dto, errors } = await parse({ paymentStatus: 'paid, cod' });

    expect(errors).toEqual([]);
    expect(dto.paymentStatus).toEqual(['paid', 'cod']);
  });

  it('should accept the key repeated', async () => {
    const { dto, errors } = await parse({ paymentStatus: ['awaiting', 'refunded'] });

    expect(errors).toEqual([]);
    expect(dto.paymentStatus).toEqual(['awaiting', 'refunded']);
  });

  it('should reject an unknown status', async () => {
    const { errors } = await parse({ paymentStatus: 'paid,partially_paid' });

    expect(errors).toContain('paymentStatus');
  });

  it('should leave the filter off when the param is absent or empty', async () => {
    expect((await parse({})).dto.paymentStatus).toBeUndefined();
    expect((await parse({ paymentStatus: '' })).dto.paymentStatus).toBeUndefined();
  });
});

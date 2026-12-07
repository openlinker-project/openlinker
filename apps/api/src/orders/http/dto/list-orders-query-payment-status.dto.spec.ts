/**
 * ListOrdersQueryDto `paymentStatus` validation spec (#4440)
 *
 * The param arrives comma-separated or repeated and each value is checked
 * against the closed `PaymentStatusValues` union, so a typo is a 400 rather
 * than a silently unfiltered list.
 *
 * @module apps/api/src/orders/http/dto
 */
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { ListOrdersQueryDto } from './list-orders-query.dto';

const build = (payload: Record<string, unknown>): ListOrdersQueryDto =>
  plainToInstance(ListOrdersQueryDto, payload);

describe('ListOrdersQueryDto.paymentStatus', () => {
  it('should split a comma-separated value into a list when it is valid', async () => {
    const dto = build({ paymentStatus: 'paid, cod' });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.paymentStatus).toEqual(['paid', 'cod']);
  });

  it('should accept the repeated form when the param is given twice', async () => {
    const dto = build({ paymentStatus: ['paid', 'awaiting'] });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.paymentStatus).toEqual(['paid', 'awaiting']);
  });

  it('should reject a value outside the closed union', async () => {
    const errors = await validate(build({ paymentStatus: 'paid,foo' }));

    expect(errors.map((e) => e.property)).toContain('paymentStatus');
  });

  it('should leave the field undefined when the param is absent', async () => {
    const dto = build({});

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.paymentStatus).toBeUndefined();
  });
});

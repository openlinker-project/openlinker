/**
 * Buyer messages request DTO validation (#3608 review)
 *
 * @module apps/api/src/buyer-messages/http/dto
 */
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { OrderMessageTypeBodyDto } from './buyer-messages-query.dto';

const errorsOf = (body: Record<string, unknown>): string[] =>
  validateSync(plainToInstance(OrderMessageTypeBodyDto, body)).map((e) => e.property);

describe('OrderMessageTypeBodyDto', () => {
  it('should accept a type with no coverage', () => {
    expect(errorsOf({ typeId: 'sendInvoice' })).toEqual([]);
  });

  it('should accept ISO coverage dates in order', () => {
    expect(
      errorsOf({ typeId: 'warranty', coverageStartDate: '2026-12-01', coverageEndDate: '2027-12-01' })
    ).toEqual([]);
  });

  it('should refuse a date that is not ISO 8601', () => {
    expect(
      errorsOf({ typeId: 'warranty', coverageStartDate: 'next monday', coverageEndDate: '2027-12-01' })
    ).toEqual(['coverageStartDate']);
  });

  it('should refuse one coverage date without the other', () => {
    expect(errorsOf({ typeId: 'warranty', coverageStartDate: '2026-12-01' })).toEqual(['coverageEndDate']);
  });

  it('should refuse an end before the start', () => {
    expect(
      errorsOf({ typeId: 'warranty', coverageStartDate: '2027-12-01', coverageEndDate: '2026-12-01' })
    ).toEqual(['coverageEndDate']);
  });

  it('should refuse a type id longer than 100 characters', () => {
    expect(errorsOf({ typeId: 'x'.repeat(101) })).toEqual(['typeId']);
  });
});

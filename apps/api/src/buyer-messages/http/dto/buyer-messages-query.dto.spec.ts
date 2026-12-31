/**
 * Buyer messages request DTO validation (#3608 review)
 *
 * @module apps/api/src/buyer-messages/http/dto
 */
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { OrderEmailBodyDto, OrderMessageTypeBodyDto } from './buyer-messages-query.dto';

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

describe('OrderEmailBodyDto', () => {
  const VALID = {
    requestId: '7c2b0a52-2b62-4d6a-9d2b-1f3c0d1e2f30',
    subject: 'Order KP9MDQM',
    text: 'Hello,\nyour parcel leaves today.',
  };
  const invalid = (patch: Record<string, unknown>): string[] =>
    validateSync(plainToInstance(OrderEmailBodyDto, { ...VALID, ...patch })).map((e) => e.property);

  it('should accept a one-line subject and a text with line breaks', () => {
    expect(invalid({})).toEqual([]);
  });

  it.each(['Order\r\nBcc: someone@example.com', 'Order\nmore', '   ', 'x'.repeat(201)])(
    'should refuse the subject %j',
    (subject) => {
      expect(invalid({ subject })).toEqual(['subject']);
    }
  );

  it('should refuse a blank text, a text over the limit and a request id that is not a uuid', () => {
    expect(invalid({ text: ' \n ' })).toEqual(['text']);
    expect(invalid({ text: 'x'.repeat(5001) })).toEqual(['text']);
    expect(invalid({ requestId: 'again' })).toEqual(['requestId']);
  });
});

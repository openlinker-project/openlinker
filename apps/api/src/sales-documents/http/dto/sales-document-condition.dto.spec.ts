/**
 * SalesDocumentConditionDto - #4437 fields
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { SalesDocumentConditionDto } from './sales-document-condition.dto';

function dto(fields: Partial<SalesDocumentConditionDto>): SalesDocumentConditionDto {
  return Object.assign(new SalesDocumentConditionDto(), fields);
}

describe('SalesDocumentConditionDto (#4437)', () => {
  it('round-trips each new field', () => {
    const conditions: Partial<SalesDocumentConditionDto>[] = [
      { field: 'sourceConnection', op: 'notIn', values: ['conn-a', 'conn-b'] },
      { field: 'paymentMethod', op: 'in', values: ['cash_on_delivery'] },
      { field: 'buyerWantsInvoice', op: 'eq', boolValue: true },
      { field: 'orderCurrency', op: 'eq', stringValue: 'EUR' },
    ];
    for (const raw of conditions) {
      const domain = SalesDocumentConditionDto.toDomain(dto(raw));
      expect(SalesDocumentConditionDto.toDomain(SalesDocumentConditionDto.fromDomain(domain))).toEqual(domain);
    }
  });

  it('uppercases a currency', () => {
    expect(SalesDocumentConditionDto.toDomain(dto({ field: 'orderCurrency', op: 'eq', stringValue: ' eur ' }))).toEqual({
      field: 'orderCurrency',
      op: 'eq',
      value: 'EUR',
    });
  });

  it('trims and de-duplicates connection ids', () => {
    expect(
      SalesDocumentConditionDto.toDomain(
        dto({ field: 'sourceConnection', op: 'in', values: [' conn-a ', 'conn-a', 'conn-b'] }),
      ),
    ).toEqual({ field: 'sourceConnection', op: 'in', values: ['conn-a', 'conn-b'] });
  });

  it.each<Partial<SalesDocumentConditionDto>>([
    { field: 'sourceConnection', op: 'in' },
    { field: 'sourceConnection', op: 'eq', values: ['conn-a'] },
    { field: 'paymentMethod', op: 'in', values: ['unknown'] },
    { field: 'paymentMethod', op: 'notIn', values: ['online'] },
    { field: 'buyerWantsInvoice', op: 'eq' },
    { field: 'orderCurrency', op: 'eq', stringValue: 'EURO' },
    { field: 'sourceConnection', op: 'in', values: ['conn-a', '   '] },
    { field: 'sourceConnection', op: 'notIn', values: ['00000000-0000-0000-0000-000000000000'] },
    { field: 'buyerWantsInvoice', op: 'in', boolValue: true },
    { field: 'orderCurrency', op: 'gte', stringValue: 'EUR' },
  ])('refuses %p with a coded 400', (raw) => {
    expect(() => SalesDocumentConditionDto.toDomain(dto(raw))).toThrow(
      expect.objectContaining({ status: 400 }) as unknown as Error,
    );
  });
});

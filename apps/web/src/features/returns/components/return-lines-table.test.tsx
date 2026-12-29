/**
 * Return lines table: how a line's reason reads (#4624).
 *
 * @module apps/web/src/features/returns/components
 */
import { describe, expect, it } from 'vitest';
import { describeReturnLineReason } from './return-lines-table';

describe('describeReturnLineReason (#4624)', () => {
  const reasons = { other: 'Inny powód', withdrawal: 'Kupujący zmienił zdanie' };

  it('should prefer the label the source sent', () => {
    expect(
      describeReturnLineReason(
        { reason: 'other', sourceReasonCode: 'SIZE_TOO_SMALL', sourceReasonLabel: 'Za mały rozmiar' },
        reasons,
      ),
    ).toBe('Za mały rozmiar');
  });

  it('should show the category with the source code beside it', () => {
    expect(
      describeReturnLineReason({ reason: 'other', sourceReasonCode: 'DONT_LIKE_IT', sourceReasonLabel: null }, reasons),
    ).toBe('Inny powód (DONT_LIKE_IT)');
  });

  it('should show the category alone when the source sent no code', () => {
    expect(describeReturnLineReason({ reason: 'withdrawal' }, reasons)).toBe('Kupujący zmienił zdanie');
  });
});

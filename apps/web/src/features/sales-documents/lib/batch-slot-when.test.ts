/**
 * batchSlotWhen - unit tests
 *
 * @module features/sales-documents/lib
 */
import { describe, expect, it } from 'vitest';
import { batchSlotWhen } from './batch-slot-when';

const copy = { slotToday: 'dziś o {time}', slotTomorrow: 'jutro o {time}', slotOn: '{date} o {time}' };
const format = {
  time: (iso: string): string => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  },
  date: (iso: string): string => `${new Date(iso).getDate()} gru`,
};
const now = new Date(2026, 11, 7, 14, 30);

describe('batchSlotWhen', () => {
  it('should say "dziś" when the slot is later today', () => {
    expect(batchSlotWhen(new Date(2026, 11, 7, 23, 0).toISOString(), now, copy, format)).toBe('dziś o 23:00');
  });

  it('should say "jutro" when the slot is tomorrow', () => {
    expect(batchSlotWhen(new Date(2026, 11, 8, 23, 0).toISOString(), now, copy, format)).toBe('jutro o 23:00');
  });

  it('should name the date when the slot is further away', () => {
    expect(batchSlotWhen(new Date(2026, 11, 31, 23, 0).toISOString(), now, copy, format)).toBe('31 gru o 23:00');
  });
});

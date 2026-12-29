/**
 * When the next batch runs, said the way a person says it (#4437): "dziś o 23:00", "jutro o 23:00",
 * otherwise the date and the hour. Today and tomorrow are the reader's own calendar days.
 *
 * @module features/sales-documents/lib
 */
import { interpolate } from '../../../shared/i18n';

export interface BatchSlotCopy {
  slotToday: string;
  slotTomorrow: string;
  slotOn: string;
}

export interface BatchSlotFormat {
  date: (iso: string) => string;
  time: (iso: string) => string;
}

const dayKey = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function batchSlotWhen(slotAt: string, now: Date, copy: BatchSlotCopy, format: BatchSlotFormat): string {
  const slot = new Date(slotAt);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const time = format.time(slotAt);
  if (dayKey(slot) === dayKey(now)) return interpolate(copy.slotToday, { time });
  if (dayKey(slot) === dayKey(tomorrow)) return interpolate(copy.slotTomorrow, { time });
  return interpolate(copy.slotOn, { date: format.date(slotAt), time });
}

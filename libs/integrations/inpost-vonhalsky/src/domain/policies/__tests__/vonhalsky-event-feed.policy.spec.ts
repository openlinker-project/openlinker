/**
 * InPost Von Halsky Event Feed Policy - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import type { VonHalskyEvent } from '../../types/vonhalsky-event.types';
import {
  advanceVonHalskyEventPosition,
  formatVonHalskyEventCursor,
  isVonHalskyEventPositionExpired,
  isVonHalskyEventTaken,
  readVonHalskyEventCursor,
  refreshIdleVonHalskyEventPosition,
  takeVonHalskyEvents,
} from '../vonhalsky-event-feed.policy';

const NOW = new Date('2026-12-31T12:00:00.000Z');

function event(id: string, subjectId: string, occurredAt: string | null = null): VonHalskyEvent {
  return { id, subjectId, subjectExternalId: null, type: 'UPDATED', occurredAt };
}

describe('InPost Von Halsky event feed policy', () => {
  describe('cursor', () => {
    it('should read back what it writes', () => {
      const position = { at: '2026-12-31T10:00:00.000Z', eventId: 'event-7' };
      expect(readVonHalskyEventCursor(formatVonHalskyEventCursor(position))).toEqual(position);
    });

    it('should read a cursor without an event id', () => {
      expect(readVonHalskyEventCursor('2026-12-31T10:00:00.000Z|')).toEqual({
        at: '2026-12-31T10:00:00.000Z',
        eventId: null,
      });
    });

    it.each([null, undefined, '', 'event-7', '2026-12-31|event-7', 'x|y|z', '2026-12-31T10:00:00.000Z|a b'])(
      'should not read %p',
      (cursor) => {
        expect(readVonHalskyEventCursor(cursor)).toBeNull();
      },
    );
  });

  describe('age', () => {
    it('should call a position older than 72 hours expired', () => {
      expect(
        isVonHalskyEventPositionExpired({ at: '2026-12-28T11:59:59.000Z', eventId: 'e' }, NOW),
      ).toBe(true);
      expect(
        isVonHalskyEventPositionExpired({ at: '2026-12-28T12:00:00.000Z', eventId: 'e' }, NOW),
      ).toBe(false);
    });

    it('should move the time of an idle position only once a day', () => {
      const fresh = { at: '2026-12-31T00:00:00.000Z', eventId: 'e' };
      const old = { at: '2026-12-30T12:00:00.000Z', eventId: 'e' };
      expect(refreshIdleVonHalskyEventPosition(fresh, NOW)).toBe(fresh);
      expect(refreshIdleVonHalskyEventPosition(old, NOW)).toEqual({ at: NOW.toISOString(), eventId: 'e' });
    });
  });

  describe('boundary', () => {
    const position = { at: '2026-12-31T10:00:00.000Z', eventId: 'event-7' };

    it('should stop at the event of the position', () => {
      expect(isVonHalskyEventTaken(event('event-7', 'o', '2026-12-31T11:00:00.000Z'), position)).toBe(true);
    });

    it('should stop at an event older than the position by more than the clock tolerance', () => {
      expect(isVonHalskyEventTaken(event('e', 'o', '2026-12-31T09:54:59.000Z'), position)).toBe(true);
      expect(isVonHalskyEventTaken(event('e', 'o', '2026-12-31T09:55:01.000Z'), position)).toBe(false);
    });

    it('should not stop at an event without a time', () => {
      expect(isVonHalskyEventTaken(event('e', 'o'), position)).toBe(false);
    });
  });

  describe('takeVonHalskyEvents', () => {
    const newestFirst = [event('e4', 'b'), event('e3', 'c'), event('e2', 'a'), event('e1', 'a')];

    it('should take every event when the subjects fit', () => {
      const { latest, last } = takeVonHalskyEvents(newestFirst, 10);
      expect([...latest.keys()]).toEqual(['a', 'c', 'b']);
      expect(latest.get('a')?.id).toBe('e2');
      expect(last?.id).toBe('e4');
    });

    it('should stop before the first subject over the limit, oldest first', () => {
      const { latest, last } = takeVonHalskyEvents(newestFirst, 1);
      expect([...latest.keys()]).toEqual(['a']);
      expect(last?.id).toBe('e2');
    });

    it('should take nothing from no events', () => {
      expect(takeVonHalskyEvents([], 5)).toEqual({ latest: new Map(), last: null });
    });
  });

  describe('advanceVonHalskyEventPosition', () => {
    it('should keep the newer of the two times', () => {
      const previous = { at: '2026-12-31T11:00:00.000Z', eventId: 'e1' };
      expect(advanceVonHalskyEventPosition(previous, event('e2', 'o', '2026-12-31T10:00:00.000Z'), NOW)).toEqual({
        at: '2026-12-31T11:00:00.000Z',
        eventId: 'e2',
      });
      expect(advanceVonHalskyEventPosition(previous, event('e2', 'o', '2026-12-31T11:30:00.000Z'), NOW)).toEqual({
        at: '2026-12-31T11:30:00.000Z',
        eventId: 'e2',
      });
    });

    it('should use now when no time is known', () => {
      expect(advanceVonHalskyEventPosition(null, event('e2', 'o'), NOW)).toEqual({
        at: NOW.toISOString(),
        eventId: 'e2',
      });
    });
  });
});

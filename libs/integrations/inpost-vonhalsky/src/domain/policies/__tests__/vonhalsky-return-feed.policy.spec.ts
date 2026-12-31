/**
 * InPost Von Halsky Return Feed Policy - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import {
  formatVonHalskyReturnFeedCursor,
  isVonHalskyReturnListDue,
  readVonHalskyReturnFeedCursor,
} from '../vonhalsky-return-feed.policy';

const AT = '2026-12-31T11:50:00.000Z';
const LISTED_AT = '2026-12-31T11:55:00.000Z';

describe('InPost Von Halsky return feed policy', () => {
  it.each([
    [`${AT}|e-1|${LISTED_AT}`, { position: { at: AT, eventId: 'e-1' }, listedAt: LISTED_AT }],
    [`${AT}||${LISTED_AT}`, { position: { at: AT, eventId: null }, listedAt: LISTED_AT }],
  ])('should read and write the cursor %s', (cursor, expected) => {
    expect(readVonHalskyReturnFeedCursor(cursor)).toEqual(expected);
    expect(formatVonHalskyReturnFeedCursor(expected)).toBe(cursor);
  });

  it.each([
    ['no cursor', null],
    ['an empty cursor', ' '],
    ['an event cursor without the list time', `${AT}|e-1`],
    ['a list time that is not an instant', `${AT}|e-1|yesterday`],
    ['an event time that is not an instant', `soon|e-1|${LISTED_AT}`],
  ])('should not read %s', (_name, cursor) => {
    expect(readVonHalskyReturnFeedCursor(cursor)).toBeNull();
  });

  it.each([
    ['5 minutes ago', '2026-12-31T11:55:00.000Z', false],
    ['15 minutes ago', '2026-12-31T11:45:00.000Z', true],
    ['in the future', '2026-12-31T13:00:00.000Z', true],
  ])('should say if the full list is due when it ran %s', (_name, listedAt, due) => {
    expect(isVonHalskyReturnListDue(listedAt, new Date('2026-12-31T12:00:00.000Z'))).toBe(due);
  });
});

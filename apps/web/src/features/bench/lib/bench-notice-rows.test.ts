import { describe, expect, it } from 'vitest';
import { toNoticeRows } from './bench-notice-rows';

const at = '2026-12-30T08:00:00.000Z';
const stateOf = (state: string): unknown =>
  toNoticeRows({ channel: null, channels: [{ connectionId: 'c', role: 'source', state, at }] })[0]?.state;

describe('toNoticeRows', () => {
  it.each(['pending', 'ok', 'rejected', 'retry', 'unsupported', 'awaiting-link', 'linked', 'not-linked'])(
    'should pass on the state %s',
    (state) => {
      expect(stateOf(state)).toBe(state);
    },
  );

  it('should read a state from a newer server as no answer yet', () => {
    expect(stateOf('teleported')).toBeNull();
  });
});

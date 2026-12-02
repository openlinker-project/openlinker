/**
 * The gesture log's reuse rule (#4351)
 *
 * A scan whose request ended without an answer keeps its id, and the next
 * gesture on the SAME line sends that id again, so the server's dedupe makes a
 * recorded-but-unanswered scan count once. Anything else mints a new id.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  beginGesture,
  listPendingGestures,
  markGestureUnanswered,
  resetGestureLogForTests,
  settleGesture,
} from './scanner-gesture-log';

describe('scanner gesture log (#4351)', () => {
  beforeEach(() => {
    resetGestureLogForTests();
  });

  it('should reuse the id of an unanswered gesture for the next gesture on the same line', () => {
    const first = beginGesture('line-a', 1);
    markGestureUnanswered(first.gestureId);

    const second = beginGesture('line-a', 2);

    expect(second.gestureId).toBe(first.gestureId);
    expect(listPendingGestures()).toHaveLength(1);
  });

  it('should mint a new id for a different line', () => {
    const first = beginGesture('line-a', 1);
    markGestureUnanswered(first.gestureId);

    const other = beginGesture('line-b', 2);

    expect(other.gestureId).not.toBe(first.gestureId);
  });

  it('should mint a new id while the first request is merely in flight', () => {
    const first = beginGesture('line-a', 1);

    const second = beginGesture('line-a', 2);

    expect(second.gestureId).not.toBe(first.gestureId);
  });

  it('should mint a new id once the unanswered gesture has been answered', () => {
    const first = beginGesture('line-a', 1);
    markGestureUnanswered(first.gestureId);
    settleGesture(first.gestureId);

    const second = beginGesture('line-a', 2);

    expect(second.gestureId).not.toBe(first.gestureId);
  });
});

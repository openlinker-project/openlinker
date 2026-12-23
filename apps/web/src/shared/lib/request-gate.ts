/**
 * Request gate
 *
 * Lets at most `limit` tasks hold a slot and starts the others in order. Used
 * for pictures: the API answers them one by one at the shop's pace, and a
 * browser opens only about six connections per host, so a page of thumbnails
 * asked for at once would leave no connection for the page's own data.
 *
 * @module apps/web/src/shared/lib
 */
export interface RequestGate {
  /**
   * Calls `start` when a slot is free, at once when one already is. The
   * returned function gives the slot back, or leaves the queue when the task
   * has not started. Calling it again does nothing.
   */
  enter(start: () => void): () => void;
}

export function createRequestGate(limit: number): RequestGate {
  let active = 0;
  const queue: (() => void)[] = [];

  const startNext = (): void => {
    while (active < limit) {
      const next = queue.shift();
      if (!next) return;
      active += 1;
      next();
    }
  };

  return {
    enter(start) {
      let left = false;
      queue.push(start);
      startNext();
      return () => {
        if (left) return;
        left = true;
        const queuedAt = queue.indexOf(start);
        if (queuedAt >= 0) {
          queue.splice(queuedAt, 1);
          return;
        }
        active -= 1;
        startNext();
      };
    },
  };
}

/**
 * Pins `PRICE_PUBLISH_CLAIM_WINDOW_MS` to the runner's own retry settings: a
 * claim must not expire while its publish job can still be retried (#3152).
 *
 * @module apps/worker/src/sync/__tests__
 */
import { PRICE_PUBLISH_CLAIM_WINDOW_MS } from '@openlinker/core/listings';
import {
  MAX_DEFERRED_TOTAL_SECONDS_DEFAULT,
  calculateRetryBackoffSeconds,
} from '../job-failure-policy';

/** The `sync_jobs` default, which the price publish enqueue does not override. */
const MAX_ATTEMPTS = 10;

describe('price publish claim window', () => {
  it('should outlast the retry ladder and the deferral budget when the publish job keeps failing', () => {
    let seconds = MAX_DEFERRED_TOTAL_SECONDS_DEFAULT;
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      seconds += calculateRetryBackoffSeconds(attempt);
    }
    expect(PRICE_PUBLISH_CLAIM_WINDOW_MS).toBeGreaterThan(seconds * 1000);
  });
});

import {
  RateLimitAbortedError,
  RateLimitTimeoutError,
  findRateLimitWaitError,
} from '../rate-limiter.errors';

function wrap(cause: unknown, layers: number): Error {
  let error = cause;
  for (let i = 0; i < layers; i += 1) {
    error = new Error(`layer ${i}`, { cause: error });
  }
  return error as Error;
}

describe('findRateLimitWaitError', () => {
  it.each([
    ['RateLimitAbortedError', new RateLimitAbortedError()],
    ['RateLimitTimeoutError', new RateLimitTimeoutError(1000)],
  ])('should return a raw or wrapped %s', (_name, waitError) => {
    expect(findRateLimitWaitError(waitError)).toBe(waitError);
    expect(findRateLimitWaitError(wrap(waitError, 1))).toBe(waitError);
    expect(findRateLimitWaitError(wrap(waitError, 5))).toBe(waitError);
  });

  it('should return null when the wait error is deeper than the bound', () => {
    expect(findRateLimitWaitError(wrap(new RateLimitAbortedError(), 6))).toBeNull();
  });

  it('should return null when a cause chain is circular', () => {
    const error: Error & { cause?: unknown } = new Error('loop');
    error.cause = error;

    expect(findRateLimitWaitError(error)).toBeNull();
  });

  it.each([[new Error('boom')], ['boom'], [null], [undefined]])(
    'should return null when the value is %p',
    (value) => {
      expect(findRateLimitWaitError(value)).toBeNull();
    }
  );
});

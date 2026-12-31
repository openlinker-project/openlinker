/**
 * Probe Request Observer - Unit Tests
 *
 * Covers what the service spec cannot reach at its pace of one request per
 * 6 s: several requests that end at the system within one probe (#4611).
 *
 * @module apps/api/src/health
 */
import { ProbeRequestObserver } from './probe-request-observer';

describe('ProbeRequestObserver', () => {
  let observer: ProbeRequestObserver;

  const send = (): ReturnType<ProbeRequestObserver['queued']> => {
    const trace = observer.queued();
    trace.sent();
    return trace;
  };

  beforeEach(() => {
    observer = new ProbeRequestObserver();
  });

  it('should report a network failure when a sent request ended without an answer', () => {
    send().ended(false);

    expect(observer.failedAtNetwork()).toBe(true);
  });

  it('should report no network failure when the system answered after it', () => {
    send().ended(false);
    const second = send();
    second.answered();
    second.ended(false);

    expect(observer.failedAtNetwork()).toBe(false);
  });

  it('should report no network failure when the client gave up or the request never left', () => {
    send().ended(true);
    observer.queued().ended(false);

    expect(observer.failedAtNetwork()).toBe(false);
  });
});

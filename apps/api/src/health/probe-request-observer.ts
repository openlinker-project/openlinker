/**
 * Probe Request Observer
 *
 * Follows the requests of one connection health probe, so the probe can tell
 * "the system did not answer" from "the request waited in OpenLinker's own
 * rate-limit queue" (#4611).
 *
 * @module apps/api/src/health
 */
import type { OutboundRequestObserver, OutboundRequestTrace } from '@openlinker/shared/rate-limit';

interface ProbeRequest {
  readonly queuedAt: number;
  sentAt?: number;
  endedAt?: number;
  cancelled?: boolean;
  /** Resolves when the request ends. */
  readonly done: Promise<void>;
}

export class ProbeRequestObserver implements OutboundRequestObserver {
  private readonly requests: ProbeRequest[] = [];
  private queueClosed = false;
  private networkFailed = false;

  queued(): OutboundRequestTrace {
    let answered = false;
    let markDone = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      markDone = resolve;
    });
    const request: ProbeRequest = { queuedAt: Date.now(), done };
    this.requests.push(request);
    return {
      sent: (): void => {
        request.sentAt = Date.now();
      },
      answered: (): void => {
        answered = true;
        this.networkFailed = false;
      },
      ended: (cancelled): void => {
        request.endedAt = Date.now();
        request.cancelled = cancelled;
        if (request.sentAt !== undefined && !answered && !cancelled) this.networkFailed = true;
        markDone();
      },
    };
  }

  /** The probe ran out of time: a request still in the queue is dropped. */
  closeQueue(): void {
    this.queueClosed = true;
  }

  /** Resolves when no sent request is without an answer. */
  async sentRequestsEnded(): Promise<void> {
    await Promise.all(
      this.requests.filter(({ sentAt }) => sentAt !== undefined).map(({ done }) => done)
    );
  }

  /** How long to wait until the last sent request has had `limitMs` at the system. */
  remainingAnswerMs(limitMs: number): number {
    const lastSentAt = Math.max(0, ...this.requests.map((request) => request.sentAt ?? 0));
    return Math.max(0, lastSentAt + limitMs - Date.now());
  }

  /** A request reached the system and has no answer. */
  isAwaitingAnswer(): boolean {
    return this.requests.some(
      (request) => request.sentAt !== undefined && request.endedAt === undefined
    );
  }

  /** A sent request failed on the way, and the system has answered nothing since. */
  failedAtNetwork(): boolean {
    return this.networkFailed;
  }

  /**
   * A request was dropped from the queue, or its client gave up on it after it
   * had waited longer in the queue than at the system. A request that can still
   * leave the queue was not held.
   */
  wasHeldInQueue(): boolean {
    return this.requests.some(({ queuedAt, sentAt, endedAt, cancelled }) => {
      if (sentAt === undefined) return endedAt !== undefined || this.queueClosed;
      return cancelled === true && endedAt !== undefined && sentAt - queuedAt > endedAt - sentAt;
    });
  }
}

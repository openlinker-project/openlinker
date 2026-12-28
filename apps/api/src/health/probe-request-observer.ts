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
}

export class ProbeRequestObserver implements OutboundRequestObserver {
  private readonly requests: ProbeRequest[] = [];

  queued(): OutboundRequestTrace {
    const request: ProbeRequest = { queuedAt: Date.now() };
    this.requests.push(request);
    return {
      sent: (): void => {
        request.sentAt = Date.now();
      },
      ended: (cancelled): void => {
        request.endedAt = Date.now();
        request.cancelled = cancelled;
      },
    };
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

  /**
   * A request never left the queue, or its client gave up on it after it had
   * waited longer in the queue than at the system.
   */
  wasHeldInQueue(): boolean {
    return this.requests.some(({ queuedAt, sentAt, endedAt, cancelled }) => {
      if (sentAt === undefined) return true;
      return cancelled === true && endedAt !== undefined && sentAt - queuedAt > endedAt - sentAt;
    });
  }
}

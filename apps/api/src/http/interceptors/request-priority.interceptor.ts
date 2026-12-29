/**
 * Request Priority Interceptor
 *
 * Global `APP_INTERCEPTOR` counterpart to `SyncJobRunner.processJob`'s
 * `runWithPriority` entry point (#1810) — every interactive HTTP request
 * classifies its own outbound calls (through `HostServices.http`) as
 * `'interactive'`, so they are preferred over queued `'background'` worker
 * traffic on a shared connection's rate limiter. The signal is bridged from
 * the RESPONSE's `close` event, and only when the response was not finished,
 * so a client disconnect cancels a queued rate-limit wait rather than leaving
 * it to time out.
 *
 * Not the request's `close`: Node emits that once the request body has been
 * read, not when the client goes away. A multipart upload (multer, which runs
 * after this interceptor) reads its body inside the handler chain, so the
 * request `close` aborted every outbound call of an upload route before it
 * started (#3608: a buyer reply with files never reached the channel).
 *
 * `next.handle()` returns a LAZY Observable — Nest's `RouterExecutionContext`
 * defers the actual route handler invocation until something subscribes.
 * Calling `runWithPriority(ctx, () => next.handle())` therefore does nothing
 * useful: the ALS context is entered and exited around merely *constructing*
 * the Observable, and the handler (and every `await` inside it) runs later,
 * at subscribe time, outside that context. The fix subscribes to
 * `next.handle()` *from inside* `runWithPriority`'s callback, so the handler
 * actually executes within the ALS scope.
 *
 * @module apps/api/src/http/interceptors
 */
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { Observable } from 'rxjs';
import { runWithPriority } from '@openlinker/shared/rate-limit';

interface ResponseWithCloseEvent {
  on?: (event: 'close', listener: () => void) => void;
  writableFinished?: boolean;
}

@Injectable()
export class RequestPriorityInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const response = context.switchToHttp().getResponse<ResponseWithCloseEvent>();
    const controller = new AbortController();
    if (typeof response?.on === 'function') {
      response.on('close', () => {
        if (response.writableFinished !== true) controller.abort();
      });
    }
    const priorityContext = { priority: 'interactive' as const, signal: controller.signal };

    return new Observable((subscriber) =>
      runWithPriority(priorityContext, () => next.handle().subscribe(subscriber))
    );
  }
}

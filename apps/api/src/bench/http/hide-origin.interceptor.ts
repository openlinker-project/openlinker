/**
 * Hide Origin Interceptor (#4667)
 *
 * A packer is not told which shop, marketplace or sales space a parcel comes
 * from, nor which of the company's connections works on it. Every other role
 * gets the answer unchanged.
 *
 * On the controllers and not in each mapper: a parcel comes back from the list,
 * from opening, from every scan and from the next-parcel claim, and a route
 * added later is covered too.
 *
 * @module apps/api/src/bench/http
 */
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';

import type { AuthenticatedUser } from '../../auth/auth.types';

/**
 * What says the origin, and what a packer gets in its place. A document on the
 * documents route keeps its `connectionId` and `platformType`: they name the
 * program that issued it, not the shop.
 */
const HIDDEN: Readonly<Record<string, null | readonly never[]>> = {
  channel: null,
  channels: [],
  connectionName: null,
  carrierConnectionId: null,
  carrierPlatformType: null,
};

@Injectable()
export class HideOriginInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { user } = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    return user?.role === 'packer' ? next.handle().pipe(map(withoutOrigin)) : next.handle();
  }
}

export function withoutOrigin(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutOrigin);
  // Only plain answers: a printed file or a date passes as it is.
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    return value;
  }
  const answer = Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, key in HIDDEN ? HIDDEN[key] : withoutOrigin(inner)])
  );
  // A carrier of ours may be named. Any other label comes from the shop itself.
  if ('processorName' in answer && answer.processorKind !== 'ol_managed_carrier') answer.processorName = null;
  return answer;
}

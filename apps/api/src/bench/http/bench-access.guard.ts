/**
 * Bench Access Guard (#4667)
 *
 * Stands before every bench route that names a parcel, so a packer cannot reach
 * a parcel of a sales space they were not given through a link, a scan or a
 * print. On the controllers and not in the services: a route added later is
 * covered without anybody remembering to ask.
 *
 * @module apps/api/src/bench/http
 */
import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { FulfillmentWorkNotFoundError } from '@openlinker/core/fulfillment';

import type { AuthenticatedUser } from '../../auth/auth.types';
import { BenchAccessService } from '../application/services/bench-access.service';
import { benchParcelNotFound, benchParcelOfOtherSalesSpace } from './bench-errors';

@Injectable()
export class BenchAccessGuard implements CanActivate {
  constructor(private readonly access: BenchAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { params, user } = context
      .switchToHttp()
      .getRequest<Request<{ workId?: string }> & { user?: AuthenticatedUser }>();
    if (params.workId === undefined || user === undefined) return true;
    try {
      if (await this.access.mayOpen(user.id, params.workId)) return true;
    } catch (error) {
      if (error instanceof FulfillmentWorkNotFoundError) throw benchParcelNotFound();
      throw error;
    }
    throw benchParcelOfOtherSalesSpace();
  }
}

/**
 * AutoDispatchController - unit spec (#2729)
 *
 * Over real HTTP with the shipped `RolesGuard`, validation pipe and exception
 * filters, because what matters here is the wiring: who is let in, what a bad id
 * or limit answers, and what reaches the read service.
 *
 * @module apps/api/src/fulfillment/http
 */
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import type { UserRole } from '@openlinker/core/users';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

import { RolesGuard } from '../../auth/guards/roles.guard';
import { buildGlobalExceptionFilters } from '../../common/filters/global-filters';
import { createValidationPipe } from '../../common/validation/coded-validation.pipe';
import { AUTO_DISPATCH_READ_SERVICE_TOKEN } from '../application/interfaces/auto-dispatch-read.service.interface';
import { AutoDispatchController } from './auto-dispatch.controller';

const ID = '11111111-1111-4111-8111-111111111111';
const REFUSALS = `/connections/${ID}/auto-dispatch/refusals`;
const PREVIEW = `/connections/${ID}/auto-dispatch/preview`;

describe('AutoDispatchController (#2729)', () => {
  const reads = { listRefusals: jest.fn(), preview: jest.fn() };
  let app: INestApplication;
  let role: UserRole;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AutoDispatchController],
      providers: [
        { provide: AUTO_DISPATCH_READ_SERVICE_TOKEN, useValue: reads },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    // Stands in for `JwtAuthGuard`, which puts the verified user on the request.
    app.use((req: Request & { user?: unknown }, _res: Response, next: NextFunction) => {
      req.user = { id: 'u1', role };
      next();
    });
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalFilters(...buildGlobalExceptionFilters());
    await app.init();
  });

  beforeEach(() => {
    role = 'operator';
    reads.listRefusals.mockReset().mockResolvedValue({ holder: {}, needsInput: [], retrying: [] });
    reads.preview.mockReset().mockResolvedValue({ holder: {}, items: [] });
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (path: string): request.Test => request(app.getHttpServer()).get(path);
  const post = (path: string, body: object): request.Test =>
    request(app.getHttpServer()).post(path).send(body);

  it.each<[UserRole, number]>([
    ['admin', 200],
    ['operator', 200],
    ['viewer', 403],
    ['packer', 403],
  ])('should answer %s with %d on both routes', async (as, status) => {
    role = as;

    await get(REFUSALS).expect(status);
    await post(PREVIEW, {}).expect(status);

    expect(reads.listRefusals).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    expect(reads.preview).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it('should refuse a connection id that is not a uuid', async () => {
    await get('/connections/nope/auto-dispatch/refusals').expect(400);
    await post('/connections/nope/auto-dispatch/preview', {}).expect(400);

    expect(reads.listRefusals).not.toHaveBeenCalled();
    expect(reads.preview).not.toHaveBeenCalled();
  });

  it('should use the default limits when none is given', async () => {
    await get(REFUSALS).expect(200);
    await post(PREVIEW, {}).expect(200);

    expect(reads.listRefusals).toHaveBeenCalledWith(ID, 50);
    expect(reads.preview).toHaveBeenCalledWith(ID, {}, 10);
  });

  it('should pass a given limit as a number, and refuse one out of range', async () => {
    await get(`${REFUSALS}?limit=5`).expect(200);
    expect(reads.listRefusals).toHaveBeenCalledWith(ID, 5);

    await get(`${REFUSALS}?limit=101`).expect(400);
    await post(PREVIEW, { limit: 0 }).expect(400);
  });

  it('should keep the limit out of the draft settings', async () => {
    await post(PREVIEW, { limit: 3, defaultWeightGrams: 300 }).expect(200);

    const [, draft, limit] = reads.preview.mock.calls[0] as [string, object, number];
    expect(Object.keys(draft)).not.toContain('limit');
    expect(draft).toMatchObject({ defaultWeightGrams: 300 });
    expect(limit).toBe(3);
  });

  it('should answer 404 for an unknown connection', async () => {
    reads.listRefusals.mockRejectedValue(new ConnectionNotFoundException(ID));
    reads.preview.mockRejectedValue(new ConnectionNotFoundException(ID));

    await get(REFUSALS).expect(404);
    await post(PREVIEW, {}).expect(404);
  });
});

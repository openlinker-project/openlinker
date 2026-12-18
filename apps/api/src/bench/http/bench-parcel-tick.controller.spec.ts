/**
 * BenchParcelController - POST :workId/lines/:workLineId/steps/:index/tick (#4371)
 *
 * The route's decisions: who may call it, which user the tick is recorded as, and how a
 * refused tick reaches the client (409 with a machine-readable code and the reason).
 */
import { ConflictException, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../auth/auth.types';
import type { IBenchParcelService } from '../application/interfaces/bench-parcel.service.interface';
import { BenchStepRefusedError } from '../application/services/bench-parcel.service';
import { BenchParcelController } from './bench-parcel.controller';

const user = { id: 'packer-1' } as AuthenticatedUser;

function build(): { controller: BenchParcelController; parcels: { tickPackingStep: jest.Mock } } {
  const parcels = { tickPackingStep: jest.fn() };
  const controller = new BenchParcelController(
    parcels as unknown as IBenchParcelService,
    {} as never,
    {} as never
  );
  // The projection is not what this route decides; keep the view as it came back.
  (controller as unknown as { toParcelDto: (v: unknown) => unknown }).toParcelDto = (view) => view;
  return { controller, parcels };
}

describe('BenchParcelController tick route (#4371)', () => {
  it('should name admin, operator and packer on the route', () => {
    const roles = new Reflector().get<string[]>(
      ROLES_KEY,
      BenchParcelController.prototype.tickPackingStep
    );
    expect([...roles].sort()).toEqual(['admin', 'operator', 'packer']);
  });

  it('should record the tick as the signed-in user with the step index as a number', async () => {
    const { controller, parcels } = build();
    parcels.tickPackingStep.mockResolvedValue({ workId: 'work-1' });

    await controller.tickPackingStep('work-1', 'line-1', 1, user);

    expect(parcels.tickPackingStep).toHaveBeenCalledWith({
      workId: 'work-1',
      workLineId: 'line-1',
      stepIndex: 1,
      viewerId: 'packer-1',
    });
  });

  it('should refuse a request that names no user, before calling the service', async () => {
    const { controller, parcels } = build();

    await expect(
      controller.tickPackingStep('work-1', 'line-1', 0, {} as AuthenticatedUser)
    ).rejects.toBeInstanceOf(HttpException);
    expect(parcels.tickPackingStep).not.toHaveBeenCalled();
  });

  it('should answer 409 BENCH_STEP_REFUSED with the reason when the tick is refused', async () => {
    const { controller, parcels } = build();
    parcels.tickPackingStep.mockRejectedValue(new BenchStepRefusedError('parcel-closed'));

    const failure = await controller
      .tickPackingStep('work-1', 'line-1', 0, user)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ConflictException);
    const body = (failure as ConflictException).getResponse() as { code?: string; reason?: string };
    expect(JSON.stringify(body)).toContain('BENCH_STEP_REFUSED');
    expect(JSON.stringify(body)).toContain('parcel-closed');
  });
});

import { StreamableFile, type CallHandler, type ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';

import { HideOriginInterceptor, withoutOrigin } from './hide-origin.interceptor';

const parcel = {
  workId: 'w-1',
  channel: { connectionId: 'c-1', name: 'Shop' },
  carrierConnectionId: 'c-2',
  carrierPlatformType: 'inpost',
};

describe('withoutOrigin', () => {
  it('should hide the origin at every depth and keep the rest', () => {
    const answer = {
      channels: [{ connectionId: 'c-1' }],
      groups: [[parcel, { documents: [{ kind: 'invoice', connectionName: 'inFakt' }] }]],
      total: 1,
    };
    expect(withoutOrigin(answer)).toEqual({
      channels: [],
      groups: [
        [
          { workId: 'w-1', channel: null, carrierConnectionId: null, carrierPlatformType: null },
          { documents: [{ kind: 'invoice', connectionName: null }] },
        ],
      ],
      total: 1,
    });
  });

  it('should pass a file, a date and a plain value through as they are', () => {
    const file = new StreamableFile(Buffer.from('pdf'));
    const bytes = Buffer.from('pdf');
    const at = new Date();
    expect(withoutOrigin(file)).toBe(file);
    expect(withoutOrigin(bytes)).toBe(bytes);
    expect((withoutOrigin({ at }) as { at: Date }).at).toBe(at);
    for (const value of [null, undefined, 'text', 0]) expect(withoutOrigin(value)).toBe(value);
  });

  it.each([
    ['ol_managed_carrier', 'InPost'],
    ['source_brokered', null],
    ['omp_fulfilled', null],
  ])('should name the carrier only when it is ours: %s', (processorKind, processorName) => {
    expect(withoutOrigin({ processorKind, processorName: 'InPost' })).toEqual({
      processorKind,
      processorName,
    });
  });
});

describe('HideOriginInterceptor', () => {
  it.each([
    ['packer', null],
    ['operator', parcel.channel],
    ['admin', parcel.channel],
  ])('should answer a %s', async (role, channel) => {
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of(parcel) };
    const answer = await firstValueFrom(new HideOriginInterceptor().intercept(context, next));
    expect((answer as typeof parcel).channel).toEqual(channel);
  });
});

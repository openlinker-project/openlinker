/**
 * Bench scan controller (#4340, ADR-088 D11)
 */
import { Reflector } from '@nestjs/core';

import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type { IBenchScanService } from '../application/interfaces/bench-scan.service.interface';
import { BenchScanController } from './bench-scan.controller';

describe('BenchScanController', () => {
  it('should admit admin, operator and packer, and not viewer', () => {
    const roles = new Reflector().get<string[]>(ROLES_KEY, BenchScanController.prototype.classify);

    expect(roles).toEqual(['admin', 'operator', 'packer']);
  });

  it('should project only the kind and the product name', async () => {
    const scans: IBenchScanService = {
      classifyCode: jest
        .fn()
        .mockResolvedValue({ kind: 'waybill', productName: null, shipmentId: 's1' }),
    };

    const dto = await new BenchScanController(scans).classify({ code: '602222096600153029618129' }, { id: 'u1' } as never);

    expect(dto).toEqual({ kind: 'waybill', productName: null });
    expect(scans.classifyCode).toHaveBeenCalledWith('602222096600153029618129', 'u1');
  });

  it('should carry the product name for a product scan', async () => {
    const scans: IBenchScanService = {
      classifyCode: jest.fn().mockResolvedValue({ kind: 'product', productName: 'Kabel HDMI 2 m' }),
    };

    const dto = await new BenchScanController(scans).classify({ code: '5907700112233' }, { id: 'u1' } as never);

    expect(dto).toEqual({ kind: 'product', productName: 'Kabel HDMI 2 m' });
  });
});

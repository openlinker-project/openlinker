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

  it('should project only the kind', async () => {
    const scans: IBenchScanService = { classifyCode: jest.fn().mockResolvedValue('waybill') };

    const dto = await new BenchScanController(scans).classify({ code: '602222096600153029618129' });

    expect(dto).toEqual({ kind: 'waybill' });
    expect(scans.classifyCode).toHaveBeenCalledWith('602222096600153029618129');
  });
});

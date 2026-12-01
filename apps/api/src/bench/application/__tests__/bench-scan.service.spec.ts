/**
 * Bench scan service (#4340, ADR-088 D11)
 */
import type { IShipmentQueryService } from '@openlinker/core/shipping';

import { BenchScanService } from '../services/bench-scan.service';

function serviceFor(items: readonly unknown[]): { service: BenchScanService; list: jest.Mock } {
  const list = jest.fn().mockResolvedValue({ items, total: items.length });
  const shipments = { list } as unknown as IShipmentQueryService;
  return { service: new BenchScanService(shipments), list };
}

describe('BenchScanService', () => {
  it('should answer waybill when a shipment carries exactly that tracking number', async () => {
    const { service, list } = serviceFor([{ id: 's1' }]);

    await expect(service.classifyCode(' 602222096600153029618129 ')).resolves.toBe('waybill');
    expect(list).toHaveBeenCalledWith(
      { trackingNumber: '602222096600153029618129' },
      { limit: 1, offset: 0 }
    );
  });

  it('should answer unknown when no shipment carries the code', async () => {
    const { service } = serviceFor([]);

    await expect(service.classifyCode('5901234567890')).resolves.toBe('unknown');
  });

  it('should answer unknown without a query when the code is blank or absurdly long', async () => {
    const { service, list } = serviceFor([{ id: 's1' }]);

    await expect(service.classifyCode('   ')).resolves.toBe('unknown');
    await expect(service.classifyCode('9'.repeat(200))).resolves.toBe('unknown');
    expect(list).not.toHaveBeenCalled();
  });
});

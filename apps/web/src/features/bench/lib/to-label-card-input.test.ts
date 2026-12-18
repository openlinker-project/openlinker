import { describe, expect, it } from 'vitest';
import { resolveLabelCardState } from '../../shipments';
import type { BenchLabel, BenchParcelRoute } from '../api/bench-parcel.types';
import { toBenchLabelCardInput } from './to-label-card-input';

const label = (state: string, over: Partial<BenchLabel> = {}): BenchLabel => ({
  state,
  shipmentId: 's1',
  carrier: 'inpost',
  trackingNumber: '6201',
  providerCode: null,
  carrierMessage: null,
  carrierMessageRedacted: false,
  failedAt: null,
  ...over,
});

const route = (over: Partial<BenchParcelRoute> = {}): BenchParcelRoute => ({
  processorKind: 'ol_managed_carrier',
  processorName: 'InPost',
  fromRule: true,
  processorAvailable: true,
  methodLabel: 'Paczkomat',
  ...over,
});

const stage = (state: string, r: BenchParcelRoute | null, closed = false): string =>
  resolveLabelCardState(toBenchLabelCardInput({ label: label(state), route: r, closed, role: 'packer' })).stage;

describe('toBenchLabelCardInput', () => {
  it('should read a voided label by its void outcome', () => {
    const run = (voidState: string): string =>
      resolveLabelCardState(
        toBenchLabelCardInput({
          label: label('voided', { voidState }),
          route: route(),
          closed: false,
          role: 'packer',
        }),
      ).stage;
    expect(run('confirmed')).toBe('cancelled');
    expect(run('in-doubt')).toBe('doubt');
  });

  it.each([
    ['ready', 'generated'],
    ['pending', 'pending'],
    ['unavailable', 'failed'],
    ['none', 'none'],
    ['voided', 'cancelled'],
  ])('should map the bench label state %s to the %s stage', (state, expected) => {
    expect(stage(state, route())).toBe(expected);
  });

  it('should name the real carrier first when the label came through a broker', () => {
    const input = toBenchLabelCardInput({
      label: label('ready', { carrier: 'dpd' }),
      route: route({ processorName: 'Broker main' }),
      closed: false,
      role: 'packer',
      carrierBroker: true,
    });
    expect(input.carrierName).toBe('DPD via Broker main');
  });

  it('should keep the connection name when the label did not come through a broker', () => {
    const input = toBenchLabelCardInput({
      label: label('ready', { carrier: 'dpd' }),
      route: route({ processorName: 'My DPD' }),
      closed: false,
      role: 'packer',
    });
    expect(input.carrierName).toBe('My DPD');
  });

  it('should map a state it does not know to unknown, never to none', () => {
    expect(stage('brand-new', route())).toBe('unknown');
  });

  it.each([
    [route({ processorKind: 'omp_fulfilled', fromRule: true }), 'shop'],
    [route({ processorKind: 'omp_fulfilled', fromRule: false }), 'unmapped'],
    [route({ processorAvailable: false }), 'off'],
    [route({ processorKind: 'something-new' }), 'none'],
    [null, 'none'],
  ])('should resolve a label-less box on route %# to %s', (r, expected) => {
    expect(stage('none', r)).toBe(expected);
  });

  it('should carry the carrier name from the route and the tracking number from the label', () => {
    const input = toBenchLabelCardInput({ label: label('ready'), route: route(), closed: true, role: 'operator' });
    expect(input).toMatchObject({ surface: 'bench', carrierName: 'InPost', trackingNumber: '6201', closed: true });
  });

  it('should keep a failed label on an unknown route as failed', () => {
    expect(stage('unavailable', null, true)).toBe('failed');
  });
});

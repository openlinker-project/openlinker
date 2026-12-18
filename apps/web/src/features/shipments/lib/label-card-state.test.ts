import { describe, expect, it } from 'vitest';
import { CardRoleValues, type CardRole } from '../../../shared/types/card-role.types';
import { resolveLabelCardState } from './label-card-state';
import {
  LabelCardStageValues,
  type LabelCardInput,
  type LabelCardStage,
} from './label-card-state.types';

function input(over: Partial<LabelCardInput> = {}): LabelCardInput {
  return {
    surface: 'order',
    status: 'generated',
    trackingNumber: '6201234567',
    carrierName: 'InPost',
    methodLabel: 'Paczkomat',
    pickupPoint: null,
    routeCase: 'buys-label',
    fromRule: true,
    dispatchedOutsideOl: false,
    closed: true,
    parcel: null,
    voidOutcome: 'none',
    role: 'operator',
    ...over,
  };
}

/** One input per stage, so a stage with no row fails the coverage test. */
const FOR_STAGE: Record<LabelCardStage, Partial<LabelCardInput>> = {
  none: { status: 'absent' },
  pending: { status: 'pending', surface: 'bench' },
  buying: { status: 'draft' },
  generated: { status: 'generated' },
  dispatched: { status: 'dispatched' },
  inTransit: { status: 'in-transit' },
  delivered: { status: 'delivered' },
  failed: { status: 'failed' },
  cancelled: { status: 'cancelled' },
  doubt: { status: 'void-in-doubt' },
  shop: { status: 'absent', routeCase: 'shop-ships' },
  outside: { status: 'absent', dispatchedOutsideOl: true },
  off: { status: 'absent', routeCase: 'carrier-off' },
  unmapped: { status: 'absent', routeCase: 'no-carrier' },
  unknown: { status: 'unrecognised' },
};

describe('resolveLabelCardState', () => {
  it.each(LabelCardStageValues)('should reach the %s stage from its own input', (stage) => {
    expect(resolveLabelCardState(input(FOR_STAGE[stage])).stage).toBe(stage);
  });

  it('should resolve an unrecognised status to unknown and never to none', () => {
    const state = resolveLabelCardState(input({ status: 'unrecognised' }));
    expect(state.stage).toBe('unknown');
    expect(state.hasLabel).toBe(false);
    expect(state.actions).toEqual([]);
  });

  it('should read an in-doubt void as doubt although the row still says generated', () => {
    const state = resolveLabelCardState(input({ status: 'generated', voidOutcome: 'in-doubt' }));
    expect(state.stage).toBe('doubt');
    expect(state.hasLabel).toBe(false);
    expect(state.rail?.stop).toEqual({ tone: 'err', key: 'doubt' });
  });

  it('should read a confirmed void as cancelled', () => {
    expect(resolveLabelCardState(input({ voidOutcome: 'confirmed' })).stage).toBe('cancelled');
  });

  describe('badge', () => {
    it.each([
      ['none', 'off', false],
      ['buying', 'wait', true],
      ['generated', 'ok', false],
      ['dispatched', 'ok', true],
      ['inTransit', 'ok', true],
      ['delivered', 'ok', false],
      ['failed', 'err', false],
      ['cancelled', 'off', false],
      ['doubt', 'warn', false],
      ['shop', 'off', false],
      ['outside', 'off', false],
      ['off', 'warn', false],
      ['unmapped', 'warn', false],
    ] as const)('should badge %s as %s (pulse %s)', (stage, tone, pulse) => {
      const state = resolveLabelCardState(input(FOR_STAGE[stage]));
      expect(state.badge).toEqual({ tone, key: stage, pulse });
    });
  });

  describe('rail', () => {
    it.each([
      ['none', -1],
      ['buying', 0],
      ['generated', 1],
      ['dispatched', 2],
      ['inTransit', 3],
      ['delivered', 5],
    ] as const)('should place %s at step %s', (stage, at) => {
      expect(resolveLabelCardState(input(FOR_STAGE[stage])).rail?.at).toBe(at);
    });

    it.each(['shop', 'outside', 'off', 'unmapped', 'unknown'] as const)(
      'should draw no rail for %s',
      (stage) => {
        expect(resolveLabelCardState(input(FOR_STAGE[stage])).rail).toBeNull();
      },
    );

    it('should stop the rail on the failure, the void and the doubt', () => {
      expect(resolveLabelCardState(input(FOR_STAGE.failed)).rail?.stop).toEqual({ tone: 'err', key: 'failed' });
      expect(resolveLabelCardState(input(FOR_STAGE.cancelled)).rail?.stop).toEqual({ tone: 'off', key: 'cancelled' });
      expect(resolveLabelCardState(input(FOR_STAGE.doubt)).rail?.stop).toEqual({ tone: 'err', key: 'doubt' });
    });
  });

  describe('panel actions by role', () => {
    const ids = (stage: LabelCardStage, role: CardRole): string[] =>
      resolveLabelCardState(input({ ...FOR_STAGE[stage], role })).actions.map((a) => a.id);

    it.each(['operator', 'admin'] as const)('should offer %s the generated-label actions', (role) => {
      expect(ids('generated', role)).toEqual(['print', 'markHandedOver', 'download', 'changeSize', 'void']);
    });

    it('should put download, change size and void in the overflow menu', () => {
      const actions = resolveLabelCardState(input(FOR_STAGE.generated)).actions;
      expect(actions.filter((a) => a.overflow).map((a) => a.id)).toEqual(['download', 'changeSize', 'void']);
    });

    it.each(['packer', 'viewer'] as const)('should offer %s no office action at all', (role) => {
      for (const stage of LabelCardStageValues) expect(ids(stage, role)).toEqual([]);
    });

    it('should offer the connection and carrier fixes to an admin only', () => {
      expect(ids('off', 'admin')).toEqual(['switchOn']);
      expect(ids('off', 'operator')).toEqual([]);
      expect(ids('unmapped', 'admin')).toEqual(['assignCarrier']);
      expect(ids('unmapped', 'operator')).toEqual([]);
    });

    it('should offer a pickup change only when the shipment had a pickup point', () => {
      const withPoint = resolveLabelCardState(input({ status: 'failed', pickupPoint: 'KRA01M' }));
      expect(withPoint.actions.map((a) => a.id)).toEqual(['regenerate', 'changePickup']);
      expect(ids('failed', 'operator')).toEqual(['regenerate']);
    });

    it('should offer generate on none and on cancelled, and generateNew on doubt', () => {
      expect(ids('none', 'operator')).toEqual(['generate']);
      expect(ids('cancelled', 'operator')).toEqual(['generate']);
      expect(ids('doubt', 'operator')).toEqual(['generateNew']);
    });

    it('should never offer take over, check with the carrier or another carrier', () => {
      for (const stage of LabelCardStageValues) {
        for (const role of CardRoleValues) {
          for (const id of ids(stage, role)) expect(id).not.toMatch(/takeover|check|another/i);
        }
      }
    });
  });

  describe('bench variant', () => {
    const bench = (over: Partial<LabelCardInput>): ReturnType<typeof resolveLabelCardState> =>
      resolveLabelCardState(input({ surface: 'bench', role: 'packer', closed: false, ...over }));

    it('should offer print and change size on an open box with a ready label', () => {
      expect(bench({ status: 'generated' }).actions.map((a) => a.id)).toEqual(['print', 'changeSize']);
    });

    it('should keep change size on a closed box and drop it for a viewer', () => {
      expect(bench({ status: 'generated', closed: true }).actions.map((a) => a.id)).toEqual(['print', 'changeSize']);
      expect(bench({ status: 'generated', role: 'viewer' }).actions.map((a) => a.id)).toEqual(['print']);
    });

    it('should explain a missing label on a shop-shipped box by the route, not the carrier', () => {
      expect(bench({ status: 'failed', routeCase: 'shop-ships' }).stage).toBe('shop');
      expect(bench({ status: 'pending', routeCase: 'no-carrier' }).stage).toBe('unmapped');
    });

    it('should flag a failed label on an open box so the copy stays neutral', () => {
      expect(bench({ status: 'failed' }).failedWhileOpen).toBe(true);
      expect(bench({ status: 'failed', closed: true }).failedWhileOpen).toBe(false);
    });

    it('should keep a failed shipment as failed on the order surface even on a shop route', () => {
      const state = resolveLabelCardState(input({ status: 'failed', routeCase: 'shop-ships' }));
      expect(state.stage).toBe('failed');
    });
  });

  describe('facts', () => {
    it('should say where the tracking number comes from', () => {
      const f = (stage: LabelCardStage): string => resolveLabelCardState(input(FOR_STAGE[stage])).facts.tracking;
      expect(f('shop')).toBe('shop-provides');
      expect(f('generated')).toBe('value');
      expect(f('outside')).toBe('value');
      expect(f('buying')).toBe('after-label');
      expect(f('failed')).toBe('none');
    });

    it('should show the handover fact only once handed over', () => {
      expect(resolveLabelCardState(input(FOR_STAGE.dispatched)).facts.handedOver).toBe('handed');
      expect(resolveLabelCardState(input(FOR_STAGE.delivered)).facts.handedOver).toBe('delivered');
      expect(resolveLabelCardState(input(FOR_STAGE.generated)).facts.handedOver).toBeNull();
    });

    it('should name a pickup point instead of an address and show the parcel only with one', () => {
      const state = resolveLabelCardState(
        input({
          pickupPoint: 'KRA01M',
          parcel: { template: 'A', lengthMm: null, widthMm: null, heightMm: null, weightGrams: null },
        }),
      );
      expect(state.facts.destination).toBe('pickup');
      expect(state.facts.parcel).toBe(true);
      expect(resolveLabelCardState(input()).facts.parcel).toBe(false);
    });

    it('should tell a rule from the default route', () => {
      expect(resolveLabelCardState(input({ fromRule: false })).facts.chosenBy).toBe('default');
      expect(resolveLabelCardState(input()).facts.chosenBy).toBe('rule');
    });
  });

  describe('callout', () => {
    it('should hide the carrier text from every role but the office', () => {
      const visible = (role: CardRole): boolean | undefined =>
        resolveLabelCardState(input({ status: 'failed', role })).callout?.detailVisible;
      expect(visible('operator')).toBe(true);
      expect(visible('admin')).toBe(true);
      expect(visible('packer')).toBe(false);
      expect(visible('viewer')).toBe(false);
    });

    it('should spin while the label is being bought', () => {
      expect(resolveLabelCardState(input(FOR_STAGE.buying)).callout?.spinner).toBe(true);
      expect(resolveLabelCardState(input(FOR_STAGE.generated)).callout).toBeNull();
    });
  });
});

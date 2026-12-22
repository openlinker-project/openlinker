/**
 * Automation Trigger Emission Table Tests (#4410)
 */
import { AUTOMATION_TRIGGER_EMITTED, isAutomationTriggerEmitted } from '../automation-trigger-emission.types';
import { AutomationTriggerValues } from '../automation-trigger.types';

describe('AUTOMATION_TRIGGER_EMITTED', () => {
  it('should answer for every trigger', () => {
    expect(Object.keys(AUTOMATION_TRIGGER_EMITTED).sort()).toEqual(
      [...AutomationTriggerValues].sort(),
    );
  });

  it('should mark exactly the triggers with an emitter true', () => {
    const emitted = AutomationTriggerValues.filter((t) => AUTOMATION_TRIGGER_EMITTED[t]).sort();
    expect(emitted).toEqual(
      [
        'inventory.reservation_shortfall',
        'order.dispatch_deadline_near',
        'order.hold.placed',
        'order.hold.released',
        'order.on_hold_for',
        'order.document_issued',
        'order.paid',
        'order.cancelled',
        'order.delivered',
        'order.packed',
        'order.received',
        'order.shipped',
        'return.received',
        'return.disposed',
      ].sort(),
    );
  });

  it('should treat an unrecognised trigger as not emitted', () => {
    expect(isAutomationTriggerEmitted('order.teleported')).toBe(false);
  });
});

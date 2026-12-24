/**
 * Automation Trigger Emission Table (#4410, epic #4396)
 *
 * Whether anything in this build actually EMITS each trigger. A rule on a
 * trigger nothing emits saves, arms and never runs, and before this table
 * nothing on screen said so. The operator UI reads this through the
 * vocabulary endpoint, so "this event does not happen yet" is a fact of core
 * rather than a client-side constant (the controller's own rule: nothing
 * client-side hard-codes a trigger).
 *
 * Each emission issue flips its own entry in the same change that adds the
 * emitter. The `satisfies` makes a twelfth trigger added without an answer a
 * compile error rather than a trigger that silently reads as emitted.
 *
 * @module libs/core/src/automation/domain/types
 */
import type { AutomationTrigger } from './automation-trigger.types';

export const AUTOMATION_TRIGGER_EMITTED = {
  'order.hold.placed': true,
  'order.hold.released': true,
  'order.on_hold_for': true,
  'order.dispatch_deadline_near': true,
  'order.packed': true,
  'return.received': true,
  'return.disposed': true,
  'inventory.reservation_shortfall': true,
  'order.received': true,
  'order.shipped': true,
  'order.document_issued': true,
  'order.paid': true,
  'order.cancelled': true,
  'order.delivered': true,
} as const satisfies Record<AutomationTrigger, boolean>;

/** Whether this build emits the trigger. An unrecognised trigger is "not emitted". */
export function isAutomationTriggerEmitted(trigger: string): boolean {
  return (AUTOMATION_TRIGGER_EMITTED as Record<string, boolean>)[trigger] === true;
}

import type { AutomationRule, AutomationVocabulary } from '../api/automation.types';

/** One vocabulary every automation component test shares: two actions work, two do not. */
export function testVocabulary(overrides: { emitted?: Record<string, boolean> } = {}): AutomationVocabulary {
  const emitted = overrides.emitted ?? {};
  return {
    triggers: [
      ['order.packed', 'edge', ['dispatch-shipment', 'relay-status-to-source', 'send-email']],
      ['order.on_hold_for', 'deadline-sweep', ['send-email', 'release-hold']],
      ['return.disposed', 'edge', ['send-email']],
    ].map(([value, firingMode, legalActions]) => ({
      value: value as never,
      firingMode: firingMode as never,
      configKey: null,
      legalActions: legalActions as string[],
      legalConditionFields: [],
      emitted: emitted[value as string] ?? true,
    })),
    actions: [
      { action: 'dispatch-shipment', availability: 'unavailable', reason: 'Not built', irreversible: true },
      { action: 'relay-status-to-source', availability: 'available', reason: null, irreversible: false },
      { action: 'send-email', availability: 'available', reason: null, irreversible: false },
      { action: 'release-hold', availability: 'unavailable', reason: 'Not built', irreversible: false },
    ],
    conditionFields: [],
    amountOps: [],
    holdReasons: [],
    stepBounds: { min: 1, max: 3 },
    runOutcomes: [],
    stepStatuses: [],
    nonFiringReasons: [],
    conditionOutcomes: [],
    stepReasonCodes: [],
  };
}

export function testRule(overrides: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 'rule-1',
    name: 'Packed: tell the marketplace',
    trigger: 'order.packed',
    triggerConfig: {},
    conditions: [],
    actions: [{ action: 'relay-status-to-source' }],
    definitionHash: 'h',
    isActive: true,
    effectiveFrom: '2026-11-01T00:00:00.000Z',
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: [],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    lastRun: null,
    ...overrides,
  };
}

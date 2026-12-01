/**
 * Dry-run panel tests (#2366)
 *
 * The headline assertions exist because the earlier version rendered a green
 * "would have run" badge directly above a warning saying it would not have —
 * the affirmative half being the part an operator scans.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { AutomationDryRunPanel } from './automation-dry-run-panel';
import type { AutomationDryRunResult } from '../api/automation.types';
import { getMessages } from '../../../shared/i18n';

const RESULT: AutomationDryRunResult = {
  trigger: 'order.packed',
  evaluatedAt: '2026-08-20T10:00:00.000Z',
  facts: {
    subjectKind: 'order',
    subjectId: 'ol_order_1',
    occurredAt: '2026-08-19T10:00:00.000Z',
    sourceConnectionId: 'conn-1',
    country: 'PL',
    totalGross: 100,
    currency: 'PLN',
  },
  verdicts: [
    {
      ruleId: 'draft',
      ruleName: 'Draft',
      isSubject: true,
      isActive: false,
      matches: true,
      wouldFire: true,
      nonFiringReason: null,
      conditionTraces: [
        { field: 'orderCountry', condition: { field: 'orderCountry', op: 'eq', value: 'PL' }, outcome: 'true' },
        { field: 'orderTotalGross', condition: { field: 'orderTotalGross', op: 'gte', amount: '500', currency: 'EUR' }, outcome: 'currency-mismatch' },
      ],
      retroactivityFloorWaived: false,
      blockedBy: null,
      stepAvailability: [
        { action: 'dispatch-shipment', availability: 'unavailable', reason: null },
        { action: 'send-email', availability: 'available', reason: null },
      ],
    },
  ],
};

function render(overrides: Partial<Parameters<typeof AutomationDryRunPanel>[0]> = {}): void {
  const apiClient = createMockApiClient({
    connections: {
      list: vi.fn().mockResolvedValue([{ ...sampleConnection, id: 'conn-1', name: 'Allegro PL' }]),
    },
    orders: {
      list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 }),
    },
  });
  renderWithProviders(
    <AutomationDryRunPanel
      onRun={vi.fn()}
      isRunning={false}
      result={RESULT}
      error={null}
      needsTest={false}
      editing={false}
      gate="not-required"
      {...overrides}
    />,
    { apiClient },
  );
}

describe('AutomationDryRunPanel', () => {
  it('should affirm a rule that would genuinely run', () => {
    render();
    expect(screen.getByText('This rule would run')).toBeInTheDocument();
  });

  it('should NOT affirm when the retroactivity floor was waived, and say why for a new rule', () => {
    render({ result: { ...RESULT, verdicts: [{ ...RESULT.verdicts[0], retroactivityFloorWaived: true }] } });

    expect(screen.getByText('This rule matches but would not run')).toBeInTheDocument();
    expect(screen.queryByText('This rule would run')).toBeNull();
    expect(screen.getByText(/the rule does not exist yet, so every order is older than it/)).toBeInTheDocument();
  });

  it('should give the older-order reason for an edited rule', () => {
    render({
      editing: true,
      result: { ...RESULT, verdicts: [{ ...RESULT.verdicts[0], retroactivityFloorWaived: true }] },
    });

    expect(screen.getByText(/the order is older than the rule/)).toBeInTheDocument();
  });

  it('should read an inactive rule whose conditions all hold as matching but not running', () => {
    render({
      result: {
        ...RESULT,
        verdicts: [
          {
            ...RESULT.verdicts[0],
            wouldFire: false,
            nonFiringReason: 'rule-inactive',
            conditionTraces: [RESULT.verdicts[0].conditionTraces[0]],
          },
        ],
      },
    });

    expect(screen.getByText('This rule matches but would not run')).toBeInTheDocument();
    expect(screen.getByText('Why: the rule is switched off.')).toBeInTheDocument();
  });

  it('should render each condition with its verdict, currency mismatch included', () => {
    render();
    expect(screen.getByText('Met')).toBeInTheDocument();
    expect(screen.getByText('Another currency')).toBeInTheDocument();
  });

  it('should list steps as ready, not working, or never reached', () => {
    render({
      result: {
        ...RESULT,
        verdicts: [
          {
            ...RESULT.verdicts[0],
            stepAvailability: [
              { action: 'dispatch-shipment', availability: 'unavailable', reason: null },
              { action: 'send-email', availability: 'available', reason: null },
            ],
          },
        ],
      },
    });

    expect(screen.getByText('not working yet')).toBeInTheDocument();
    expect(screen.getByText('never reached')).toBeInTheDocument();
  });

  it('should list only active other rules and call a colliding one out', () => {
    const sibling = { ...RESULT.verdicts[0], isSubject: false, isActive: true, conditionTraces: [], stepAvailability: [] };
    render({
      result: {
        ...RESULT,
        verdicts: [
          RESULT.verdicts[0],
          { ...sibling, ruleId: 'a', ruleName: 'Blocks us', blockedBy: { collidingRuleIds: ['a'], actions: ['x'] } },
          { ...sibling, ruleId: 'b', ruleName: 'Switched off', isActive: false },
        ],
      },
    });

    expect(screen.getByText('Blocks us')).toBeInTheDocument();
    expect(screen.getByText('would block each other')).toBeInTheDocument();
    expect(screen.queryByText('Switched off')).toBeNull();
  });

  it('should show the hold-reason note only while that condition reads unknown', () => {
    const traces = [{ field: 'holdReason', condition: { field: 'holdReason', op: 'eq', value: 'operator' }, outcome: 'unknown' as const }];
    render({ result: { ...RESULT, verdicts: [{ ...RESULT.verdicts[0], conditionTraces: traces }] } });
    expect(screen.getByText(getMessages('automation').dryRun.holdNote)).toBeInTheDocument();
  });

  it('should show the source connection among the facts', async () => {
    render();
    expect(await screen.findByText('Allegro PL')).toBeInTheDocument();
  });

  it('should say a result is stale and badge it', () => {
    render({ isStale: true, gate: 'stale' });
    expect(screen.getByText('Changed after the test')).toBeInTheDocument();
  });

  it('should render a refusal instead of an empty verdict list', () => {
    render({ result: null, error: new Error('Step 1 is malformed.') });
    expect(screen.getByText(/The test did not run/)).toBeInTheDocument();
  });

  it('should use the paid-step intro only when a test is required', () => {
    render({ needsTest: true });
    expect(screen.getByText(getMessages('automation').dryRun.introMoney)).toBeInTheDocument();
  });
});

/**
 * Packed automations (#4387, 4.5)
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Connection } from '../../connections';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { PackedAutomations } from './packed-automations';
import type { PackingRulesContext } from './packing-rules';
import { getMessages } from '../../../shared/i18n';

function rule(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'r1',
    name: 'Packed: label and marketplace',
    trigger: 'order.packed',
    triggerConfig: {},
    conditions: [],
    actions: [
      { action: 'dispatch-shipment', carrierId: 'c-inpost', serviceId: null, packagePresetId: null, cashOnDelivery: false },
      { action: 'relay-status-to-source' },
    ],
    definitionHash: 'h',
    isActive: true,
    effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveTo: null,
    hasIrreversibleAction: true,
    actionAvailability: [
      { action: 'dispatch-shipment', availability: 'unavailable', reason: 'Not built yet.' },
      { action: 'relay-status-to-source', availability: 'available', reason: null },
    ],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}

function setup(rules: unknown[], autoDispatchOn: boolean, permissions?: string[]) {
  const connection = {
    id: 'c1',
    name: 'OMS',
    platformType: 'openlinker',
    status: 'active',
    config: autoDispatchOn ? { autoDispatch: { enabled: true } } : {},
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as unknown as Connection;
  const apiClient = createMockApiClient();
  const list = vi.fn().mockResolvedValue({ items: rules, droppedCount: 0 });
  const getVocabulary = vi.fn().mockResolvedValue({
    triggers: [],
    actions: [
      { action: 'dispatch-shipment', availability: 'unavailable', reason: 'Not built yet.', irreversible: true },
      { action: 'relay-status-to-source', availability: 'available', reason: null, irreversible: false },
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
  });
  (apiClient as unknown as { automations: { listByTrigger: unknown; getVocabulary: unknown } }).automations = {
    listByTrigger: list,
    getVocabulary,
  };
  const context: PackingRulesContext = { connection, disabled: false, disabledTitle: undefined, onSaved: vi.fn() };
  renderWithProviders(<PackedAutomations context={context} />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(
      permissions === undefined
        ? undefined
        : {
            id: 'u3',
            username: 'viewer',
            email: 'v@example.com',
            role: 'viewer',
            permissions: permissions as never,
            analyticsConsent: true,
          }
    ),
  });
  return { list };
}

describe('PackedAutomations', () => {
  it('should list the rule with its steps and ask for exactly the order.packed trigger once', async () => {
    const { list } = setup([rule()], false);

    expect(await screen.findByText('Packed: label and marketplace')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith('order.packed');
  });

  it('should draw the same chain as the automations page, with the dead step struck and the next one dimmed', async () => {
    setup([rule()], false);

    await screen.findByText('Packed: label and marketplace');
    const [first, second] = await screen.findAllByRole('listitem').then((items) =>
      items.filter((item) => item.classList.contains('auto-chain__s'))
    );
    expect(first).toHaveClass('is-off');
    expect(second).toHaveClass('is-never');
  });

  it('should say nothing happens when there is no rule', async () => {
    setup([], false);

    expect(await screen.findByText(getMessages('packing-rules').packed.empty)).toBeInTheDocument();
  });

  it('should warn about a second label for an active dispatch rule while labels are bought at acceptance', async () => {
    setup([rule()], true);

    expect(await screen.findByText(/Rule “Packed: label and marketplace” also generates a label\./)).toBeInTheDocument();
  });

  it('should not warn while labels are not bought at acceptance', async () => {
    setup([rule()], false);

    await screen.findByText('Packed: label and marketplace');
    expect(screen.queryByText(/also buys a label/)).not.toBeInTheDocument();
  });

  it('should show a one-line fallback and ask for nothing without automations:read', async () => {
    const { list } = setup([rule()], true, []);

    expect(await screen.findByText('Only admins and operators can open automations.')).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

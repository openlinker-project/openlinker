import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import type { AutomationRule } from '../../../automation';
import { ReturnsRulesDialog } from './returns-rules-dialog';

const copy = getMessages('returns').rmaRules;

afterEach(cleanup);

function rule(over: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 'r1',
    name: 'Mail po przyjęciu',
    trigger: 'return.received',
    triggerConfig: {},
    conditions: [],
    actions: [{ action: 'send-email', template: 'return-received' }],
    definitionHash: 'h',
    isActive: true,
    effectiveFrom: '2026-12-01T00:00:00.000Z',
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: [],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    lastRun: null,
    ...over,
  };
}

describe('ReturnsRulesDialog (#4624 E7)', () => {
  it('should list the rules on the return events and switch one off on save', async () => {
    const replace = vi.fn().mockResolvedValue(rule({ isActive: false }));
    const listByTrigger = vi.fn((trigger: string) =>
      Promise.resolve({ items: trigger === 'return.received' ? [rule()] : [], droppedCount: 0, envelopeUnreadable: false })
    );
    const onClose = vi.fn();
    renderWithProviders(<ReturnsRulesDialog open onClose={onClose} canWrite />, {
      apiClient: createMockApiClient({ automations: { listByTrigger, replace } }),
    });

    expect(await screen.findByText(copy.neverRan)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch'));
    await userEvent.click(screen.getByRole('button', { name: copy.save }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith('r1', expect.objectContaining({ isActive: false })));
    expect(onClose).toHaveBeenCalled();
  });

  it('should say when no rule acts on returns', async () => {
    const listByTrigger = vi.fn().mockResolvedValue({ items: [], droppedCount: 0, envelopeUnreadable: false });
    renderWithProviders(<ReturnsRulesDialog open onClose={vi.fn()} canWrite />, {
      apiClient: createMockApiClient({ automations: { listByTrigger } }),
    });
    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
  });
});

/**
 * Composer tests (#2365)
 *
 * The fixture matrix is deliberately ASYMMETRIC — `order.packed` allows two
 * actions, `return.received` allows one — so a test that passes only because
 * every action is legal everywhere cannot pass here.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import {
  AutomationComposerDialog,
  seedActions,
  selectCarrierConnections,
} from './automation-composer-dialog';
import { getMessages } from '../../../shared/i18n';
import type { AutomationVocabulary } from '../api/automation.types';
import { ApiError } from '../../../shared/api/api-error';
import { testRule } from './automation-test-fixtures';
import type { Connection } from '../../connections';


const VOCABULARY: AutomationVocabulary = {
  triggers: [
    {
      value: 'order.packed',
      firingMode: 'edge',
      configKey: null,
      legalActions: ['relay-status-to-source', 'dispatch-shipment'],
      legalConditionFields: ['sourceConnection', 'orderCountry', 'orderTotalGross'],
      emitted: true,
    },
    {
      value: 'return.received',
      firingMode: 'edge',
      configKey: null,
      legalActions: ['send-email'],
      legalConditionFields: ['sourceConnection'],
      emitted: true,
    },
    {
      value: 'order.on_hold_for',
      firingMode: 'deadline-sweep',
      configKey: 'withinHours',
      legalActions: ['send-email'],
      legalConditionFields: ['holdReason'],
      emitted: true,
    },
  ],
  actions: [
    {
      action: 'relay-status-to-source',
      availability: 'available',
      reason: null,
      irreversible: false,
    },
    {
      action: 'dispatch-shipment',
      availability: 'unavailable',
      reason: 'Buying a shipping label from an automation is not built yet.',
      irreversible: true,
    },
    {
      action: 'send-email',
      availability: 'partial',
      reason: 'Automation emails currently require the API process.',
      irreversible: false,
    },
  ],
  conditionFields: [],
  amountOps: ['gte', 'lt'],
  holdReasons: ['awaiting-payment', 'address-problem'],
  stepBounds: { min: 1, max: 3 },
  runOutcomes: [],
  stepStatuses: [],
  nonFiringReasons: [],
  conditionOutcomes: [],
  stepReasonCodes: [],
};

const NO_RULES = { items: [], droppedCount: 0, envelopeUnreadable: false };
const COPY = getMessages('automation').composer;

function api(overrides: { rules?: unknown[]; create?: unknown; replace?: unknown } = {}): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue([{ ...sampleConnection, id: 'c1', name: 'Main shop' }]) },
    orders: { list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 }) },
    automations: {
      listAll: vi.fn().mockResolvedValue({ ...NO_RULES, items: overrides.rules ?? [] }),
      create: (overrides.create as never) ?? vi.fn().mockResolvedValue(testRule()),
      replace: (overrides.replace as never) ?? vi.fn().mockResolvedValue(testRule()),
    },
  });
}

function renderComposerWith(
  apiClient: ReturnType<typeof createMockApiClient>,
  overrides: Partial<Parameters<typeof AutomationComposerDialog>[0]> = {},
): void {
  renderWithProviders(
    <AutomationComposerDialog
      open
      onOpenChange={vi.fn()}
      trigger="order.packed"
      vocabulary={VOCABULARY}
      {...overrides}
    />,
    { apiClient },
  );
}

function stepOptions(): (string | null)[] {
  return within(screen.getByLabelText(`${COPY.thenLabel} 1`))
    .getAllByRole('option')
    .map((option) => option.textContent);
}

describe('AutomationComposerDialog', () => {
  it('should offer only the actions legal for the trigger, marking the ones that do not work', async () => {
    renderComposerWith(api());

    await screen.findByLabelText(`${COPY.thenLabel} 1`);
    const actions = getMessages('automation').actions;
    expect(stepOptions()).toEqual([
      actions['relay-status-to-source'],
      `${actions['dispatch-shipment']}${COPY.notWorkingSuffix}`,
    ]);
  });

  it('should offer a different action set for another trigger', async () => {
    renderComposerWith(api(), { trigger: 'return.received' });

    await screen.findByLabelText(`${COPY.thenLabel} 1`);
    expect(stepOptions()).toEqual([getMessages('automation').actions['send-email']]);
  });

  it('should offer only the condition fields legal for the trigger, never the channel (#4472)', async () => {
    const user = userEvent.setup();
    renderComposerWith(api());

    await user.click(await screen.findByRole('button', { name: COPY.addCondition }));
    const fieldSelect = screen.getByLabelText(COPY.onlyIfLabel);

    expect(within(fieldSelect).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Delivery country is',
      'Order value (gross)',
    ]);
  });

  it('should drop steps and conditions the new trigger does not allow and say how many', async () => {
    const user = userEvent.setup();
    renderComposerWith(api());

    await user.click(await screen.findByRole('button', { name: COPY.addCondition }));
    await user.selectOptions(screen.getByLabelText(COPY.onlyIfLabel), 'orderCountry');
    await user.selectOptions(screen.getByLabelText(COPY.whenLabel), 'return.received');

    expect(await screen.findByText('Removed 2 items this event does not support.')).toBeInTheDocument();
    expect(screen.getByText(COPY.returnHint)).toBeInTheDocument();
  });

  it('should disable adding a step at the vocabulary cap', async () => {
    const user = userEvent.setup();
    renderComposerWith(api(), { vocabulary: { ...VOCABULARY, stepBounds: { min: 1, max: 1 } } });

    expect(await screen.findByRole('button', { name: 'At most 1 step' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: COPY.addStep })).toBeNull();
    await user.tab();
  });

  it('should show errors only after the first save attempt', async () => {
    const user = userEvent.setup();
    renderComposerWith(api());

    await screen.findByLabelText(COPY.nameLabel);
    expect(screen.queryByText(getMessages('automation').composerSchema.nameRequired)).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.save }));

    expect(await screen.findByText(getMessages('automation').composerSchema.nameRequired)).toBeInTheDocument();
  });

  it('should lock the trigger of a saved rule and send the edit as a PUT', async () => {
    const user = userEvent.setup();
    const replace = vi.fn().mockResolvedValue(testRule());
    const rule = testRule({ id: 'rule-9', name: 'Edit me' });
    renderComposerWith(api({ replace, rules: [rule] }), { rule });

    expect(await screen.findByDisplayValue('Edit me')).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.whenLabel)).toBeDisabled();
    expect(screen.getByRole('heading', { name: COPY.editTitle })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: COPY.save }));

    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace.mock.calls[0][0]).toBe('rule-9');
    expect(replace.mock.calls[0][1]).toMatchObject({ trigger: 'order.packed', name: 'Edit me' });
  });

  it('should show a seeded rule in the operator language and save its stored name back untouched (#4472)', async () => {
    const user = userEvent.setup();
    const replace = vi.fn().mockResolvedValue(testRule());
    const rule = testRule({ id: 'rule-seed', name: 'Buyer email: shipped' });
    renderComposerWith(api({ replace, rules: [rule] }), { rule });

    const shown = getMessages('automation').seededNames['order.shipped'];
    expect(await screen.findByDisplayValue(shown)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: COPY.save }));

    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    // The stored English name is what keeps the rule recognised as seeded.
    expect(replace.mock.calls[0][1]).toMatchObject({ name: 'Buyer email: shipped' });
  });

  it('should open a duplicate as a new switched-off rule named as a copy', async () => {
    const source = testRule({ name: 'Original', isActive: true });
    renderComposerWith(api({ rules: [source] }), { duplicateOf: source });

    expect(await screen.findByDisplayValue('Original (copy)')).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.switchOn)).not.toBeChecked();
    expect(screen.getByLabelText(COPY.whenLabel)).not.toBeDisabled();
  });

  it('should name the existing rule when the draft duplicates it', async () => {
    const user = userEvent.setup();
    const existing = testRule({ name: 'Already here', actions: [{ action: 'relay-status-to-source' }] });
    renderComposerWith(api({ rules: [existing] }), { duplicateOf: existing });

    await screen.findByDisplayValue('Already here (copy)');
    await user.click(screen.getByRole('button', { name: COPY.save }));

    expect(
      await screen.findByText('This rule already exists: “Already here”. Change a condition, a step or the dates.'),
    ).toBeInTheDocument();
  });

  it('should name the conflicting rule from a 409', async () => {
    const user = userEvent.setup();
    const other = testRule({ id: 'rule-7', name: 'Server knows', actions: [{ action: 'send-email', recipient: { kind: 'buyer' }, subject: '', body: 'x' }] });
    const create = vi
      .fn()
      .mockRejectedValue(new ApiError('conflict', 409, { code: 'AUTOMATION_RULE_CONFLICT', params: { conflictingRuleId: 'rule-7' } }));
    renderComposerWith(api({ create, rules: [other] }));

    await user.type(await screen.findByLabelText(COPY.nameLabel), 'Mine');
    await user.click(screen.getByRole('button', { name: COPY.save }));

    expect(await screen.findByText(/“Server knows”/)).toBeInTheDocument();
  });

  it('should ask for the money tick when switching on a rule with a paid step', async () => {
    const user = userEvent.setup();
    renderComposerWith(api());

    await user.selectOptions(await screen.findByLabelText(`${COPY.thenLabel} 1`), 'dispatch-shipment');
    expect(screen.queryByLabelText(COPY.moneyTick)).toBeNull();
    await user.click(screen.getByLabelText(COPY.switchOn));

    expect(await screen.findByLabelText(COPY.moneyTick)).toBeInTheDocument();
    expect(screen.getByText(COPY.gateRequired)).toBeInTheDocument();
  });
});

describe('seedActions', () => {
  it('should seed the one relay step for the suggestion where the event allows it', () => {
    expect(seedActions(['relay-status-to-source', 'dispatch-shipment'], true).map((a) => a.action)).toEqual([
      'relay-status-to-source',
    ]);
  });

  it('should fall back to an email, then to the first legal action, never to nothing', () => {
    expect(seedActions(['dispatch-shipment', 'send-email'], false)[0].action).toBe('send-email');
    expect(seedActions(['dispatch-shipment'], false)[0].action).toBe('dispatch-shipment');
    expect(seedActions([], false)).toHaveLength(1);
  });
});

describe('selectCarrierConnections', () => {
  const carrier: Connection = {
    ...sampleConnection,
    id: 'conn-inpost',
    name: 'InPost',
    status: 'active',
    enabledCapabilities: ['ShippingProviderManager'],
  };

  it('should select only active connections carrying the shipping capability', () => {
    const other: Connection = {
      ...sampleConnection,
      id: 'conn-allegro',
      enabledCapabilities: ['OfferManager'],
    };
    expect(selectCarrierConnections([carrier, other]).map((c) => c.id)).toEqual(['conn-inpost']);
  });

  it('should exclude a disabled carrier connection', () => {
    expect(selectCarrierConnections([{ ...carrier, status: 'disabled' }])).toHaveLength(0);
  });
});

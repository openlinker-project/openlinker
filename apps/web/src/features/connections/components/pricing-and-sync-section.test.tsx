import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { ConnectionPricingSyncView, PricingSyncSourceOverride } from '../../price-changes';
import {
  PendingPriceChangesLink,
  PricingAndSyncSection,
  type PricingAndSyncSectionProps,
} from './pricing-and-sync-section';

afterEach(cleanup);

const CHANNEL_RULE = { type: 'margin', percent: 22, rounding: 'endingIn99' } as const;
const OWN_RULE = { type: 'markup', percent: 15, rounding: 'none' } as const;

function view(
  source: Partial<ConnectionPricingSyncView['sources'][number]> = {},
  overrides: Partial<ConnectionPricingSyncView> = {}
): ConnectionPricingSyncView {
  return {
    currency: 'PLN',
    default: { mode: 'manual', rule: CHANNEL_RULE },
    sources: [
      {
        sourceConnectionId: 'src-1',
        sourceLabel: 'Main shop',
        modeOverridden: false,
        ruleOverridden: false,
        effective: { mode: 'manual', rule: CHANNEL_RULE },
        openEpisodeCount: 3,
        ...source,
      },
    ],
    ...overrides,
  };
}

interface UpdateInput {
  default: ConnectionPricingSyncView['default'];
  sourceOverrides: Record<string, PricingSyncSourceOverride>;
}

/**
 * Renders against a small stateful server: a save invalidates the read, so both
 * must agree on what was stored. Each axis is overridden only when it is sent.
 */
function render(
  initial: ConnectionPricingSyncView = view(),
  props: Partial<PricingAndSyncSectionProps> = {},
  session?: SessionUser
): { update: Mock } {
  let stored = initial;
  const update = vi.fn((_id: string, input: UpdateInput) => {
    stored = {
      ...stored,
      default: input.default,
      sources: stored.sources.map((source) => {
        const own = input.sourceOverrides[source.sourceConnectionId] ?? {};
        return {
          ...source,
          modeOverridden: own.mode !== undefined,
          ruleOverridden: Boolean(own.rule),
          effective: { mode: own.mode ?? input.default.mode, rule: own.rule ?? input.default.rule },
        };
      }),
    };
    return Promise.resolve(stored);
  });
  renderWithProviders(<PricingAndSyncSection connectionId="dest-1" {...props} />, {
    apiClient: createMockApiClient({
      pricingSync: { get: vi.fn(() => Promise.resolve(stored)), update } as never,
    }),
    sessionAdapter: createAuthenticatedSessionAdapter(session),
  });
  return { update };
}

const save = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'Save' }));
const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

async function publishAtOnce(): Promise<void> {
  const [channel] = await screen.findAllByRole('radiogroup');
  await userEvent.click(within(channel).getByRole('radio', { name: 'Publish at once' }));
}

describe('PricingAndSyncSection', () => {
  it('should show the rule and what a product costs with it', async () => {
    render();
    expect(await screen.findByLabelText('Price in the channel')).toHaveValue('margin');
    expect(screen.getByLabelText('Percent')).toHaveValue('22');
    expect(screen.getByText(/A product at PLN\s100.00 costs/)).toBeInTheDocument();
    // 100 / (1 - 0.22) = 128.21, ending in .99
    expect(byId('rule-example')).toHaveTextContent('128.99');
    expect(screen.getByText('Main shop: separate rules')).toBeInTheDocument();
  });

  it('should name no currency in the example when the channel states none', async () => {
    render(view({}, { currency: null }));
    expect(await screen.findByText('A product at 100.00 costs')).toBeInTheDocument();
  });

  it('should save in one call and hide the bar again', async () => {
    const { update } = render();
    await screen.findByLabelText('Price in the channel');
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();

    await publishAtOnce();
    await save();

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('dest-1', {
        default: { mode: 'automatic', rule: CHANNEL_RULE },
        sourceOverrides: {},
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    });
  });

  it('should take changes back without saving', async () => {
    render();
    await publishAtOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getAllByRole('radio', { name: 'Ask me' })[0]).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('should keep "no rule" as no rule when only the mode changes', async () => {
    const { update } = render(view({}, { default: { mode: 'manual', rule: null }, sources: [] }));
    await publishAtOnce();
    await save();
    await waitFor(() => {
      expect(update.mock.calls[0][1].default).toEqual({ mode: 'automatic', rule: null });
    });
  });

  it.each(['12.5', '12,5'])('should accept %s as a percentage', async (typed) => {
    const { update } = render();
    const percent = await screen.findByLabelText('Percent');
    await userEvent.clear(percent);
    await userEvent.type(percent, typed);
    expect(percent).toHaveValue(typed);
    await save();
    await waitFor(() => expect(update.mock.calls[0][1].default.rule.percent).toBe(12.5));
  });

  it('should refuse a margin of 100% or more beside the field', async () => {
    const { update } = render();
    const percent = await screen.findByLabelText('Percent');
    await userEvent.clear(percent);
    await userEvent.type(percent, '150');
    expect(screen.getByRole('alert')).toHaveTextContent('The margin must be below 100%.');
    expect(percent).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(percent, '{Enter}');
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['operator', 'viewer'] as const)('should be read only for a %s', async (role) => {
    render(view(), {}, {
      id: role,
      username: role,
      email: null,
      role,
      permissions: ['connections:read'],
    } as SessionUser);
    expect(await screen.findByTestId('pricing-read-only')).toHaveTextContent('An admin saves changes.');
    expect(screen.getByLabelText('Price in the channel')).toBeDisabled();
    expect(screen.getByLabelText('Percent')).toBeDisabled();
    expect(screen.getByTestId('source-own-toggle')).toBeDisabled();
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  });

  describe('separate rules of a source (#3729)', () => {
    it('should start from the channel rules and ask before removing saved ones', async () => {
      const { update } = render();
      await userEvent.click(await screen.findByTestId('source-own-toggle'));
      await save();
      await waitFor(() => {
        expect(update.mock.calls[0][1].sourceOverrides).toEqual({
          'src-1': { mode: 'manual', rule: CHANNEL_RULE },
        });
      });

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
      await userEvent.click(screen.getByTestId('source-own-toggle'));
      await save();
      expect(await screen.findByText(/After saving, the channel's rules apply: Main shop/)).toBeInTheDocument();
      expect(update).toHaveBeenCalledTimes(1);
      await userEvent.click(screen.getByRole('button', { name: 'Remove and save' }));
      await waitFor(() => expect(update.mock.calls[1][1].sourceOverrides).toEqual({}));
    });

    it('should seed a neutral rule when the channel has none', async () => {
      const none = { mode: 'manual', rule: null } as const;
      const { update } = render(view({ effective: none }, { default: none }));
      await userEvent.click(await screen.findByTestId('source-own-toggle'));
      await save();
      await waitFor(() => {
        expect(update.mock.calls[0][1]).toEqual({
          default: none,
          sourceOverrides: {
            'src-1': { mode: 'manual', rule: { type: 'passthrough', percent: 0, rounding: 'none' } },
          },
        });
      });
    });

    it('should leave a mode-only override without a rule of its own', async () => {
      const { update } = render(
        view({ modeOverridden: true, effective: { mode: 'automatic', rule: CHANNEL_RULE } })
      );
      expect(await screen.findByTestId('source-own-toggle')).toBeChecked();
      expect(byId('source-src-1-type')).toHaveValue('inherit');

      await userEvent.selectOptions(byId('rule-type'), 'passthrough');
      await save();
      await waitFor(() => {
        expect(update.mock.calls[0][1].sourceOverrides).toEqual({ 'src-1': { mode: 'automatic' } });
      });
    });

    it('should leave a rule-only override without a mode of its own, and say so', async () => {
      const { update } = render(
        view({ ruleOverridden: true, effective: { mode: 'manual', rule: OWN_RULE } })
      );
      expect(await screen.findByText('Follows the rules above.')).toBeInTheDocument();
      await publishAtOnce();
      await save();
      await waitFor(() => {
        expect(update.mock.calls[0][1].sourceOverrides).toEqual({ 'src-1': { rule: OWN_RULE } });
      });
    });

    it('should drop only the rule when the source goes back to the rules above', async () => {
      const { update } = render(
        view({
          modeOverridden: true,
          ruleOverridden: true,
          effective: { mode: 'automatic', rule: OWN_RULE },
        })
      );
      await screen.findByTestId('source-own-toggle');
      await userEvent.selectOptions(byId('source-src-1-type'), 'inherit');
      await save();
      await userEvent.click(await screen.findByRole('button', { name: 'Remove and save' }));
      await waitFor(() => {
        expect(update.mock.calls[0][1].sourceOverrides).toEqual({ 'src-1': { mode: 'automatic' } });
      });
    });
  });

  describe('deep links', () => {
    it('should only show the source for ?source=', async () => {
      render(view(), { initialExpandSourceId: 'src-1' });
      expect(await screen.findByTestId('source-own-toggle')).not.toBeChecked();
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    });

    it('should open separate rules on request without calling it a change', async () => {
      render(view(), { initialExpandSourceId: 'src-1', initialCreateOverrideForSourceId: 'src-1' });
      const toggle = await screen.findByTestId('source-own-toggle');
      expect(toggle).toBeChecked();
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();

      await userEvent.click(toggle);
      await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(screen.getByTestId('source-own-toggle')).toBeChecked();
    });

    it('should say so when the source is gone', async () => {
      render(view(), { initialExpandSourceId: 'src-9' });
      expect(await screen.findByText('This shop is no longer a source of this channel.')).toBeInTheDocument();
    });
  });
});

describe('PendingPriceChangesLink', () => {
  function renderLink(openEpisodeCount: number): void {
    renderWithProviders(<PendingPriceChangesLink connectionId="dest-1" />, {
      apiClient: createMockApiClient({
        pricingSync: { get: vi.fn().mockResolvedValue(view({ openEpisodeCount })) },
      }),
    });
  }

  it('should open the queue filtered to this channel', async () => {
    renderLink(3);
    expect(
      await screen.findByRole('link', { name: '3 price changes wait for a decision' })
    ).toHaveAttribute('href', '/listings/price-changes?queueConn=dest-1');
  });

  it('should speak of one change in the singular', async () => {
    renderLink(1);
    expect(await screen.findByText('1 price change waits for a decision')).toBeInTheDocument();
  });
});

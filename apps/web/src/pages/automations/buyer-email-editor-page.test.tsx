/**
 * Buyer email editor (#4472)
 *
 * Pins: saving writes the formatted body, the senders and the rule's channel
 * scope; a fixed channel list stays a list on save even when it names every
 * channel, while a rule with no list keeps none; with no channel on, nothing is
 * saved and the operator is told why; the test send carries the senders on
 * screen for the channel the preview shows.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '../../shared/i18n';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastDescription,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import type { SessionUser } from '../../shared/auth/session.types';
import type { Connection } from '../../features/connections';
import type { AutomationRule } from '../../features/automation';
import type { MailboxView } from '../../features/mailboxes';
import { BuyerEmailEditorPage } from './buyer-email-editor-page';

const ADMIN: SessionUser = {
  id: 'user_1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  permissions: ['automations:read', 'automations:write', 'connections:read'],
  analyticsConsent: true,
};

const SHOP: Connection = {
  ...sampleConnection,
  id: 'conn-shop',
  name: 'Shop',
  config: { buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-1' } },
};

const MAILBOX = {
  id: 'mb-1',
  fromAddress: 'shop@a.example',
  fromName: 'Shop A',
} as MailboxView;

function shippedRule(conditions: unknown[] = []): AutomationRule {
  return {
    id: 'rule-shipped',
    name: 'Buyer email: shipped',
    trigger: 'order.shipped',
    triggerConfig: {},
    conditions,
    actions: [
      {
        action: 'send-email',
        recipient: { kind: 'buyer' },
        subject: 'Shipped {order.reference}',
        body: 'Hello',
        buyerEmailTemplate: 'shipped',
      },
    ],
    definitionHash: 'h',
    isActive: true,
    effectiveFrom: '2026-10-29',
    effectiveTo: null,
    hasIrreversibleAction: false,
    actionAvailability: [],
    moneyAckByUserId: null,
    moneyAckAt: null,
    createdAt: '2026-10-29T00:00:00.000Z',
    updatedAt: '2026-10-29T00:00:00.000Z',
    lastRun: null,
  };
}

const listOf = (ids: string[]): unknown => ({ field: 'sourceConnection', op: 'in', value: ids });

function renderEditor(rule: AutomationRule) {
  const replace = vi.fn().mockResolvedValue(rule);
  const sendTest = vi.fn().mockResolvedValue(undefined);
  renderWithProviders(
    <Routes>
      <Route path="/automations/emails/:template" element={<BuyerEmailEditorPage />} />
    </Routes>,
    {
      route: '/automations/emails/shipped',
      sessionAdapter: createAuthenticatedSessionAdapter(ADMIN),
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([SHOP]) },
        mailboxes: { list: vi.fn().mockResolvedValue({ accountMailboxId: null, mailboxes: [MAILBOX] }) },
        automations: {
          listByTrigger: vi.fn().mockResolvedValue({ items: [rule], droppedCount: 0 }),
          get: vi.fn().mockResolvedValue(rule),
          replace,
        },
        buyerEmails: { sendTest },
      }),
    },
  );
  return { replace, sendTest };
}

afterEach(cleanup);

describe('BuyerEmailEditorPage (#4472)', () => {
  it('should save the formatted body and leave a rule with no channel list without one', async () => {
    const { replace } = renderEditor(shippedRule());

    await userEvent.click(await screen.findByTestId('buyer-email-save'));

    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const [, written] = replace.mock.calls[0] as [string, { conditions: unknown[]; actions: Array<Record<string, unknown>> }];
    expect(written.conditions).toEqual([]);
    expect(written.actions[0]).toMatchObject({ bodyFormat: 'html', subject: 'Shipped {order.reference}' });
  });

  it('should keep a fixed channel list on save, even when it names every channel', async () => {
    const { replace } = renderEditor(shippedRule([listOf(['conn-shop'])]));

    await userEvent.click(await screen.findByTestId('buyer-email-save'));

    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const [, written] = replace.mock.calls[0] as [string, { conditions: unknown[] }];
    expect(written.conditions).toEqual([listOf(['conn-shop'])]);
  });

  it('should save nothing and say why when no channel is on', async () => {
    // The rule's list names only a channel that is gone, so every current one is off.
    const { replace } = renderEditor(shippedRule([listOf(['conn-gone'])]));

    await userEvent.click(await screen.findByTestId('buyer-email-save'));

    expect(await findToastDescription(getMessages('buyer-emails').editor.channels.noneOn)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("should send the test from the previewed channel with the senders on screen", async () => {
    const { sendTest } = renderEditor(shippedRule());

    expect(await screen.findByTestId('buyer-email-preview-from')).toHaveTextContent('shop@a.example');
    await userEvent.click(screen.getByTestId('buyer-email-test-send'));

    await waitFor(() => expect(sendTest).toHaveBeenCalledTimes(1));
    expect(sendTest.mock.calls[0]?.[0]).toMatchObject({
      connectionId: 'conn-shop',
      templateKey: 'shipped',
      to: 'admin@example.com',
      bodyFormat: 'html',
      senders: {},
    });
  });
});

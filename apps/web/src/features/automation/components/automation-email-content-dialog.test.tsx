/**
 * Automation email content dialog (#4472)
 *
 * Pins: the preview's From is the address the step really sends from (the
 * step's pick for the channel, else the channel's default; the account mailbox
 * for a fixed address); the test send carries the step's senders; "Done" hands
 * the content back and refuses an empty message.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { Connection } from '../../connections';
import type { MailboxView } from '../../mailboxes';
import { AutomationEmailContentDialog, type AutomationEmailContentDialogProps } from './automation-email-content-dialog';

const ADMIN: SessionUser = {
  id: 'user_1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  permissions: ['automations:read', 'automations:write'],
  analyticsConsent: true,
};

const SHOP: Connection = {
  ...sampleConnection,
  id: 'conn-shop',
  name: 'Shop',
  config: { buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-default' } },
};

const mailbox = (id: string, fromAddress: string): MailboxView => ({ id, fromAddress, fromName: '' }) as MailboxView;

function renderDialog(props: Partial<AutomationEmailContentDialogProps> = {}) {
  const sendTest = vi.fn().mockResolvedValue(undefined);
  const onApply = vi.fn();
  renderWithProviders(
    <AutomationEmailContentDialog
      open
      onOpenChange={vi.fn()}
      subject="Shipped"
      body="<p>Hello</p>"
      bodyFormat="html"
      recipientKind="buyer"
      senders={{}}
      orderSources={[SHOP]}
      onApply={onApply}
      {...props}
    />,
    {
      sessionAdapter: createAuthenticatedSessionAdapter(ADMIN),
      apiClient: createMockApiClient({
        buyerEmails: { sendTest },
        mailboxes: {
          list: vi.fn().mockResolvedValue({
            accountMailboxId: 'mb-account',
            mailboxes: [
              mailbox('mb-default', 'default@shop.example'),
              mailbox('mb-picked', 'picked@shop.example'),
              mailbox('mb-account', 'account@ol.example'),
            ],
          }),
        },
      }),
    },
  );
  return { sendTest, onApply };
}

afterEach(cleanup);

describe('AutomationEmailContentDialog (#4472)', () => {
  it("should preview from the channel's default mailbox when the step picks none", async () => {
    renderDialog();
    await waitFor(() =>
      expect(screen.getByTestId('automation-email-preview-from')).toHaveTextContent('default@shop.example'),
    );
  });

  it("should preview from the step's own pick and send the test with the step's senders", async () => {
    const { sendTest } = renderDialog({ senders: { 'conn-shop': 'mb-picked' } });
    await waitFor(() =>
      expect(screen.getByTestId('automation-email-preview-from')).toHaveTextContent('picked@shop.example'),
    );

    // The dialog mounts before the session resolves, so the address is typed here.
    await userEvent.clear(screen.getByTestId('automation-email-test-to'));
    await userEvent.type(screen.getByTestId('automation-email-test-to'), 'admin@example.com');
    await userEvent.click(screen.getByTestId('automation-email-test-send'));

    await waitFor(() => expect(sendTest).toHaveBeenCalledTimes(1));
    expect(sendTest.mock.calls[0]?.[0]).toMatchObject({
      connectionId: 'conn-shop',
      to: 'admin@example.com',
      bodyFormat: 'html',
      senders: { 'conn-shop': 'mb-picked' },
    });
    expect(await screen.findByTestId('automation-email-test-sent')).toBeInTheDocument();
  });

  it('should preview a fixed-address email from the account mailbox', async () => {
    renderDialog({ recipientKind: 'address' });
    await waitFor(() =>
      expect(screen.getByTestId('automation-email-preview-from')).toHaveTextContent('account@ol.example'),
    );
  });

  it('should hand the content back on Done', async () => {
    const { onApply } = renderDialog();

    await userEvent.click(screen.getByTestId('automation-email-content-apply'));

    expect(onApply).toHaveBeenCalledWith({ subject: 'Shipped', body: '<p>Hello</p>' });
  });

  it('should refuse an empty message on Done', async () => {
    const { onApply } = renderDialog({ body: '<p></p>' });

    await userEvent.click(screen.getByTestId('automation-email-content-apply'));

    expect(onApply).not.toHaveBeenCalled();
  });
});

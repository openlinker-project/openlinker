/**
 * Automation email channels (#4472)
 *
 * Pins: a channel with no address says buyers will not get the email; the
 * switch turns a channel off as `'none'`; picking another address writes that
 * mailbox for the channel; the composer variant has no switch.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '../../../shared/i18n';
import { renderWithProviders } from '../../../test/test-utils';
import type { EmailChannel, EmailSender } from '../lib/email-channels';
import { AutomationEmailChannels } from './automation-email-channels';

const SHOP: EmailChannel = {
  id: 'conn-shop',
  name: 'Shop',
  marketplace: false,
  defaultMailboxId: 'mb-1',
  addresses: [{ mailboxId: 'mb-2', label: 'shipping' }],
};
const BARE: EmailChannel = { id: 'conn-bare', name: 'Bare', marketplace: false, defaultMailboxId: null, addresses: [] };
const MAILBOXES: EmailSender[] = [
  { id: 'mb-1', fromAddress: 'shop@a.example', fromName: '' },
  { id: 'mb-2', fromAddress: 'ship@a.example', fromName: '' },
];

function renderChannels(props: { senders?: Record<string, string>; allowOff?: boolean } = {}) {
  const onSendersChange = vi.fn();
  renderWithProviders(
    <AutomationEmailChannels
      channels={[SHOP, BARE]}
      marketplaceCount={0}
      mailboxes={MAILBOXES}
      senders={props.senders ?? {}}
      onSendersChange={onSendersChange}
      {...(props.allowOff === undefined ? {} : { allowOff: props.allowOff })}
    />,
  );
  return { onSendersChange };
}

afterEach(cleanup);

describe('AutomationEmailChannels (#4472)', () => {
  it('should say buyers of a channel with no address will not get the email', () => {
    renderChannels();
    expect(screen.getAllByText(getMessages('buyer-emails').editor.channels.noAddressRow).length).toBeGreaterThan(0);
  });

  it("should switch a channel off as 'none'", async () => {
    const { onSendersChange } = renderChannels();

    await userEvent.click(screen.getAllByTestId('buyer-email-channel-switch-conn-shop')[0]);

    expect(onSendersChange).toHaveBeenCalledWith({ 'conn-shop': 'none' });
  });

  it("should write another of the channel's addresses as its sender", () => {
    const { onSendersChange } = renderChannels();

    fireEvent.change(screen.getAllByTestId('buyer-email-channel-from-conn-shop')[0], { target: { value: 'mb-2' } });

    expect(onSendersChange).toHaveBeenCalledWith({ 'conn-shop': 'mb-2' });
  });

  it('should offer no switch where the rule decides its channels', () => {
    renderChannels({ allowOff: false });
    expect(screen.queryByTestId('buyer-email-channel-switch-conn-shop')).not.toBeInTheDocument();
  });
});

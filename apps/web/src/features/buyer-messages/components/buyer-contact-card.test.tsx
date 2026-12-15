import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../shared/api/api-error';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type {
  BuyerContactCapabilities,
  BuyerThread,
  OpenedBuyerThread,
  OrderBuyerContact,
} from '../api/buyer-messages.types';
import { BuyerContactCard } from './buyer-contact-card';

const caps = (over: Partial<BuyerContactCapabilities> = {}): BuyerContactCapabilities => ({
  connectionId: 'conn-1',
  connectionName: 'sklep-glowny',
  platformType: 'allegro',
  readsThreads: true,
  reply: 'message',
  replyLimits: {
    conversation: {
      maxTextLength: 2000,
      attachments: { maxCount: 5, maxBytes: 5 * 1024 * 1024, mimeTypes: ['application/pdf'] },
    },
    claim: { maxTextLength: 20000, attachments: null },
  },
  messagesPanelName: null,
  readsReturnComments: false,
  accessMissing: false,
  lastCheckedAt: '2026-12-14T10:28:00.000Z',
  ...over,
});

const thread: BuyerThread = {
  id: 't-1',
  connectionId: 'conn-1',
  externalThreadId: 'th-1',
  kind: 'conversation',
  internalOrderId: 'ol_order_1',
  externalOrderId: 'f1',
  offerExternalId: null,
  offerTitle: null,
  subject: null,
  buyerLabel: 'jan_k',
  lastMessageAt: '2026-12-14T09:00:00.000Z',
  lastMessageAuthor: 'buyer',
  lastMessagePreview: 'Czy mogę dopisać drugą paczkę?',
  unread: true,
  awaitingReply: true,
  claimStatus: null,
  claimReplyDeadlineAt: null,
  closed: false,
  channelUrl: 'https://salescenter.allegro.com/orders/f1',
};

const opened: OpenedBuyerThread = {
  record: thread,
  messages: [
    {
      externalMessageId: 'm1',
      author: 'buyer',
      text: 'Czy mogę dopisać drugą paczkę?',
      createdAt: '2026-12-14T09:00:00.000Z',
      attachments: [],
    },
  ],
  replyLimits: null,
  bodiesNotStored: false,
};

function contact(over: Partial<OrderBuyerContact>): OrderBuyerContact {
  return {
    internalOrderId: 'ol_order_1',
    capabilities: caps(),
    threads: [],
    customerNotes: null,
    messageTypes: null,
    returnComments: null,
    failedParts: [],
    ...over,
  };
}

function render(
  c: OrderBuyerContact | null,
  extra: Record<string, unknown> = {}
): ReturnType<typeof createMockApiClient> {
  const apiClient = createMockApiClient({
    buyerMessages: {
      orderContact: vi.fn().mockResolvedValue(c),
      openThread: vi.fn().mockResolvedValue(opened),
      ...extra,
    },
  });
  renderWithProviders(<BuyerContactCard internalOrderId="ol_order_1" channelLabel="Allegro" />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return apiClient;
}

afterEach(cleanup);

describe('BuyerContactCard (#3609)', () => {
  it('should show the conversation and send a reply', async () => {
    const reply = vi.fn().mockResolvedValue(thread);
    render(contact({ threads: [thread] }), { reply });

    expect(await screen.findByText('Czy mogę dopisać drugą paczkę?')).toBeInTheDocument();
    expect(screen.getByText('New message')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Reply')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Tak, dopiszę.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(reply).toHaveBeenCalledWith('t-1', { text: 'Tak, dopiszę.', files: [] })
    );
  });

  it('should say the buyer got no email when the channel saved the reply without mailing it', async () => {
    const reply = vi.fn().mockResolvedValue({ ...thread, buyerEmailed: false });
    render(contact({ threads: [thread] }), { reply });

    await waitFor(() => expect(screen.getByLabelText('Reply')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Tak, dopiszę.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('status')).toHaveTextContent('did not email the buyer');
  });

  it("should keep the text and show the channel's own reason when the reply is refused", async () => {
    const reply = vi
      .fn()
      .mockRejectedValue(
        new ApiError('refused', 422, {
          code: 'BUYER_MESSAGE_REFUSED',
          providerMessage: 'Limit wiadomości',
        })
      );
    render(contact({ threads: [thread] }), { reply });

    await waitFor(() => expect(screen.getByLabelText('Reply')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Tak' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Limit wiadomości');
    expect(screen.getByLabelText('Reply')).toHaveValue('Tak');
  });

  it('should say when OpenLinker has no access to the messages', async () => {
    render(contact({ capabilities: caps({ accessMissing: true }), threads: [thread] }));
    expect(await screen.findByText('No access to messages')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reconnect the account' })).toHaveAttribute(
      'href',
      '/connections/conn-1'
    );
  });

  it('should offer only the message types a channel without messages gives, and send them there', async () => {
    render(
      contact({
        capabilities: caps({
          platformType: 'amazon',
          readsThreads: false,
          reply: 'message-types',
          messagesPanelName: 'Seller Central',
        }),
        messageTypes: [
          {
            id: 'confirmDeliveryDetails',
            text: { maxLength: 2000 },
            files: null,
            needsCoverageDates: false,
          },
          {
            id: 'invoice',
            text: null,
            files: { minCount: 1, maxCount: 5 },
            needsCoverageDates: false,
          },
        ],
      })
    );
    const select = await screen.findByLabelText('Message type');
    fireEvent.change(select, { target: { value: 'invoice' } });
    expect(
      screen.getByText('This message needs a file. Send it in Seller Central.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send through Allegro' })).toBeDisabled();
  });

  it('should show return comments read-only with the reason in the operator language', async () => {
    render(
      contact({
        capabilities: caps({
          platformType: 'erli',
          readsThreads: false,
          reply: 'none',
          readsReturnComments: true,
        }),
        returnComments: [{ text: 'Pęknięta obudowa', reason: 'itemDamaged', createdAt: null }],
      })
    );
    expect(await screen.findByText('Pęknięta obudowa')).toBeInTheDocument();
    expect(screen.getByText(/Item damaged, parcel intact/)).toBeInTheDocument();
  });

  it('should render nothing for an order whose channel is not known', async () => {
    const api = render(contact({ capabilities: null }));
    await waitFor(() => expect(api.buyerMessages.orderContact).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('contact-card')).toBeNull());
  });
});

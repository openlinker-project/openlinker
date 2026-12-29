import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { BuyerMessagesApi } from '../../features/buyer-messages/api/buyer-messages.api';
import type {
  BuyerContactCapabilities,
  BuyerInboxPage,
  BuyerThread,
  OpenedBuyerThread,
} from '../../features/buyer-messages/api/buyer-messages.types';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { BuyerMessagesPage } from './buyer-messages-page';

const caps: BuyerContactCapabilities = {
  connectionId: 'conn-1',
  connectionName: 'sklep-glowny',
  platformType: 'allegro',
  readsThreads: true,
  reply: 'message',
  replyLimits: null,
  messagesPanelName: null,
  readsReturnComments: false,
  accessMissing: false,
  lastCheckedAt: null,
};

function thread(id: string, buyerLabel: string): BuyerThread & { orderNumber: string | null } {
  return {
    id,
    connectionId: 'conn-1',
    externalThreadId: `ext-${id}`,
    kind: 'conversation',
    internalOrderId: null,
    externalOrderId: null,
    offerExternalId: null,
    offerTitle: null,
    subject: null,
    buyerLabel,
    lastMessageAt: null,
    lastMessageAuthor: 'buyer',
    lastMessagePreview: `preview ${id}`,
    unread: false,
    awaitingReply: false,
    claimStatus: null,
    claimReplyDeadlineAt: null,
    closed: false,
    channelUrl: null,
    orderNumber: null,
  };
}

function page(items: BuyerInboxPage['items'], total = items.length): BuyerInboxPage {
  return {
    items,
    total,
    counts: { all: total, unread: 0, awaiting: 0, claim: 0 },
    connections: [caps],
  };
}

type InboxMock = Mock<BuyerMessagesApi['inbox']>;

const inboxReturning = (p: BuyerInboxPage): InboxMock =>
  vi.fn<BuyerMessagesApi['inbox']>().mockResolvedValue(p);

function render(
  route: string,
  inbox: InboxMock,
  extra: Partial<BuyerMessagesApi> = {}
): Mock {
  const opened = (id: string): OpenedBuyerThread => ({
    record: thread(id, id),
    messages: [],
    replyLimits: null,
    bodiesNotStored: false,
  });
  const openThread = vi.fn().mockImplementation((id: string) => Promise.resolve(opened(id)));
  const apiClient = createMockApiClient({ buyerMessages: { inbox, openThread, ...extra } });
  renderWithProviders(<BuyerMessagesPage />, {
    apiClient,
    route,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return openThread;
}

afterEach(cleanup);

describe('BuyerMessagesPage (#3609)', () => {
  it('should read the filter, channel and opened thread from the URL', async () => {
    const inbox = inboxReturning(page([thread('t-1', 'anna'), thread('t-2', 'jan')]));
    const openThread = render('/?filter=unread&connectionId=conn-1&thread=t-2', inbox);

    await waitFor(() =>
      expect(inbox).toHaveBeenCalledWith({
        filter: 'unread',
        connectionId: 'conn-1',
        limit: 50,
        offset: 0,
      })
    );
    await waitFor(() => expect(openThread).toHaveBeenCalledWith('t-2'));
    expect(openThread).not.toHaveBeenCalledWith('t-1');
    expect(screen.getByRole('button', { name: /New/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Channel')).toHaveValue('conn-1');
  });

  it('should mark read only the thread the operator clicked, and keep it open', async () => {
    const unread = (id: string): BuyerInboxPage['items'][number] => ({
      ...thread(id, id),
      unread: true,
    });
    let left = [unread('t-1'), unread('t-2')];
    const inbox = vi
      .fn<BuyerMessagesApi['inbox']>()
      .mockImplementation(() => Promise.resolve(page(left)));
    const markThreadRead = vi.fn((id: string) => {
      left = left.filter((t) => t.id !== id);
      return Promise.resolve();
    });
    const openThread = vi.fn((id: string) =>
      Promise.resolve({
        record: unread(id),
        messages: [
          {
            externalMessageId: `m-${id}`,
            author: 'buyer' as const,
            text: `text ${id}`,
            createdAt: '2026-12-14T09:00:00.000Z',
            attachments: [],
          },
        ],
        replyLimits: null,
        bodiesNotStored: false,
      })
    );
    render('/?filter=unread', inbox, { openThread, markThreadRead });

    // The first thread is shown as a preview, and nothing is marked.
    expect(await screen.findByText('text t-1')).toBeInTheDocument();
    expect(markThreadRead).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByTestId('inbox-row')[0]);
    await waitFor(() => expect(screen.getAllByTestId('inbox-row')).toHaveLength(1));

    // t-1 left the Unread list but stays open; t-2 was never opened.
    expect(screen.getByText('text t-1')).toBeInTheDocument();
    expect(openThread).not.toHaveBeenCalledWith('t-2');
    expect(markThreadRead.mock.calls).toEqual([['t-1']]);
  });

  it('should ask for the next page by offset', async () => {
    const items = Array.from({ length: 50 }, (_, i) => thread(`t-${i}`, `buyer ${i}`));
    const inbox = inboxReturning(page(items, 120));
    render('/', inbox);

    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(inbox).toHaveBeenCalledWith({
        filter: 'all',
        connectionId: undefined,
        limit: 50,
        offset: 50,
      })
    );
  });

  it('should say nobody wrote when the inbox is empty', async () => {
    render('/', inboxReturning(page([])));
    expect(await screen.findByText('No buyer messages')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });
});

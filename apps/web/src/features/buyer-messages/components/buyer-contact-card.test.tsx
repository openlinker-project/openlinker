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
  OrderEmail,
  OrderEmailContact,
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
    email: null,
    failedParts: [],
    ...over,
  };
}

const viewer = createAuthenticatedSessionAdapter({
  id: 'u2',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: [],
  analyticsConsent: true,
});

function render(
  c: OrderBuyerContact | null,
  extra: Record<string, unknown> = {},
  sessionAdapter = createAuthenticatedSessionAdapter()
): ReturnType<typeof createMockApiClient> {
  const apiClient = createMockApiClient({
    buyerMessages: {
      orderContact: vi.fn().mockResolvedValue(c),
      openThread: vi.fn().mockResolvedValue(opened),
      ...extra,
    },
  });
  renderWithProviders(<BuyerContactCard internalOrderId="ol_order_1" channelLabel="Allegro" orderNumber="KP9" />, {
    apiClient,
    sessionAdapter,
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
          params: { reason: 'channel-refused' },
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

  it('should explain a coded refusal in plain words instead of the channel text', async () => {
    const reply = vi.fn().mockRejectedValue(
      new ApiError('refused', 422, {
        code: 'BUYER_MESSAGE_REFUSED',
        params: { reason: 'module-outdated' },
      })
    );
    render(contact({ threads: [thread] }), { reply });

    await waitFor(() => expect(screen.getByLabelText('Reply')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Tak' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The OpenLinker module in the shop is too old to send replies. Update the module in the shop.'
    );
  });

  it('should fall back to the generic refusal for a reason this build does not know', async () => {
    const reply = vi.fn().mockRejectedValue(
      new ApiError('refused', 422, { code: 'BUYER_MESSAGE_REFUSED', params: { reason: 'new' } })
    );
    render(contact({ threads: [thread] }), { reply });

    await waitFor(() => expect(screen.getByLabelText('Reply')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'Tak' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Allegro did not accept the message. The text stayed in the field.'
    );
  });

  it('should mark a thread read once, only after the operator acts on it', async () => {
    const markThreadRead = vi.fn().mockResolvedValue(undefined);
    const other = { ...thread, id: 't-2', subject: 'Second' };
    render(contact({ threads: [thread, other] }), {
      markThreadRead,
      openThread: vi.fn((id: string) =>
        Promise.resolve({ ...opened, record: id === 't-2' ? other : thread })
      ),
    });

    const reply = await screen.findByLabelText('Reply');
    expect(markThreadRead).not.toHaveBeenCalled();

    fireEvent.focus(reply);
    await waitFor(() => expect(markThreadRead).toHaveBeenCalled());
    fireEvent.click(reply);
    expect(markThreadRead.mock.calls).toEqual([['t-1']]);
  });

  it('should never mark a thread read for a viewer', async () => {
    const markThreadRead = vi.fn().mockResolvedValue(undefined);
    render(contact({ threads: [thread] }), { markThreadRead }, viewer);

    expect(await screen.findByText('Czy mogę dopisać drugą paczkę?')).toBeInTheDocument();
    expect(screen.getByLabelText('Reply')).toBeDisabled();
    fireEvent.click(screen.getByText('Czy mogę dopisać drugą paczkę?'));
    expect(markThreadRead).not.toHaveBeenCalled();
  });

  it('should not mark a thread that is already read', async () => {
    const markThreadRead = vi.fn().mockResolvedValue(undefined);
    const read = { ...thread, unread: false };
    render(contact({ threads: [read] }), {
      markThreadRead,
      openThread: vi.fn().mockResolvedValue({ ...opened, record: read }),
    });

    await waitFor(() => expect(screen.getByLabelText('Reply')).toBeEnabled());
    fireEvent.click(screen.getByLabelText('Reply'));
    expect(markThreadRead).not.toHaveBeenCalled();
  });

  it('should render nothing for an order OpenLinker does not know', async () => {
    const api = render(null, {
      orderContact: vi.fn().mockRejectedValue(
        new ApiError('missing', 404, { code: 'BUYER_MESSAGE_ORDER_NOT_FOUND' })
      ),
    });
    await waitFor(() => expect(api.buyerMessages.orderContact).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('contact-card')).toBeNull());
    expect(screen.queryByText(/Could not load/)).toBeNull();
  });

  it('should send a message type with its text', async () => {
    const sendMessageType = vi.fn().mockResolvedValue(undefined);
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
        ],
      }),
      { sendMessageType }
    );
    fireEvent.change(await screen.findByLabelText('Message type'), {
      target: { value: 'confirmDeliveryDetails' },
    });
    fireEvent.change(screen.getByLabelText(/Text in the buyer/), { target: { value: ' Hi ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send through Allegro' }));
    await waitFor(() =>
      expect(sendMessageType).toHaveBeenCalledWith('ol_order_1', {
        typeId: 'confirmDeliveryDetails',
        text: 'Hi',
        files: [],
        coverage: null,
      })
    );
  });

  it('should save a note for the buyer and clear the field', async () => {
    const writeCustomerNote = vi.fn().mockResolvedValue(undefined);
    render(
      contact({
        capabilities: caps({ platformType: 'shop', readsThreads: false, reply: 'customer-note' }),
        customerNotes: { mode: 'append', notes: [], privateNote: null },
      }),
      { writeCustomerNote }
    );
    const field = await screen.findByLabelText('New note for the buyer');
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: 'Paczka jutro' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(writeCustomerNote).toHaveBeenCalledWith('ol_order_1', 'Paczka jutro'));
    await waitFor(() => expect(field).toHaveValue(''));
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

describe('BuyerContactCard email to the buyer (#4735)', () => {
  const sent: OrderEmail = {
    id: 'e-1',
    status: 'sent',
    subject: 'Order KP9',
    text: 'Your parcel leaves today.',
    sentByName: 'Anna',
    createdAt: '2026-12-30T10:00:00.000Z',
  };
  const emailContact = (over: Partial<OrderEmailContact> = {}): OrderBuyerContact =>
    contact({
      capabilities: caps({ readsThreads: false, reply: 'email', replyLimits: null }),
      email: {
        availability: 'ready',
        answersGoTo: 'shop@example.com',
        maxSubjectLength: 200,
        maxTextLength: 5000,
        emails: [],
        ...over,
      },
    });
  const write = async (text: string): Promise<HTMLElement> => {
    const field = await screen.findByLabelText('Email to the buyer');
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: text } });
    return screen.getByRole('button', { name: 'Send email' });
  };

  it('should send the email with the order number as subject and say where the answer goes', async () => {
    const sendEmail = vi.fn().mockResolvedValue(sent);
    render(emailContact(), { sendEmail });

    const button = await write('Hello');
    expect(screen.getByText(/answer goes to shop@example.com/)).toBeInTheDocument();
    fireEvent.click(button);

    await waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    const [orderId, input] = sendEmail.mock.calls[0] as [string, Record<string, string>];
    expect(orderId).toBe('ol_order_1');
    expect(input).toMatchObject({ subject: 'Order KP9', text: 'Hello' });
    expect(input.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Sent.');
    expect(screen.getByLabelText('Email to the buyer')).toHaveValue('');
  });

  it('should send one email on a double click', async () => {
    const sendEmail = vi.fn().mockReturnValue(new Promise(() => undefined));
    render(emailContact(), { sendEmail });

    const form = (await write('Hello')).closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('should repeat the same request after no answer, and a new one once the text changed', async () => {
    const sendEmail = vi.fn().mockRejectedValue(new Error('network'));
    render(emailContact(), { sendEmail });
    const ids = (): string[] =>
      sendEmail.mock.calls.map((c) => (c[1] as { requestId: string }).requestId);

    fireEvent.click(await write('Hello'));
    expect(await screen.findByRole('alert')).toHaveTextContent('never goes out twice');
    fireEvent.click(await write('Hello'));
    await waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(2));
    fireEvent.click(await write('Hello again'));
    await waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(3));

    expect(ids()[1]).toBe(ids()[0]);
    expect(ids()[2]).not.toBe(ids()[0]);
  });

  it('should keep the text and make a new request after a refused send', async () => {
    const refused = new ApiError('refused', 422, {
      code: 'BUYER_MESSAGE_REFUSED',
      params: { reason: 'email-not-sent' },
    });
    const sendEmail = vi.fn().mockRejectedValue(refused);
    render(emailContact(), { sendEmail });

    fireEvent.click(await write('Hello'));
    expect(await screen.findByRole('alert')).toHaveTextContent('mail server did not take the email');
    expect(screen.getByLabelText('Email to the buyer')).toHaveValue('Hello');
    fireEvent.click(await write('Hello'));
    await waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(2));

    const [first, second] = sendEmail.mock.calls.map((c) => (c[1] as { requestId: string }).requestId);
    expect(second).not.toBe(first);
  });

  it('should show sent emails oldest first, with who sent them and how it ended', async () => {
    render(
      emailContact({
        emails: [
          { ...sent, id: 'e-3', status: 'sending', text: 'Third' },
          { ...sent, id: 'e-2', status: 'failed', text: 'Second' },
          { ...sent, id: 'e-1', subject: null, text: null },
        ],
      })
    );

    const rows = await screen.findAllByTestId('message');
    expect(rows[0]).toHaveTextContent('does not keep the text');
    expect(rows[0]).toHaveTextContent('Anna');
    expect(rows[1]).toHaveTextContent('Not sent');
    expect(rows[2]).toHaveTextContent('not known whether this email went out');
  });

  it('should link to the connection when it has no mailbox', async () => {
    render(emailContact({ availability: 'no-mailbox', answersGoTo: null, emails: [sent] }));

    expect(await screen.findByRole('link', { name: 'Choose a mailbox' })).toHaveAttribute(
      'href',
      '/connections/conn-1'
    );
    expect(screen.queryByTestId('message-composer')).toBeNull();
    expect(screen.getByText('Your parcel leaves today.')).toBeInTheDocument();
  });

  it('should say why there is no form when the order has no address', async () => {
    render(emailContact({ availability: 'no-buyer-email' }));

    expect(await screen.findByTestId('email-unavailable')).toHaveTextContent('no email address of the buyer');
    expect(screen.queryByTestId('message-composer')).toBeNull();
  });

  it('should show a viewer the emails and a locked form', async () => {
    render(emailContact({ emails: [sent] }), {}, viewer);

    expect(await screen.findByText('Your parcel leaves today.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email to the buyer')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send email' })).toBeDisabled();
  });

  it('should show an error, not an empty form, when the emails could not be read', async () => {
    render({ ...emailContact(), email: null, failedParts: ['email'] });

    expect(await screen.findByText('Could not load the emails for this order.')).toBeInTheDocument();
    expect(screen.queryByTestId('message-composer')).toBeNull();
  });
});

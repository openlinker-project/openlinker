import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages, interpolate } from '../../../../shared/i18n';
import { ReturnMessagesCard } from './return-messages-card';

const copy = getMessages('returns').messages;

function thread(id: string, externalThreadId: string, kind: 'claim' | 'conversation'): Record<string, unknown> {
  return { id, connectionId: 'c1', externalThreadId, kind, internalOrderId: 'ol_order_1' };
}

afterEach(cleanup);

describe('ReturnMessagesCard (#4624 E4)', () => {
  it("should open the return's own claim thread, show the latest four and name the channel's notices", async () => {
    const openThread = vi.fn().mockResolvedValue({
      record: {},
      replyLimits: null,
      bodiesNotStored: false,
      messages: Array.from({ length: 6 }, (_, i) => ({
        externalMessageId: `m${i}`,
        author: i === 5 ? 'system' : 'buyer',
        text: `wiadomość ${i}`,
        createdAt: '2026-12-21T10:00:00.000Z',
        attachments: [],
      })),
    });
    const apiClient = createMockApiClient({
      buyerMessages: {
        orderContact: vi.fn().mockResolvedValue({
          internalOrderId: 'ol_order_1',
          capabilities: { reply: 'message' },
          threads: [thread('t-conv', 'conv-1', 'conversation'), thread('t-claim', 'issue:c-1', 'claim')],
          customerNotes: null,
          messageTypes: null,
          returnComments: null,
          failedParts: [],
        }),
        openThread,
      },
    });
    renderWithProviders(
      <ReturnMessagesCard internalOrderId="ol_order_1" externalReturnId="issue:c-1" channel="Allegro" canWrite />,
      { apiClient },
    );

    expect(await screen.findByText('wiadomość 5')).toBeInTheDocument();
    expect(openThread).toHaveBeenCalledWith('t-claim');
    expect(screen.queryByText('wiadomość 1')).not.toBeInTheDocument();
    expect(screen.getByText(/^Allegro,/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: interpolate(copy.older, { count: '2' }) }));
    expect(screen.getByText('wiadomość 0')).toBeInTheDocument();
  });
});

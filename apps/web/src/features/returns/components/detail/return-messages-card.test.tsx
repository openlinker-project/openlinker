import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { formatPlural, getMessages, interpolate, type PluralForms } from '../../../../shared/i18n';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { ReturnMessagesCard } from './return-messages-card';

const copy = getMessages('returns').messages;
const plural = (n: number, forms: PluralForms, params: Record<string, string | number>): string =>
  formatPlural(n, forms, 'en', params);

function thread(
  id: string,
  externalThreadId: string,
  kind: 'claim' | 'conversation'
): Record<string, unknown> {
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
          threads: [
            thread('t-conv', 'conv-1', 'conversation'),
            thread('t-claim', 'issue:c-1', 'claim'),
          ],
          customerNotes: null,
          messageTypes: null,
          returnComments: null,
          failedParts: [],
        }),
        openThread,
      },
    });
    renderWithProviders(
      <ReturnMessagesCard
        internalOrderId="ol_order_1"
        externalReturnId="issue:c-1"
        channel="Allegro"
        canWrite
      />,
      { apiClient }
    );

    expect(await screen.findByText('wiadomość 5')).toBeInTheDocument();
    expect(openThread).toHaveBeenCalledWith('t-claim');
    expect(screen.queryByText('wiadomość 1')).not.toBeInTheDocument();
    expect(screen.getByText(/^Allegro,/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: interpolate(copy.older, { count: '2' }) })
    );
    expect(screen.getByText('wiadomość 0')).toBeInTheDocument();
  });

  it('should put a dispute in the main column with every message and the channel deadline', async () => {
    const apiClient = createMockApiClient({
      buyerMessages: {
        orderContact: vi.fn().mockResolvedValue({
          internalOrderId: 'ol_order_1',
          capabilities: { reply: 'message' },
          threads: [
            {
              ...thread('t-claim', 'issue:c-1', 'claim'),
              claimReplyDeadlineAt: '2026-12-23T09:00:00.000Z',
            },
          ],
          customerNotes: null,
          messageTypes: null,
          returnComments: null,
          failedParts: [],
        }),
        openThread: vi.fn().mockResolvedValue({
          record: {},
          replyLimits: null,
          bodiesNotStored: false,
          messages: Array.from({ length: 6 }, (_, i) => ({
            externalMessageId: `m${i}`,
            author: 'buyer',
            text: `wiadomość ${i}`,
            createdAt: '2026-12-18T10:00:00.000Z',
            attachments: [],
          })),
        }),
      },
    });
    renderWithProviders(
      <ReturnMessagesCard
        variant="dispute"
        internalOrderId="ol_order_1"
        externalReturnId={null}
        channel="Allegro"
        canWrite
        now={new Date('2026-12-21T10:00:00.000Z')}
      />,
      { apiClient }
    );

    expect(await screen.findByText('wiadomość 0')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: copy.dispute.title })).toBeInTheDocument();
    expect(
      screen.getByText(
        interpolate(copy.dispute.after, {
          date: formatDayMonth('2026-12-23T09:00:00.000Z'),
          channel: 'Allegro',
        })
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        plural(2, copy.dispute.due, { date: formatDayMonth('2026-12-23T09:00:00.000Z'), days: 2 })
      )
    ).toHaveClass('rv-due--urgent');
  });

  it('should not answer a dispute in the order conversation when the dispute thread is missing', async () => {
    const openThread = vi.fn();
    const apiClient = createMockApiClient({
      buyerMessages: {
        orderContact: vi.fn().mockResolvedValue({
          internalOrderId: 'ol_order_1',
          capabilities: { reply: 'message' },
          threads: [thread('t-conv', 'conv-1', 'conversation')],
          customerNotes: null,
          messageTypes: null,
          returnComments: null,
          failedParts: [],
        }),
        openThread,
      },
    });
    renderWithProviders(
      <ReturnMessagesCard
        variant="dispute"
        internalOrderId="ol_order_1"
        externalReturnId="issue:c-1"
        channel="Allegro"
        canWrite
      />,
      { apiClient }
    );

    expect(
      await screen.findByText(interpolate(copy.dispute.missing, { channel: 'Allegro' }))
    ).toBeInTheDocument();
    expect(openThread).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: copy.dispute.send })).not.toBeInTheDocument();
  });
});

/**
 * Buyer messages API (#3609)
 *
 * @module apps/web/src/features/buyer-messages/api
 */
import type { ApiRequest } from '../../../app/api/api-client';
import type {
  BuyerContactCapabilities,
  BuyerInboxPage,
  BuyerInboxParams,
  BuyerReplyResponse,
  OpenedBuyerThread,
  OrderBuyerContact,
  OrderEmail,
} from './buyer-messages.types';

export interface BuyerMessagesApi {
  inbox: (params: BuyerInboxParams) => Promise<BuyerInboxPage>;
  connections: () => Promise<BuyerContactCapabilities[]>;
  orderContact: (internalOrderId: string) => Promise<OrderBuyerContact>;
  openThread: (threadId: string) => Promise<OpenedBuyerThread>;
  /** Marks the thread read in OpenLinker and, best effort, in the channel. */
  markThreadRead: (threadId: string) => Promise<void>;
  reply: (threadId: string, input: { text: string; files: File[] }) => Promise<BuyerReplyResponse>;
  sendMessageType: (
    internalOrderId: string,
    input: {
      typeId: string;
      text: string | null;
      files: File[];
      coverage: { startDate: string; endDate: string } | null;
    }
  ) => Promise<void>;
  writeCustomerNote: (internalOrderId: string, text: string) => Promise<void>;
  /** The same `requestId` never sends a second email. */
  sendEmail: (
    internalOrderId: string,
    input: { requestId: string; subject: string; text: string }
  ) => Promise<OrderEmail>;
  checkNow: (connectionId: string) => Promise<void>;
}

const enc = encodeURIComponent;

export function createBuyerMessagesApi(request: ApiRequest): BuyerMessagesApi {
  return {
    inbox(params): Promise<BuyerInboxPage> {
      const q = new URLSearchParams({ filter: params.filter });
      if (params.connectionId) q.set('connectionId', params.connectionId);
      if (params.limit) q.set('limit', String(params.limit));
      if (params.offset) q.set('offset', String(params.offset));
      return request<BuyerInboxPage>(`/buyer-messages/inbox?${q.toString()}`);
    },
    connections(): Promise<BuyerContactCapabilities[]> {
      return request<BuyerContactCapabilities[]>('/buyer-messages/connections');
    },
    orderContact(internalOrderId): Promise<OrderBuyerContact> {
      return request<OrderBuyerContact>(`/buyer-messages/orders/${enc(internalOrderId)}`);
    },
    openThread(threadId): Promise<OpenedBuyerThread> {
      return request<OpenedBuyerThread>(`/buyer-messages/threads/${enc(threadId)}`);
    },
    async markThreadRead(threadId): Promise<void> {
      await request<unknown>(`/buyer-messages/threads/${enc(threadId)}/read`, { method: 'POST' });
    },
    reply(threadId, input): Promise<BuyerReplyResponse> {
      const body = new FormData();
      body.set('text', input.text);
      for (const f of input.files) body.append('files', f, f.name);
      return request<BuyerReplyResponse>(`/buyer-messages/threads/${enc(threadId)}/reply`, {
        method: 'POST',
        body,
      });
    },
    async sendMessageType(internalOrderId, input): Promise<void> {
      const body = new FormData();
      body.set('typeId', input.typeId);
      if (input.text) body.set('text', input.text);
      if (input.coverage) {
        body.set('coverageStartDate', input.coverage.startDate);
        body.set('coverageEndDate', input.coverage.endDate);
      }
      for (const f of input.files) body.append('files', f, f.name);
      await request<unknown>(`/buyer-messages/orders/${enc(internalOrderId)}/message-types`, {
        method: 'POST',
        body,
      });
    },
    async writeCustomerNote(internalOrderId, text): Promise<void> {
      await request<unknown>(`/buyer-messages/orders/${enc(internalOrderId)}/customer-note`, {
        method: 'PUT',
        body: JSON.stringify({ text }),
      });
    },
    sendEmail(internalOrderId, input): Promise<OrderEmail> {
      return request<OrderEmail>(`/buyer-messages/orders/${enc(internalOrderId)}/email`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    async checkNow(connectionId): Promise<void> {
      await request<unknown>(`/buyer-messages/connections/${enc(connectionId)}/check`, {
        method: 'POST',
      });
    },
  };
}

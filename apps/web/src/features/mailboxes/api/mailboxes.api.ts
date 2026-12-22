/**
 * Mailboxes API Client (#4472)
 *
 * Thin HTTP adapter over `/mailer/mailboxes` and `/mailer/account-mailbox`.
 * Writes are admin-only; the list is readable by an operator and a viewer too,
 * with the SMTP server, login and raw test error left out for them. A delete refused because the mailbox is
 * in use rejects with a 409 `ApiError` whose details carry the usage.
 *
 * @module apps/web/src/features/mailboxes/api
 */
import type {
  CreateMailboxInput,
  MailboxTestResult,
  MailboxView,
  MailboxesList,
  UpdateMailboxInput,
} from './mailboxes.types';

export interface MailboxesApi {
  list: () => Promise<MailboxesList>;
  create: (input: CreateMailboxInput) => Promise<MailboxView>;
  update: (id: string, input: UpdateMailboxInput) => Promise<MailboxView>;
  remove: (id: string) => Promise<void>;
  test: (id: string) => Promise<MailboxTestResult>;
  setAccountMailbox: (mailboxId: string | null) => Promise<{ accountMailboxId: string | null }>;
}

type ApiRequest = <T>(path: string, init?: RequestInit) => Promise<T>;

export function createMailboxesApi(request: ApiRequest): MailboxesApi {
  return {
    list: () => request<MailboxesList>('/mailer/mailboxes'),
    create: (input) =>
      request<MailboxView>('/mailer/mailboxes', { method: 'POST', body: JSON.stringify(input) }),
    update: (id, input) =>
      request<MailboxView>(`/mailer/mailboxes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    async remove(id): Promise<void> {
      await request<void>(`/mailer/mailboxes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    test: (id) =>
      request<MailboxTestResult>(`/mailer/mailboxes/${encodeURIComponent(id)}/test`, { method: 'POST' }),
    setAccountMailbox: (mailboxId) =>
      request<{ accountMailboxId: string | null }>('/mailer/account-mailbox', {
        method: 'PUT',
        body: JSON.stringify({ mailboxId }),
      }),
  };
}

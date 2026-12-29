/**
 * Mailboxes Query Keys (#4472)
 *
 * @module apps/web/src/features/mailboxes/api
 */
export const mailboxesQueryKeys = {
  all: ['mailboxes'] as const,
  list: () => ['mailboxes', 'list'] as const,
};

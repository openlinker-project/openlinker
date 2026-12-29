/**
 * Route: `/settings/mailboxes` - every mailbox OpenLinker sends from (#4472)
 *
 * Replaces the old "Mail" settings dialog. Lazy: nothing else in the entry
 * bundle needs the page.
 *
 * @module app/routes
 */
import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

export const mailboxesRoute: RouteObject = {
  path: 'settings/mailboxes',
  handle: { crumb: { group: 'settings', page: 'mailboxes' } } satisfies RouteCrumbHandle,
  lazy: async () => {
    const { MailboxesPage } = await import('../../pages/settings/mailboxes-page');
    return { Component: MailboxesPage };
  },
};

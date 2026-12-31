/**
 * Fakturownia plugin
 *
 * Everything the web app shows for Fakturownia, a Polish invoicing service that
 * sends documents to KSeF itself: the setup page, the settings on the connection
 * page, token rotation, the KSeF section of an invoice, and the correction form.
 *
 * @module plugins/fakturownia
 */
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { FakturowniaCredentialsPanel } from './components/fakturownia-credentials-panel';
import { FakturowniaInvoiceCorrectionFlow } from './components/fakturownia-invoice-correction-flow';
import { FakturowniaInvoiceDetailSection } from './components/fakturownia-invoice-detail-section';
import { FakturowniaStructuredSection } from './components/fakturownia-structured-section';
import { fakturowniaConnectionConfig } from './fakturownia-connection-config';
import { fakturowniaSetupRoute } from './fakturownia-setup.route';
import { fakturowniaMessages, getFakturowniaMessages } from './messages';

export const fakturowniaPlugin: OpenLinkerPlugin = definePlugin({
  id: 'fakturownia',
  messages: fakturowniaMessages,
  platformType: 'fakturownia',
  build: {
    routes: [fakturowniaSetupRoute],
  },
  platform: {
    displayName: 'Fakturownia',
    // Getters, so the copy follows the active language.
    get documentRouteNote(): string {
      return getFakturowniaMessages().plugin.documentRouteNote;
    },
    setupCard: {
      title: 'Fakturownia',
      get description(): string {
        return getFakturowniaMessages().plugin.setupCard.description;
      },
      to: '/connections/new/fakturownia',
      get badge(): string {
        return getFakturowniaMessages().plugin.setupCard.badge;
      },
    },
    StructuredConfigSection: FakturowniaStructuredSection,
    connectionConfig: fakturowniaConnectionConfig,
    CredentialsPanel: FakturowniaCredentialsPanel,
    invoiceDetailSection: FakturowniaInvoiceDetailSection,
    invoiceCorrectionFlow: FakturowniaInvoiceCorrectionFlow,
  },
});

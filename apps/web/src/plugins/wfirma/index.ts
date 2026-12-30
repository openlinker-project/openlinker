/**
 * wFirma plugin
 *
 * Everything the web app shows for wFirma, a Polish invoicing service that
 * sends documents to KSeF itself: the setup page, the settings on the connection
 * page, key rotation, the KSeF section of an invoice, and the correction form.
 *
 * @module plugins/wfirma
 */
import type { OpenLinkerPlugin } from '../../shared/plugins';
import { definePlugin } from '../define-plugin';
import { WfirmaCredentialsPanel } from './components/wfirma-credentials-panel';
import { WfirmaInvoiceCorrectionFlow } from './components/wfirma-invoice-correction-flow';
import { WfirmaInvoiceDetailSection } from './components/wfirma-invoice-detail-section';
import { WfirmaStructuredSection } from './components/wfirma-structured-section';
import { wfirmaConnectionConfig } from './wfirma-connection-config';
import { wfirmaSetupRoute } from './wfirma-setup.route';
import { wfirmaMessages, getWfirmaMessages } from './messages';

export const wfirmaPlugin: OpenLinkerPlugin = definePlugin({
  id: 'wfirma',
  messages: wfirmaMessages,
  platformType: 'wfirma',
  build: {
    routes: [wfirmaSetupRoute],
  },
  platform: {
    displayName: 'wFirma',
    // Getters, so the copy follows the active language.
    get documentRouteNote(): string {
      return getWfirmaMessages().plugin.documentRouteNote;
    },
    setupCard: {
      title: 'wFirma',
      get description(): string {
        return getWfirmaMessages().plugin.setupCard.description;
      },
      to: '/connections/new/wfirma',
      get badge(): string {
        return getWfirmaMessages().plugin.setupCard.badge;
      },
    },
    StructuredConfigSection: WfirmaStructuredSection,
    connectionConfig: wfirmaConnectionConfig,
    CredentialsPanel: WfirmaCredentialsPanel,
    invoiceDetailSection: WfirmaInvoiceDetailSection,
    invoiceCorrectionFlow: WfirmaInvoiceCorrectionFlow,
  },
});

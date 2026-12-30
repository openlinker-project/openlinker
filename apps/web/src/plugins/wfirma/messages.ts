/**
 * wFirma plugin messages
 *
 * Registers the `wfirma` translation namespace (ADR-081). Polish loads
 * lazily from `locales/pl.json`.
 *
 * @module plugins/wfirma
 */
import { definePluginMessages } from '../../shared/i18n';
import en from './locales/en.json';

export const wfirmaMessages = definePluginMessages('wfirma', {
  messages: en,
  loaders: { pl: () => import('./locales/pl.json').then((m) => m.default) },
});
export const useWfirmaMessages = wfirmaMessages.useMessages;
export const getWfirmaMessages = wfirmaMessages.getMessages;

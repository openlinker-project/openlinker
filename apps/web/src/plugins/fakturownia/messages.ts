/**
 * Fakturownia plugin messages
 *
 * Registers the `fakturownia` translation namespace (ADR-081). Polish loads
 * lazily from `locales/pl.json`.
 *
 * @module plugins/fakturownia
 */
import { definePluginMessages } from '../../shared/i18n';
import en from './locales/en.json';

export const fakturowniaMessages = definePluginMessages('fakturownia', {
  messages: en,
  loaders: { pl: () => import('./locales/pl.json').then((m) => m.default) },
});
export const useFakturowniaMessages = fakturowniaMessages.useMessages;
export const getFakturowniaMessages = fakturowniaMessages.getMessages;

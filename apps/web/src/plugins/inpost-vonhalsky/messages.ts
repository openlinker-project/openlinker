/**
 * InPost Von Halsky plugin messages
 *
 * Registers the `inpost-vonhalsky` translation namespace (ADR-081) from the
 * plugin's own `locales/en.json`. Polish loads lazily from `locales/pl.json`.
 *
 * @module plugins/inpost-vonhalsky
 */
import { definePluginMessages } from '../../shared/i18n';
import en from './locales/en.json';

export const vonHalskyMessages = definePluginMessages('inpost-vonhalsky', {
  messages: en,
  loaders: { pl: () => import('./locales/pl.json').then((m) => m.default) },
});
export const useVonHalskyMessages = vonHalskyMessages.useMessages;
export const getVonHalskyMessages = vonHalskyMessages.getMessages;

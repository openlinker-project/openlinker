/**
 * DHL Parcel plugin messages
 *
 * Registers the `dhl` translation namespace (ADR-081) from the plugin's own
 * `locales/en.json`. Polish loads lazily from `locales/pl.json`.
 *
 * @module plugins/dhl
 */
import { definePluginMessages } from '../../shared/i18n';
import en from './locales/en.json';

export const dhlMessages = definePluginMessages('dhl', {
  messages: en,
  loaders: { pl: () => import('./locales/pl.json').then((m) => m.default) },
});
export const useDhlMessages = dhlMessages.useMessages;
export const getDhlMessages = dhlMessages.getMessages;

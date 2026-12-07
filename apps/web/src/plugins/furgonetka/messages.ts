/**
 * Furgonetka plugin messages
 *
 * Registers the `furgonetka` translation namespace (ADR-081) from the plugin's
 * own `locales/en.json`. Polish loads lazily from `locales/pl.json`.
 *
 * @module plugins/furgonetka
 */
import { definePluginMessages } from '../../shared/i18n';
import en from './locales/en.json';

export const furgonetkaMessages = definePluginMessages('furgonetka', {
  messages: en,
  loaders: { pl: () => import('./locales/pl.json').then((m) => m.default) },
});
export const useFurgonetkaMessages = furgonetkaMessages.useMessages;
export const getFurgonetkaMessages = furgonetkaMessages.getMessages;

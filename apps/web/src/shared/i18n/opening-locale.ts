/**
 * The language this page load opens in.
 *
 * Resolved on import, and imported FIRST by `main.tsx`: resolving takes `?lang=`
 * out of the address, and the router keeps the address it finds when its module
 * loads. Resolved any later, `lang` stays in the router and a list reads it as a
 * filter (#4661).
 *
 * @module shared/i18n
 */
import { env } from '../config/env';
import { resolveInitialLocale } from './resolve-locale';

export const openingLocale = resolveInitialLocale(env.VITE_DEFAULT_UI_LOCALE);

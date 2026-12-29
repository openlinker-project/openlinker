/**
 * Base picker labels
 *
 * How a price group and a language read in the pickers, shared by the setup
 * wizard and the edit section.
 *
 * @module plugins/baselinker
 */
import type { BaselinkerPriceGroup } from '../../features/baselinker';
import { getBcp47Locale, getLocale } from '../../shared/i18n';

export function priceGroupLabel(group: BaselinkerPriceGroup): string {
  return group.currency ? `${group.name} (${group.currency})` : group.name;
}

/** The language's name in the app's language, or its code when there is none. */
export function languageLabel(code: string): string {
  try {
    const names = new Intl.DisplayNames([getBcp47Locale(getLocale())], { type: 'language' });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

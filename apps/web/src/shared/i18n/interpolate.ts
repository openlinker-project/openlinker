/**
 * interpolate
 *
 * Fills `{name}` placeholders in a copy string. A placeholder with no value
 * is left as written, so a missing param is visible rather than silently
 * blank. Numbers are inserted as given; format them with `useFormat` first
 * when they are shown to an operator.
 *
 * @module shared/i18n
 */
export { interpolate, type InterpolationParams, type InterpolationParamsFor } from '@openlinker/ui';

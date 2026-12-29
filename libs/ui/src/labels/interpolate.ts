/**
 * Fill `{name}` placeholders in a label
 *
 * Same contract as the admin app's own `interpolate` (`apps/web/src/shared/i18n/interpolate.ts`):
 * a placeholder with no matching parameter is left as it is, so a missing
 * value shows up on screen instead of disappearing.
 *
 * @module labels
 */
export type InterpolationParams = Readonly<Record<string, string | number>>;

type PlaceholderNames<S extends string> = S extends `${string}{${infer K}}${infer R}` ? K | PlaceholderNames<R> : never;

export type InterpolationParamsFor<S extends string> = string extends S
  ? InterpolationParams
  : Readonly<Record<PlaceholderNames<S>, string | number>>;

const PLACEHOLDER = /\{(\w+)\}/g;

export function interpolate<S extends string>(template: S, params: InterpolationParamsFor<S>): string {
  return template.replace(PLACEHOLDER, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String((params as InterpolationParams)[name]) : match,
  );
}

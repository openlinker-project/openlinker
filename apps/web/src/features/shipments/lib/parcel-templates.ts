/**
 * Parcel locker sizes
 *
 * The size table both label forms show: the letter the carrier prints on the
 * locker door and what fits in it. One table, so the order page's Generate form
 * and the bench's Change size cannot name a size differently.
 *
 * @module apps/web/src/features/shipments/lib
 */
export const LOCKER_TEMPLATE_VALUES = ['small', 'medium', 'large'] as const;
export type LockerTemplate = (typeof LOCKER_TEMPLATE_VALUES)[number];

/** InPost gabaryt (size class): Small A, Medium B, Large C (#1425). */
export const LOCKER_TEMPLATE_GABARYT: Record<LockerTemplate, string> = {
  small: 'A',
  medium: 'B',
  large: 'C',
};

/** What fits in each size, in cm. */
export const LOCKER_TEMPLATE_DIMENSIONS_CM: Record<LockerTemplate, string> = {
  small: '8 × 38 × 64',
  medium: '19 × 38 × 64',
  large: '41 × 38 × 64',
};

export function isLockerTemplate(value: string): value is LockerTemplate {
  return (LOCKER_TEMPLATE_VALUES as readonly string[]).includes(value);
}

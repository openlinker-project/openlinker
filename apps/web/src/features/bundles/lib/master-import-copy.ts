/**
 * Operator copy for the result of an automatic bundle import (#4770)
 *
 * One reason, one sentence. A reason this build does not know reads as unknown,
 * never as a different reason.
 *
 * @module apps/web/src/features/bundles/lib
 */
import { interpolate } from '../../../shared/i18n';

export interface MasterImportReasonCopy {
  bundleHasVariants: string;
  componentUnmapped: string;
  componentUnreadable: string;
  deletedInOpenlinker: string;
  editedInOpenlinker: string;
  invalidComposition: string;
  nesting: string;
  unknown: string;
}

const KEY_BY_REASON: Record<string, keyof MasterImportReasonCopy> = {
  'bundle-has-variants': 'bundleHasVariants',
  'component-unmapped': 'componentUnmapped',
  'component-unreadable': 'componentUnreadable',
  'deleted-in-openlinker': 'deletedInOpenlinker',
  'edited-in-openlinker': 'editedInOpenlinker',
  'invalid-composition': 'invalidComposition',
  nesting: 'nesting',
};

export function describeMasterImportReason(
  copy: MasterImportReasonCopy,
  reason: string | null,
  masterName: string,
  componentIds: readonly string[]
): string {
  const key = (reason !== null && KEY_BY_REASON[reason]) || 'unknown';
  return interpolate(copy[key], { name: masterName, ids: componentIds.join(', ') });
}

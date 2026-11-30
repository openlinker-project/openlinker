/**
 * Carrier label rule (#4387, 4.2)
 *
 * The pure half of the "Carrier label" group: what the saved `autoDispatch`
 * shows as the form, and what a typed form saves back. The writer itself is the
 * wizard's (`useSetAutoDispatchMutation`), so there is one place that merges
 * the key into the connection config.
 *
 * Display mapping only: the locker size is A / B / C on screen and
 * `small` / `medium` / `large` on the wire, and the box is one text input in cm
 * where the wire holds three mm numbers.
 *
 * @module features/packing-rules/lib
 */
import { PARCEL_PROFILE_LIMITS } from '../../mappings';
import type { AutoDispatchSettings } from '../../oms-onboarding';

export const LabelWhenValues = ['office', 'accept'] as const;
export type LabelWhen = (typeof LabelWhenValues)[number];

export const LockerSizeValues = ['A', 'B', 'C'] as const;
export type LockerSize = (typeof LockerSizeValues)[number];

const WIRE_BY_SIZE: Record<LockerSize, string> = { A: 'small', B: 'medium', C: 'large' };

/** The select's value: a listed size, a saved free-text carrier code, or nothing chosen. */
export type SizeChoice = LockerSize | 'custom' | '';

export function wireTemplateForSize(size: LockerSize): string {
  return WIRE_BY_SIZE[size];
}

export function sizeChoiceFor(template: string | undefined): SizeChoice {
  if (template === undefined || template === '') return '';
  const listed = LockerSizeValues.find((size) => WIRE_BY_SIZE[size] === template);
  return listed ?? 'custom';
}

/** The form's fields exactly as the inputs hold them. */
export interface LabelDraft {
  readonly size: SizeChoice;
  /** The saved free-text code, kept so choosing "Other" never rewrites it. */
  readonly customTemplate: string;
  readonly weight: string;
  readonly box: string;
}

export function labelDraftFrom(saved: AutoDispatchSettings | null): LabelDraft {
  const size = sizeChoiceFor(saved?.parcelTemplate);
  const mm = (value: number | undefined): string => String(Math.round(((value ?? 0) / 10) * 1000) / 1000);
  const hasBox =
    saved?.lengthMm !== undefined && saved.widthMm !== undefined && saved.heightMm !== undefined;
  return {
    size,
    customTemplate: size === 'custom' ? (saved?.parcelTemplate ?? '') : '',
    weight: saved?.defaultWeightGrams === undefined ? '' : String(saved.defaultWeightGrams),
    box: hasBox ? `${mm(saved.lengthMm)} × ${mm(saved.widthMm)} × ${mm(saved.heightMm)}` : '',
  };
}

export type LabelDraftProblem = 'weight-required' | 'weight-invalid' | 'box-invalid' | 'box-range';

function parseNumber(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** "30 × 20 × 10" (also x, X, *, spaces) -> three cm numbers, or `null` when it is not three numbers. */
export function parseBoxCm(text: string): [number, number, number] | null {
  const parts = text
    .trim()
    .split(/\s*[×xX*]\s*|\s+/)
    .filter((part) => part !== '');
  if (parts.length !== 3) return null;
  const numbers = parts.map(parseNumber);
  return numbers.every((n): n is number => n !== null) ? [numbers[0]!, numbers[1]!, numbers[2]!] : null;
}

export type LabelDraftResult =
  | { readonly ok: true; readonly settings: Omit<AutoDispatchSettings, 'enabled'> }
  | { readonly ok: false; readonly problem: LabelDraftProblem };

/**
 * What a typed form saves. The weight is required because nobody is there to
 * type it when the label is bought at acceptance, and a product with no weight
 * of its own would refuse the whole parcel (the wizard's rule). The box is all
 * three numbers or none, within the carrier-neutral bounds the routing dialog
 * uses.
 */
export function labelSettingsFromDraft(draft: LabelDraft): LabelDraftResult {
  const grams = parseNumber(draft.weight);
  if (draft.weight.trim() === '' || grams === null) {
    return { ok: false, problem: draft.weight.trim() === '' ? 'weight-required' : 'weight-invalid' };
  }
  if (!Number.isInteger(grams) || grams <= 0 || grams > PARCEL_PROFILE_LIMITS.weightKgMax * 1000) {
    return { ok: false, problem: 'weight-invalid' };
  }

  let box: Pick<AutoDispatchSettings, 'lengthMm' | 'widthMm' | 'heightMm'> = {};
  if (draft.box.trim() !== '') {
    const cm = parseBoxCm(draft.box);
    if (cm === null) return { ok: false, problem: 'box-invalid' };
    if (cm.some((value) => value <= 0 || value > PARCEL_PROFILE_LIMITS.dimensionCmMax)) {
      return { ok: false, problem: 'box-range' };
    }
    box = { lengthMm: Math.round(cm[0] * 10), widthMm: Math.round(cm[1] * 10), heightMm: Math.round(cm[2] * 10) };
  }

  const parcelTemplate =
    draft.size === 'custom'
      ? draft.customTemplate
      : draft.size === ''
        ? undefined
        : wireTemplateForSize(draft.size);

  return {
    ok: true,
    settings: {
      ...(parcelTemplate === undefined || parcelTemplate === '' ? {} : { parcelTemplate }),
      defaultWeightGrams: grams,
      ...box,
    },
  };
}

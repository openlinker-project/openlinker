/**
 * Automatic shipping labels - config read and write (#2729)
 *
 * The parcel defaults are edited with the mappings feature's own parcel form, so
 * the units (cm, kg), the size list and the bounds are the ones the Shipping
 * step and the routing rules use; this module converts between that draft and
 * the wire (mm, g).
 *
 * Inside the `autoDispatch` key, anything this screen does not own (a future
 * field, or one set by hand) is carried through untouched. A cleared knob is
 * OMITTED rather than written as `null`: the backend refuses a `null` weight or
 * box, and because the whole key is replaced, omission is what removes it.
 *
 * Reading is lenient (a stored value this screen cannot show reads as the
 * default), mirroring the backend's `readAutoDispatchConfig`; the browser cannot
 * import `@openlinker/core` (#591), so the rules are restated here.
 *
 * @module apps/web/src/features/auto-dispatch/lib
 */
import {
  draftFromFields,
  draftToFields,
  isListedParcelTemplate,
  type ParcelProfileDraft,
} from '../../mappings';
import {
  AutoDispatchTriggerValues,
  type AutoDispatchPreviewRequest,
  type AutoDispatchTrigger,
} from '../api/auto-dispatch.types';

export const AUTO_DISPATCH_CONFIG_KEY = 'autoDispatch';
export const DEFAULT_AUTO_DISPATCH_TRIGGER: AutoDispatchTrigger = 'on-accept';

/** What the form edits. */
export interface AutoDispatchFormState {
  readonly enabled: boolean;
  readonly trigger: AutoDispatchTrigger;
  readonly parcel: {
    readonly draft: ParcelProfileDraft;
    /** The size is a typed carrier code rather than one of the listed sizes. */
    readonly customTemplate: boolean;
  };
}

/** The validated, typed shape a save writes. A missing key means "not set". */
export interface AutoDispatchSettings {
  readonly enabled: boolean;
  readonly trigger: AutoDispatchTrigger;
  readonly defaultWeightGrams?: number;
  readonly parcelTemplate?: string;
  readonly lengthMm?: number;
  readonly widthMm?: number;
  readonly heightMm?: number;
}

const OWNED_KEYS: readonly string[] = [
  'enabled',
  'trigger',
  'defaultWeightGrams',
  'parcelTemplate',
  'lengthMm',
  'widthMm',
  'heightMm',
];

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isTrigger(value: unknown): value is AutoDispatchTrigger {
  return (
    typeof value === 'string' && (AutoDispatchTriggerValues as readonly string[]).includes(value)
  );
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** When labels are bought. Absent or not recognised reads as the default, as the worker reads it. */
export function readAutoDispatchTrigger(
  config: Record<string, unknown> | null | undefined
): AutoDispatchTrigger {
  const trigger = asObject(config?.[AUTO_DISPATCH_CONFIG_KEY])?.trigger;
  return isTrigger(trigger) ? trigger : DEFAULT_AUTO_DISPATCH_TRIGGER;
}

/** The stored `autoDispatch` key as form values. Absent or malformed reads as "off, on-accept, empty". */
export function readAutoDispatchForm(
  config: Record<string, unknown> | null | undefined
): AutoDispatchFormState {
  const stored = asObject(config?.[AUTO_DISPATCH_CONFIG_KEY]);
  const draft = draftFromFields({
    parcelTemplate: typeof stored?.parcelTemplate === 'string' ? stored.parcelTemplate : null,
    lengthMm: positive(stored?.lengthMm),
    widthMm: positive(stored?.widthMm),
    heightMm: positive(stored?.heightMm),
    defaultWeightGrams: positive(stored?.defaultWeightGrams),
  });
  return {
    enabled: stored?.enabled === true,
    trigger: readAutoDispatchTrigger(config),
    parcel: {
      draft,
      customTemplate: draft.template !== '' && !isListedParcelTemplate(draft.template),
    },
  };
}

/** Is a stored `trigger` present but not one this build recognises? Shown, never silently dropped. */
export function hasUnrecognisedTrigger(
  config: Record<string, unknown> | null | undefined
): boolean {
  const trigger = asObject(config?.[AUTO_DISPATCH_CONFIG_KEY])?.trigger;
  return trigger !== undefined && trigger !== null && !isTrigger(trigger);
}

/** Typed settings from a valid form. A box counts only as a full set. */
export function toAutoDispatchSettings(form: AutoDispatchFormState): AutoDispatchSettings {
  const fields = draftToFields(form.parcel.draft);
  return {
    enabled: form.enabled,
    trigger: form.trigger,
    ...(fields.defaultWeightGrams === null
      ? {}
      : { defaultWeightGrams: fields.defaultWeightGrams }),
    ...(fields.parcelTemplate === null ? {} : { parcelTemplate: fields.parcelTemplate }),
    ...(fields.lengthMm !== null && fields.widthMm !== null && fields.heightMm !== null
      ? { lengthMm: fields.lengthMm, widthMm: fields.widthMm, heightMm: fields.heightMm }
      : {}),
  };
}

/** The `autoDispatch` value to store: `settings`, plus every key of the stored one this screen does not own. */
export function autoDispatchValue(
  config: Record<string, unknown> | null | undefined,
  settings: AutoDispatchSettings
): Record<string, unknown> {
  const existing = asObject(config?.[AUTO_DISPATCH_CONFIG_KEY]) ?? {};
  const carried = Object.fromEntries(
    Object.entries(existing).filter(([key]) => !OWNED_KEYS.includes(key))
  );
  return { ...carried, ...settings };
}

/** The draft a preview is computed against: the parcel defaults only. */
export function toPreviewRequest(
  settings: AutoDispatchSettings,
  limit: number
): AutoDispatchPreviewRequest {
  const parcel = Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== 'enabled' && key !== 'trigger')
  );
  return { ...parcel, limit };
}

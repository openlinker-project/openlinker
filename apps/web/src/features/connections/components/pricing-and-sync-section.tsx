/**
 * PricingAndSyncSection (#3149, ADR-072)
 *
 * The destination connection's "Pricing & sync" settings: a default rule +
 * mode, plus any number of per-source overrides — mirrors
 * `docs/plans/mockups/price-changes-review-queue.html`'s `#page-connection`
 * (element ids below are cited from that mockup so behaviour can be checked
 * against it directly).
 *
 * **Deliberate deviation from the `StockAndPricingSection` (#2610) precedent
 * this issue asks to match "exactly"**: that component is a section INSIDE
 * `EditConnectionForm`'s single react-hook-form, writing into the
 * connection's raw JSON `config` via `syncXToJson()` whole-object-serialize
 * callbacks — the shape needed because `stockSafetyBuffer` / `pricingRule`
 * are read straight off `Connection.config`. #3146 instead shipped a
 * DEDICATED `GET`/`PATCH /connections/:id/pricing-sync` endpoint (episodes,
 * not raw config), so this section owns its own fetch + local dirty state
 * against that endpoint rather than participating in the mega-form. The
 * part of the precedent that *is* matched, per the issue's own wording, is
 * the UX contract: explicit Save/Discard, no instant-apply on any toggle —
 * every field writes to local state only, and a single PATCH on Save
 * persists the default rule and every per-source override together (one
 * call, per the issue's explicit AC).
 *
 * **Own dedicated route, not inline in the mega-form (#3149/#3166 review).**
 * This used to be mounted inside `EditConnectionForm`, alongside the legacy
 * FLAT-shape `StockAndPricingSection` pricing-rule editor — both writing
 * `Connection.config.pricingRule`, in incompatible shapes. That produced a
 * contradiction on first paint, a destructive checkbox toggle (unticking the
 * old section's pricing checkbox wrote `pricingRule: null`, dropping every
 * per-source override on save), and a stale-merge hazard on the mega-form's
 * own submit. It now lives at its own route
 * (`connection-pricing-sync-page.tsx`), the `SalesDocumentStatusSection`
 * shape: one editable surface, linked to rather than duplicated —
 * `EditConnectionForm`'s own `StockAndPricingSection` mount now hides its
 * pricing-rule half for this population entirely (see
 * `pricingRuleManagedElsewhere`) and its `onSubmit` never writes
 * `config.pricingRule` at all.
 *
 * **Write access (#3166 review, finding 3).** The PATCH is `@Roles('admin')`
 * — an operator's `connections:write` permission does not carry it (mirrors
 * `role.types.spec.ts`'s own assertion cited by `price-changes.controller.ts`).
 * `useWriteAccess('connections:write', demoMode)` therefore correctly answers
 * "may THIS session save here" for every role, not just demo mode. The GET is
 * viewer-allowed, so a non-writer still sees the real settings — every
 * interactive control is simply disabled rather than the whole section being
 * hidden, and Save/Discard carry the demo-mode `ReadOnlyLock` tooltip on top.
 *
 * **This component must stay OUT of `features/connections/index.ts`**
 * (#3166 round-3 review). It value-imports from `'../../price-changes'`,
 * while `price-changes-queue-table.tsx` value-imports `useConnectionsQuery`
 * from `'../../connections'` — putting this one on the connections barrel
 * closes a runtime cycle between the two feature barrels (#337/#359). It is
 * reached by a deep import from `pages/connections/`, which
 * `docs/frontend-architecture.md` still permits for the `pages/` tier; that
 * is deliberate here, not an oversight to tidy up.
 *
 * @module apps/web/src/features/connections/components
 */
import {
  interpolate,
  useFormat,
  useMessages,
  usePlural,
  type Messages,
  type ResolvedCopy,
} from '../../../shared/i18n';
import { useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../shared/ui/button';
import { Select } from '../../../shared/ui/select';
import { Input } from '../../../shared/ui/input';
import { SegmentedControl } from '../../../shared/ui/segmented-control';
import { LoadingState, ErrorState } from '../../../shared/ui/feedback-state';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import {
  useConnectionPricingSyncQuery,
  useUpdateConnectionPricingSyncMutation,
  ruleSentenceFor,
  type ConnectionPricingSyncView,
  type PriceChangeRuleSummary,
  type PricingRule,
  type PricingSyncSetting,
  type PriceSyncMode,
  type PricingRuleType,
  type PriceRoundingMode,
  type PricingSyncSourceOverride,
  describeOverrideAxis,
} from '../../price-changes';
import { useToast } from '../../../shared/ui/toast-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';

export interface PricingAndSyncSectionProps {
  connectionId: string;
  /**
   * Scroll the named source's row into view and highlight it on load. Looking
   * at a row changes nothing — see `initialCreateOverrideForSourceId` for the
   * other half.
   */
  initialExpandSourceId?: string;
  /**
   * Pre-create an override for the named source, exactly as ticking its
   * checkbox does: tick both its override boxes and seed it from the
   * default.
   *
   * **Separate from `initialExpandSourceId` on purpose (#3167 round-3
   * review).** Both used to be the one `?source=` param, so the rollup's
   * neutral "Manage" link — which means *go and look* — silently staged an
   * override the operator never ticked, and `persistSave` writes
   * `sourceOverrides` unconditionally with no creation-guard, so any later
   * unrelated edit on that page persisted it. Intent now travels in the URL:
   * `?source=` looks, `?source=&override=1` creates. A caller that means the
   * second must say so.
   *
   * **It has no producer yet, and that is a known gap rather than an
   * oversight** (#3167 approval, SUGGESTION). `&override=1` is emitted by
   * nothing in the tree: the queue table's two links use the neutral form,
   * the rollup's "Manage" is neutral by design, and the "Set a rule just for
   * this source" permalink the split was drawn around does not exist in
   * `edit-price-change-dialog.tsx` at all. So this half is reachable only by
   * typing the URL. It errs safe — nothing pre-arms a write — but half the
   * mechanism is unexercised in the product until that permalink is built.
   */
  initialCreateOverrideForSourceId?: string;
}

type PricingSyncCopy = ResolvedCopy<Messages['connections']>['pricingAndSyncSection'];

const MODE_VALUES: readonly PriceSyncMode[] = ['manual', 'automatic'];

/**
 * The draft's own rule shape keeps `percent` a STRING, never `number`
 * (#3166 review, finding 2). Round-tripping a controlled input's value
 * through `Number(text) || 0` on every keystroke erases an in-progress
 * decimal point ("22." -> 22 -> renders "22") and snaps a cleared field to
 * "0" — the exact regression `StockAndPricingSection`'s own Zod schema
 * comment records. `percent` is converted to a number exactly once, at
 * `handleSave`, mirroring that component's form-state shape.
 */
interface DraftPricingRule {
  type: PricingRuleType;
  percent: string;
  rounding: PriceRoundingMode;
}

/**
 * `rule: null` is "no rule configured" - the master price passes through
 * completely unchanged. It is a different state from an explicit
 * `{type: 'passthrough'}` rule (which still applies rounding / float cleanup),
 * so the draft keeps it as `null` and never synthesises a passthrough rule to
 * fill the gap: doing that would silently change what is published the moment
 * the operator next saves, with no visible edit (see
 * `ConnectionPricingSyncSetting` on the API side).
 */
interface DraftPricingSyncSetting {
  mode: PriceSyncMode;
  rule: DraftPricingRule | null;
}

/** Starting point when an operator authors a rule on a connection that has none. */
const EMPTY_DRAFT_RULE: DraftPricingRule = { type: 'passthrough', percent: '0', rounding: 'none' };

interface DraftSourceEntry {
  sourceConnectionId: string;
  sourceLabel: string;
  openEpisodeCount: number;
  effective: DraftPricingSyncSetting;
}

interface DraftView {
  default: DraftPricingSyncSetting;
  sources: DraftSourceEntry[];
}

/**
 * The "nothing changed yet" reference point for the dirty check — NOT the
 * same thing as the last server read. A deep-link arrival (`?source=`)
 * pre-populates `draft`/the override sets exactly as a manual checkbox click
 * would, so an operator lands on the row already expanded and ready to
 * edit; diffing straight against server truth would then read that as an
 * unsaved change from the moment the page loads, with no operator act at
 * all (#3167 review). The baseline captures the state right after that
 * pre-population, so `hasUnsavedChanges` only goes true once the operator
 * actually touches something from there — an edit, or un/re-checking the
 * override box.
 */
interface DraftBaseline {
  draft: DraftView;
  modeOverrides: Set<string>;
  ruleOverrides: Set<string>;
}

/**
 * A source can override its sync MODE, its pricing RULE, or both (#3729). The
 * API keeps them as two independent maps, so the page tracks them as two
 * independent sets rather than one "custom" flag - one flag cannot say what a
 * Save would send or what a Save would drop.
 */
type OverrideAxis = 'mode' | 'rule';

interface DroppedOverride {
  label: string;
  parts: string[];
}

/**
 * `PricingRule.percent` / `.rounding` are optional on the wire (#3148/#3146
 * — a `passthrough` rule carries neither), but this draft's controlled
 * inputs need a concrete value to render — an `undefined` fed straight into
 * `String()` renders the literal text "undefined" in the percent field, and
 * an `undefined` `<select>` value is an uncontrolled-to-controlled React
 * warning. `0` / `'none'` are the same defaults `toWireRule` already falls
 * back to on the way out, so a round-trip through this draft is a no-op.
 */
function toDraftRule(rule: PricingRule | null): DraftPricingRule | null {
  if (rule === null) return null;
  return { type: rule.type, percent: String(rule.percent ?? 0), rounding: rule.rounding ?? 'none' };
}

function toDraftSetting(setting: PricingSyncSetting): DraftPricingSyncSetting {
  return { mode: setting.mode, rule: toDraftRule(setting.rule) };
}

function toDraftView(view: ConnectionPricingSyncView): DraftView {
  return {
    default: toDraftSetting(view.default),
    sources: view.sources.map((s) => ({
      sourceConnectionId: s.sourceConnectionId,
      sourceLabel: s.sourceLabel,
      openEpisodeCount: s.openEpisodeCount,
      effective: toDraftSetting(s.effective),
    })),
  };
}

function cloneDraftSetting(setting: DraftPricingSyncSetting): DraftPricingSyncSetting {
  return { mode: setting.mode, rule: setting.rule === null ? null : { ...setting.rule } };
}

function cloneDraftView(view: DraftView): DraftView {
  return {
    default: cloneDraftSetting(view.default),
    sources: view.sources.map((s) => ({ ...s, effective: cloneDraftSetting(s.effective) })),
  };
}

/** Any finite non-negative percent — matches the server's `@Min(0)` floor. */
/**
 * The LIVE pattern (#3166 round-3 review): a trailing `.` is accepted, so
 * typing `22.5` does not flash "Enter a percentage, 0 or more." and disable
 * Save between the `.` and the `5`. A half-typed decimal is an incomplete
 * entry, not a wrong one, and the field must not make a false claim about it
 * mid-keystroke.
 */
const PERCENT_PATTERN = /^\d+(\.\d*)?$/;

/**
 * Mirrors `pricingRuleFormSchema.superRefine` verbatim (#3166 review, finding
 * 2) — the server refuses a margin of 100% or more by falling back silently
 * to the catalogue price (`applyPricingRule`), so an operator who typed 120
 * would save happily and publish an unchanged price. Refusing it here is
 * where they find out while they can still fix it; the PATCH's own
 * `PricingRuleMarginCeilingConstraint` is the authoritative gate this
 * mirrors, not replaces.
 */
function validateRule(copy: PricingSyncCopy, rule: DraftPricingRule | null): string | null {
  if (rule === null || rule.type === 'passthrough') return null;
  if (!PERCENT_PATTERN.test(rule.percent)) {
    return copy.errors.percentInvalid;
  }
  if (rule.type === 'margin' && Number(rule.percent) >= 100) {
    return copy.errors.marginTooHigh;
  }
  return null;
}

/**
 * The DRAFT always carries a concrete `percent`/`rounding` (#3166 merge
 * fix) — the wire `PricingRule` type widens both to optional (a
 * `passthrough` rule may omit them, #3148/#3146), but `toWireRule` never
 * produces an `undefined` here, so its return type is the concrete
 * `PriceChangeRuleSummary` rather than the wire type — `ruleSentenceFor`
 * needs the former, and a required-fields object is assignable wherever
 * the wider `PricingRule` is expected (`toWireSetting`).
 */
function toWireRule(rule: DraftPricingRule): PriceChangeRuleSummary {
  const parsed = Number(rule.percent);
  return {
    type: rule.type,
    percent: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
    rounding: rule.rounding,
  };
}

function toWireSetting(setting: DraftPricingSyncSetting): PricingSyncSetting {
  return { mode: setting.mode, rule: setting.rule === null ? null : toWireRule(setting.rule) };
}

/** Presentational only — `ruleSentenceFor` takes the wire (numeric) shape. */
function sentenceForDraftRule(copy: PricingSyncCopy, rule: DraftPricingRule | null): string {
  if (rule === null) return copy.noRule;
  return ruleSentenceFor(toWireRule(rule));
}

type RulePatch = Partial<{ type: PricingRuleType; percent: string; rounding: PriceRoundingMode }>;

function applyRulePatch(rule: DraftPricingRule | null, patch: RulePatch): DraftPricingRule {
  const base = rule ?? EMPTY_DRAFT_RULE;
  return {
    type: patch.type ?? base.type,
    percent: patch.percent ?? base.percent,
    rounding: patch.rounding ?? base.rounding,
  };
}

/** Per-source override rows rendered before 'show more'. */
const SOURCES_PAGE = 25;

export function PricingAndSyncSection({
  connectionId,
  initialExpandSourceId,
  initialCreateOverrideForSourceId,
}: PricingAndSyncSectionProps): ReactElement {
  const query = useConnectionPricingSyncQuery(connectionId);
  const updateMutation = useUpdateConnectionPricingSyncMutation(connectionId);
  const { showToast } = useToast();

  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const readOnly = !write.canWrite;
  const copy = useMessages('connections').pricingAndSyncSection;
  const format = useFormat();
  const plural = usePlural();
  const modeOptions = MODE_VALUES.map((value) => ({
    value,
    label: copy.modes[value],
    disabled: readOnly,
  }));

  const [draft, setDraft] = useState<DraftView | null>(null);
  const [modeOverrides, setModeOverrides] = useState<Set<string>>(new Set());
  const [ruleOverrides, setRuleOverrides] = useState<Set<string>>(new Set());
  const [baseline, setBaseline] = useState<DraftBaseline | null>(null);
  const [ruleFormOpen, setRuleFormOpen] = useState(false);
  const [dropOverrideConfirm, setDropOverrideConfirm] = useState<{
    dropped: DroppedOverride[];
  } | null>(null);
  // Deep-link pre-expand (#3150, mirrors `MappingPanel`'s #1794 pattern): a
  // requested source not present among this connection's current sources
  // (stale link, or a source removed since) is reported rather than
  // resolving to `null` silently.
  const [notFoundSourceId, setNotFoundSourceId] = useState<string | null>(null);
  const [sourcesShown, setSourcesShown] = useState(SOURCES_PAGE);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<string | null>(null);

  useEffect(() => {
    if (query.data && draft === null) {
      const alreadyMode = query.data.sources
        .filter((s) => s.modeOverridden)
        .map((s) => s.sourceConnectionId);
      const alreadyRule = query.data.sources
        .filter((s) => s.ruleOverridden)
        .map((s) => s.sourceConnectionId);
      const alreadyCustom = new Set([...alreadyMode, ...alreadyRule]);
      const requestedFound = Boolean(
        initialExpandSourceId &&
          query.data.sources.some((s) => s.sourceConnectionId === initialExpandSourceId)
      );
      if (initialExpandSourceId && !requestedFound) {
        setNotFoundSourceId(initialExpandSourceId);
      }
      // Only an EXPLICIT create-override request stages one. A bare
      // `?source=` scrolls and highlights; it must not stage anything (#3167
      // round-3 review).
      const expandTarget =
        initialCreateOverrideForSourceId &&
        query.data.sources.some(
          (s) => s.sourceConnectionId === initialCreateOverrideForSourceId
        ) &&
        !alreadyCustom.has(initialCreateOverrideForSourceId)
          ? initialCreateOverrideForSourceId
          : null;

      const seededModeOverrides = new Set(
        expandTarget ? [...alreadyMode, expandTarget] : alreadyMode
      );
      const seededRuleOverrides = new Set(
        expandTarget ? [...alreadyRule, expandTarget] : alreadyRule
      );
      const seededDraft = toDraftView(query.data);
      if (expandTarget) {
        // Same effect ticking both boxes has: copy the default in as the
        // starting point for this source's override.
        const source = seededDraft.sources.find((s) => s.sourceConnectionId === expandTarget);
        if (source) {
          source.effective = cloneDraftSetting(seededDraft.default);
          source.effective.rule = source.effective.rule ?? { ...EMPTY_DRAFT_RULE };
        }
      }
      setDraft(seededDraft);
      setModeOverrides(seededModeOverrides);
      setRuleOverrides(seededRuleOverrides);
      // The baseline is THIS seeded state, not the raw server read — see
      // `DraftBaseline`'s docblock. Cloned so a later in-place edit to
      // `draft`/the override sets can never also mutate the reference point
      // it is being diffed against.
      setBaseline({
        draft: cloneDraftView(seededDraft),
        modeOverrides: new Set(seededModeOverrides),
        ruleOverrides: new Set(seededRuleOverrides),
      });
      // Scrolling follows the VIEW request, not the create request — a bare
      // `?source=` must still land the operator on the row it names.
      if (requestedFound) {
        // A deep-linked row may sit past the 'show more' cap; reveal all so it can be scrolled to.
        setSourcesShown(seededDraft.sources.length);
        setPendingScrollTarget(initialExpandSourceId as string);
      }
    }
  }, [query.data, draft, initialExpandSourceId, initialCreateOverrideForSourceId]);

  // Scroll the pre-expanded row into view once it has actually rendered —
  // `draft` is a dependency so this retries on the render right after the
  // effect above populates it (the `bulk-review-step.tsx` `pendingScroll`
  // precedent).
  useEffect(() => {
    if (pendingScrollTarget === null) return;
    const el = document.getElementById(`source-row-name-${pendingScrollTarget}`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setPendingScrollTarget(null);
  }, [pendingScrollTarget, draft]);

  // Re-seed from a SUCCESSFUL save's own response (#3166 review, finding 3) —
  // not only at mount. The server recomputes `sources[].effective` /
  // `modeOverridden` / `ruleOverridden` / `openEpisodeCount` on write, so comparing the local
  // draft against the STALE `query.data` snapshot would keep `isDirty` true
  // forever after the most common interaction this section offers. The
  // baseline advances alongside `draft`/the override sets — what was just
  // saved is by definition the new "nothing changed yet" reference point.
  useEffect(() => {
    if (updateMutation.isSuccess && updateMutation.data) {
      const savedDraft = toDraftView(updateMutation.data);
      const savedModeOverrides = new Set(
        updateMutation.data.sources
          .filter((s) => s.modeOverridden)
          .map((s) => s.sourceConnectionId)
      );
      const savedRuleOverrides = new Set(
        updateMutation.data.sources
          .filter((s) => s.ruleOverridden)
          .map((s) => s.sourceConnectionId)
      );
      setDraft(savedDraft);
      setModeOverrides(savedModeOverrides);
      setRuleOverrides(savedRuleOverrides);
      setBaseline({
        draft: cloneDraftView(savedDraft),
        modeOverrides: new Set(savedModeOverrides),
        ruleOverrides: new Set(savedRuleOverrides),
      });
    }
  }, [updateMutation.isSuccess, updateMutation.data]);

  // `query.error` is checked BEFORE the still-hydrating gap (#3166 review,
  // finding 6): on the render where `isLoading` has just flipped false but
  // the effect above hasn't yet run, `draft` is still `null` with NO error —
  // a successful load, not a failure. Reading that as "unknown error" made
  // `ErrorState`'s `role="alert"` announce a failure on every successful
  // page load.
  if (query.error) {
    return (
      <ErrorState
        title={copy.loadErrorTitle}
        message={describeApiError(query.error, 'connections')}
      />
    );
  }
  if (query.isLoading || !draft) {
    return <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />;
  }

  // Diffed against `baseline`, NOT the raw server read — see `DraftBaseline`.
  // Otherwise a deep-link's own pre-population would itself read as an
  // unsaved change on every load, before the operator has touched anything.
  const isDirty = baseline ? JSON.stringify(draft) !== JSON.stringify(baseline.draft) : false;
  const sameSet = (a: Set<string>, b: Set<string>): boolean =>
    JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const isCustomSourcesDirty = baseline
    ? !sameSet(modeOverrides, baseline.modeOverrides) ||
      !sameSet(ruleOverrides, baseline.ruleOverrides)
    : false;
  const hasUnsavedChanges = isDirty || isCustomSourcesDirty;

  const defaultRuleError = validateRule(copy, draft.default.rule);
  const activeSourceErrors = draft.sources
    .filter((s) => ruleOverrides.has(s.sourceConnectionId))
    .map((s) => validateRule(copy, s.effective.rule));
  const firstSourceError = activeSourceErrors.find((e) => e !== null) ?? null;
  const hasInvalidRule = defaultRuleError !== null || firstSourceError !== null;
  /**
   * The reason Save is disabled, stated where the disabled button is (#3166
   * round-3 review). The error itself renders next to the offending field —
   * but the default rule's field lives inside a COLLAPSIBLE form, so one
   * click on "Edit default rule" used to leave Save inert with its reason
   * off screen, which `docs/frontend-architecture.md § Async UX Conventions`
   * calls out as not actionable. Forcing the form open was the other option
   * and is not enough on its own: `hasInvalidRule` also covers the per-source
   * rows, whose errors are nowhere near that form.
   */
  // COUPLED to `hasUnsavedChanges` (#3166 approval, SUGGESTION): this reason
  // renders inside the unsaved bar, so it is only ever seen while the bar is.
  // That is sound today because an invalid rule can only come from an edit,
  // which by definition diverges the draft from its baseline — but it is a
  // second mechanism the first one has to keep being true for. If a rule can
  // ever be invalid WITHOUT a pending change (a server-side rule that stops
  // validating, say), the reason needs its own home outside the bar.
  const saveBlockedReason = defaultRuleError
    ? interpolate(copy.blocked.defaultRule, { error: defaultRuleError })
    : firstSourceError
      ? interpolate(copy.blocked.sourceOverride, { error: firstSourceError })
      : null;

  function updateDefault(mode?: PriceSyncMode, rulePatch?: RulePatch): void {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = cloneDraftView(prev);
      if (mode) next.default.mode = mode;
      if (rulePatch) next.default.rule = applyRulePatch(next.default.rule, rulePatch);
      return next;
    });
  }

  function toggleSourceOverride(
    sourceConnectionId: string,
    axis: OverrideAxis,
    checked: boolean
  ): void {
    const setOverrides = axis === 'mode' ? setModeOverrides : setRuleOverrides;
    setOverrides((prev) => {
      const next = new Set(prev);
      if (checked) next.add(sourceConnectionId);
      else next.delete(sourceConnectionId);
      return next;
    });
    setDraft((prev) => {
      if (!prev) return prev;
      const next = cloneDraftView(prev);
      const source = next.sources.find((s) => s.sourceConnectionId === sourceConnectionId);
      if (!source) return next;
      // Mirrors the mockup: ticking seeds the axis from the default. Only the
      // ticked axis is touched, so ticking "own rule" never resets an own mode.
      if (checked) {
        if (axis === 'mode') source.effective.mode = next.default.mode;
        // A default with no rule seeds a neutral starting rule: the operator
        // is explicitly authoring an override here, and a `null` rule would
        // persist nothing at all, leaving the ticked box silently inert.
        else
          source.effective.rule = next.default.rule
            ? { ...next.default.rule }
            : { ...EMPTY_DRAFT_RULE };
      }
      // Unchecked: leave `effective` as-is for STORAGE - the axis is omitted
      // from the payload on Save (see `persistSave`) rather than reset here,
      // so re-checking on the same visit does not lose the value. Display
      // falls back to the default so the summary never asserts a value that
      // is about to be discarded (#3166 review, finding 4).
      return next;
    });
  }

  function updateSource(
    sourceConnectionId: string,
    mode?: PriceSyncMode,
    rulePatch?: RulePatch
  ): void {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = cloneDraftView(prev);
      const source = next.sources.find((s) => s.sourceConnectionId === sourceConnectionId);
      if (!source) return next;
      if (mode) source.effective.mode = mode;
      if (rulePatch) source.effective.rule = applyRulePatch(source.effective.rule, rulePatch);
      return next;
    });
  }

  /**
   * Overrides that carry a PERSISTED flag on the last server read which the
   * current draft is about to drop by no longer ticking them (#3166 review,
   * finding 4), per axis (#3729) - so the confirmation can say WHAT goes, not
   * just who.
   */
  function overridesAboutToBeDropped(): DroppedOverride[] {
    if (!query.data) return [];
    const dropped: DroppedOverride[] = [];
    for (const s of query.data.sources) {
      const parts: string[] = [];
      if (s.modeOverridden && !modeOverrides.has(s.sourceConnectionId)) {
        parts.push(describeOverrideAxis('mode'));
      }
      if (s.ruleOverridden && !ruleOverrides.has(s.sourceConnectionId)) {
        parts.push(describeOverrideAxis('rule'));
      }
      if (parts.length > 0) dropped.push({ label: s.sourceLabel, parts });
    }
    return dropped;
  }

  async function persistSave(): Promise<void> {
    if (!draft) return;
    // Per axis: an axis that is not overridden is OMITTED, never filled from
    // the default - a mode-only override that carried the default rule would
    // freeze it into that source (#3729).
    const sourceOverrides: Record<string, PricingSyncSourceOverride> = {};
    for (const source of draft.sources) {
      const id = source.sourceConnectionId;
      const override: PricingSyncSourceOverride = {};
      if (modeOverrides.has(id)) override.mode = source.effective.mode;
      // A ticked rule box always carries a non-null rule: the API reports
      // ruleOverridden only for a persisted non-null rule, and
      // toggleSourceOverride seeds one on every manual tick. Skipping on null
      // would silently drop the override with no confirmation, so fail loudly.
      if (ruleOverrides.has(id)) {
        if (source.effective.rule === null) {
          throw new Error(`Source ${id} has its own rule ticked but no rule to save`);
        }
        override.rule = toWireRule(source.effective.rule);
      }
      if (override.mode !== undefined || override.rule !== undefined) {
        sourceOverrides[id] = override;
      }
    }
    try {
      await updateMutation.mutateAsync({ default: toWireSetting(draft.default), sourceOverrides });
      showToast({
        tone: 'success',
        title: copy.savedTitle,
        description: copy.savedDescription,
      });
    } catch (error) {
      showToast({
        tone: 'error',
        description: describeApiError(error, 'connections'),
      });
    }
  }

  async function handleSave(): Promise<void> {
    if (hasInvalidRule) return;
    const dropped = overridesAboutToBeDropped();
    if (dropped.length > 0) {
      setDropOverrideConfirm({ dropped });
      return;
    }
    await persistSave();
  }

  async function confirmDropAndSave(): Promise<void> {
    setDropOverrideConfirm(null);
    await persistSave();
  }

  function handleDiscard(): void {
    // Reverts to `baseline`, not to a fresh read of `query.data` — Discard
    // means "undo what I changed since I got here," and on a deep-linked
    // visit that starting point already has the requested source's override
    // pre-expanded. Reverting straight to raw server truth would also throw
    // away the pre-expansion the operator followed the link to see.
    if (!baseline) return;
    setDraft(cloneDraftView(baseline.draft));
    setModeOverrides(new Set(baseline.modeOverrides));
    setRuleOverrides(new Set(baseline.ruleOverrides));
  }

  const totalPendingChanges = draft.sources.reduce((sum, s) => sum + s.openEpisodeCount, 0);

  return (
    <>
      <div className="pricing-sync__section pricing-sync__section--first">
        <div className="pricing-sync__section-head">
          <div>
            <h3 className="pricing-sync__section-title">{copy.defaultRule.title}</h3>
            <p className="pricing-sync__section-desc">
              {copy.defaultRule.description}
            </p>
          </div>
        </div>

        <SegmentedControl
          id="conn-mode-switch"
          aria-label={copy.defaultRule.modeLabel}
          options={modeOptions}
          value={draft.default.mode}
          onChange={(mode) => updateDefault(mode)}
        />
        <div className="pricing-sync__mode-hint" id="conn-mode-hint">
          {copy.modeHints[draft.default.mode]}
        </div>

        <div className="pricing-sync__rule-row">
          <div className="pricing-sync__section-desc pricing-sync__section-desc--wide" id="conn-rule-note">
            {sentenceForDraftRule(copy, draft.default.rule)}
          </div>
          <Button
            tone="secondary"
            className="button--xs"
            type="button"
            id="conn-edit-rule"
            disabled={readOnly}
            onClick={() => setRuleFormOpen((v) => !v)}
          >
            {copy.defaultRule.edit}
          </Button>
        </div>

        {ruleFormOpen ? (
          <div className="pricing-sync__rule-form" id="conn-rule-form">
            <RuleFields
              rule={draft.default.rule}
              error={defaultRuleError}
              disabled={readOnly}
              onChange={(patch) => updateDefault(undefined, patch)}
              idPrefix="rule"
            />
          </div>
        ) : null}

        {hasUnsavedChanges ? (
          <div className="pricing-sync__unsaved-bar" id="conn-unsaved-bar">
            <span
              className={
                saveBlockedReason
                  ? 'pricing-sync__unsaved-bar-text pricing-sync__unsaved-bar-text--error'
                  : 'pricing-sync__unsaved-bar-text'
              }
              role={saveBlockedReason ? 'alert' : undefined}
            >
              {saveBlockedReason ?? copy.unsaved}
            </span>
            <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
              <div className="pricing-sync__unsaved-bar-actions">
                <Button
                  tone="secondary"
                  className="button--sm"
                  type="button"
                  id="conn-discard"
                  onClick={handleDiscard}
                >
                  {copy.discard}
                </Button>
                <Button
                  className="button--sm"
                  type="button"
                  id="conn-save"
                  disabled={updateMutation.isPending || readOnly || hasInvalidRule}
                  onClick={() => void handleSave()}
                >
                  {updateMutation.isPending ? copy.saving : copy.save}
                </Button>
              </div>
            </ReadOnlyLock>
          </div>
        ) : null}
      </div>

      <div className="pricing-sync__section">
        <h3 className="pricing-sync__section-title">{copy.sources.title}</h3>
        <p className="pricing-sync__section-desc pricing-sync__section-desc--spaced">
          {copy.sources.description}
        </p>
        {notFoundSourceId ? (
          <p className="pricing-sync__notice" id="conn-source-not-found" role="status">
            {copy.sources.notFound}
          </p>
        ) : null}
        <div className="pricing-sync__source-list" id="conn-source-list">
          {draft.sources.slice(0, sourcesShown).map((source) => {
            const id = source.sourceConnectionId;
            const hasOwnMode = modeOverrides.has(id);
            const hasOwnRule = ruleOverrides.has(id);
            // Each axis falls back to the DEFAULT when unticked (#3166 review,
            // finding 4, now per axis): `source.effective` is kept only so
            // re-ticking restores it, and displaying it while unticked
            // asserted a value Save is about to discard.
            const displayedRule = hasOwnRule ? source.effective.rule : draft.default.rule;
            const displayedMode = hasOwnMode ? source.effective.mode : draft.default.mode;
            const sourceError = hasOwnRule ? validateRule(copy, source.effective.rule) : null;
            const inherited = [
              !hasOwnMode ? copy.sources.inheritedMode : null,
              !hasOwnRule ? copy.sources.inheritedRule : null,
            ].filter((part): part is string => part !== null);
            return (
              <div className="pricing-sync__source-row" key={id}>
                <div className="pricing-sync__source-row-head">
                  <span className="pricing-sync__source-row-name" id={`source-row-name-${id}`}>
                    {source.sourceLabel}
                  </span>
                  <label className="pricing-sync__source-row-toggle">
                    <input
                      type="checkbox"
                      id={`src-custom-mode-${id}`}
                      data-testid="source-mode-toggle"
                      checked={hasOwnMode}
                      disabled={readOnly}
                      onChange={(e) => toggleSourceOverride(id, 'mode', e.target.checked)}
                    />
                    {copy.sources.ownMode}
                  </label>
                  <label className="pricing-sync__source-row-toggle">
                    <input
                      type="checkbox"
                      id={`src-custom-rule-${id}`}
                      data-testid="source-rule-toggle"
                      checked={hasOwnRule}
                      disabled={readOnly}
                      onChange={(e) => toggleSourceOverride(id, 'rule', e.target.checked)}
                    />
                    {copy.sources.ownRule}
                  </label>
                </div>
                <div className="pricing-sync__source-row-summary" id={`source-row-summary-${id}`}>
                  {copy.modes[displayedMode]}
                  {' · '}
                  {sentenceForDraftRule(copy, displayedRule)}
                  {inherited.length > 0
                    ? ` ${interpolate(copy.sources.usingDefault, { parts: format.list(inherited) })}`
                    : ''}
                </div>
                {hasOwnMode || hasOwnRule ? (
                  <div className="pricing-sync__source-row-body" id={`source-row-body-${id}`}>
                    {hasOwnMode ? (
                      <SegmentedControl
                        aria-label={interpolate(copy.sources.modeLabel, { source: source.sourceLabel })}
                        options={modeOptions}
                        value={source.effective.mode}
                        onChange={(mode) => updateSource(id, mode)}
                      />
                    ) : null}
                    {hasOwnRule ? (
                      <RuleFields
                        rule={source.effective.rule}
                        error={sourceError}
                        disabled={readOnly}
                        onChange={(patch) => updateSource(id, undefined, patch)}
                        idPrefix={`source-${id}`}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {draft.sources.length > sourcesShown ? (
            <button
              type="button"
              className="button button--ghost button--sm"
              onClick={() => setSourcesShown((n) => n + SOURCES_PAGE)}
            >
              {interpolate(copy.sources.showMore, { count: draft.sources.length - sourcesShown })}
            </button>
          ) : null}
        </div>
      </div>

      <div className="pricing-sync__section">
        <div className="pricing-sync__pending" id="conn-pending-row">
          {totalPendingChanges > 0 ? (
            <>
              <span id="conn-pending-text">
                {plural(totalPendingChanges, copy.pending.count, {
                  n: format.number(totalPendingChanges),
                })}
              </span>{' '}
              -{' '}
              {/* `queueConn`, not `connectionId` — the queue table's own
                  channel filter is namespaced separately from the "All
                  listings" tab's `?connectionId` selector (#3164 review) so
                  neither silently pre-filters the other; this link must
                  target the queue's own param to actually pre-filter it. */}
              <Link id="conn-pending-link" to={`/listings?view=queue&queueConn=${connectionId}`}>
                {copy.pending.review}
              </Link>
            </>
          ) : (
            <span id="conn-pending-text">{copy.pending.none}</span>
          )}
        </div>
      </div>

      <div className="pricing-sync__section">
        <h3 className="pricing-sync__section-title">{copy.activity.title}</h3>
        <p className="pricing-sync__section-desc pricing-sync__section-desc--spaced">
          {copy.activity.description}
        </p>
        {/*
         * Gap, flagged rather than fabricated (issue's own stated
         * assumption): no activity-log endpoint exists yet for #3145/#3146's
         * price-change episodes (accept/ignore/edit history), so this
         * renders a documented empty-but-present state instead of inventing
         * client-only history. Wiring this to a real feed is a follow-up
         * once such an endpoint exists.
         */}
        <div className="pricing-sync__activity-list" id="conn-activity">
          <p className="pricing-sync__section-desc">{copy.activity.unavailable}</p>
        </div>
      </div>

      <ConfirmDialog
        open={dropOverrideConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setDropOverrideConfirm(null);
        }}
        title={copy.drop.title}
        tone="danger"
        confirmLabel={copy.drop.confirm}
        description={
          dropOverrideConfirm
            ? plural(dropOverrideConfirm.dropped.length, copy.drop.description, {
                items: format.list(
                  dropOverrideConfirm.dropped.map((d) =>
                    interpolate(copy.drop.item, { label: d.label, parts: format.list(d.parts) }),
                  ),
                ),
              })
            : ''
        }
        isConfirming={updateMutation.isPending}
        onConfirm={() => void confirmDropAndSave()}
      />
    </>
  );
}

function RuleFields({
  rule: ruleProp,
  error,
  disabled,
  onChange,
  idPrefix,
}: {
  rule: DraftPricingRule | null;
  error: string | null;
  disabled?: boolean;
  onChange: (patch: RulePatch) => void;
  idPrefix: string;
}): ReactElement {
  // A connection with no rule shows the neutral starting values; the draft
  // stays `null` until the operator actually changes a field.
  const copy = useMessages('connections').pricingAndSyncSection.ruleFields;
  const rule = ruleProp ?? EMPTY_DRAFT_RULE;
  return (
    <>
      <div className="field">
        <label className="field__label" htmlFor={`${idPrefix}-type`}>
          {copy.type}
        </label>
        <Select
          id={`${idPrefix}-type`}
          value={rule.type}
          disabled={disabled}
          onChange={(e) => onChange({ type: e.target.value as PricingRuleType })}
        >
          <option value="passthrough">{copy.types.passthrough}</option>
          <option value="markup">{copy.types.markup}</option>
          <option value="margin">{copy.types.margin}</option>
        </Select>
      </div>
      {rule.type !== 'passthrough' ? (
        <div className="field">
          <label className="field__label" htmlFor={`${idPrefix}-pct`}>
            {copy.percent}
          </label>
          <div className="field__price-input">
            <Input
              id={`${idPrefix}-pct`}
              inputMode="decimal"
              value={rule.percent}
              disabled={disabled}
              invalid={Boolean(error)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${idPrefix}-pct-error` : undefined}
              onChange={(e) => onChange({ percent: e.target.value })}
            />
            <span className="field__currency">%</span>
          </div>
          {error ? (
            <p className="pricing-sync__field-error" id={`${idPrefix}-pct-error`}>
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="field">
        <label className="field__label" htmlFor={`${idPrefix}-rounding`}>
          {copy.rounding}
        </label>
        <Select
          id={`${idPrefix}-rounding`}
          value={rule.rounding}
          disabled={disabled}
          onChange={(e) => onChange({ rounding: e.target.value as PriceRoundingMode })}
        >
          <option value="none">{copy.roundings.none}</option>
          <option value="nearestWhole">{copy.roundings.nearestWhole}</option>
          <option value="endingIn99">{copy.roundings.endingIn99}</option>
        </Select>
      </div>
    </>
  );
}

/**
 * PricingAndSyncSection (#3149, redesigned in #3152, ADR-072)
 *
 * How one channel prices what it gets from the shops behind it: ask or publish
 * at once, the rule, and separate rules for a source that needs them. One form,
 * one Save, one PATCH; nothing is applied on a click.
 *
 * It lives on its own route, not in `EditConnectionForm`: two writers of
 * `Connection.config.pricingRule` on one page dropped per-source overrides
 * (#3166). The save bar appears with the first change and not before.
 *
 * A source overrides its sync MODE and its RULE independently (#3729). The
 * switch turns both on or off; an existing override of only one axis stays that
 * way, and the other axis says it follows the rules above.
 *
 * Imported by path, never from the feature barrel: it value-imports
 * `features/price-changes`, which imports that barrel.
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
import { useEffect, useId, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, ConfirmDialog, ErrorState, Input, LoadingState, SegmentedControl, Select, Switch } from '@openlinker/ui';
import { UnitField } from '../../../shared/ui/price-screen';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import {
  useConnectionPricingSyncQuery,
  useUpdateConnectionPricingSyncMutation,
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
import type { SegmentedControlOption } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { applyPricingRule } from '../lib/stock-and-pricing-preview';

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
const PERCENT_PATTERN = /^\d+([.,]\d*)?$/;

function parsePercent(text: string): number {
  return Number(text.replace(',', '.'));
}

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
  if (rule.type === 'margin' && parsePercent(rule.percent) >= 100) {
    return copy.errors.marginTooHigh;
  }
  return null;
}

/**
 * The DRAFT always carries a concrete `percent`/`rounding` (#3166 merge
 * fix) — the wire `PricingRule` type widens both to optional (a
 * `passthrough` rule may omit them, #3148/#3146), but `toWireRule` never
 * produces an `undefined` here, so its return type is the concrete
 * `PriceChangeRuleSummary` rather than the wire type - the example price
 * needs the former, and a required-fields object is assignable wherever
 * the wider `PricingRule` is expected (`toWireSetting`).
 */
function toWireRule(rule: DraftPricingRule): PriceChangeRuleSummary {
  const parsed = parsePercent(rule.percent);
  return {
    type: rule.type,
    percent: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
    rounding: rule.rounding,
  };
}

function toWireSetting(setting: DraftPricingSyncSetting): PricingSyncSetting {
  return { mode: setting.mode, rule: setting.rule === null ? null : toWireRule(setting.rule) };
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

/** The shop price the example line is worked out on. */
const EXAMPLE_PRICE = 100;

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
  const hasInvalidRule =
    defaultRuleError !== null ||
    draft.sources.some(
      (s) =>
        ruleOverrides.has(s.sourceConnectionId) && validateRule(copy, s.effective.rule) !== null
    );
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
        description: copy.saved,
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

  const currency = query.data?.currency ?? null;

  return (
    <div className="prices prices--form">
      {readOnly ? (
        <p className="prices-ro" role="status" data-testid="pricing-read-only">
          {write.demoReadOnly ? demoReadOnlyActionMessage() : copy.readOnly}
        </p>
      ) : null}
      {notFoundSourceId ? (
        <p className="prices-ro" id="conn-source-not-found" role="status">
          {copy.sources.notFound}
        </p>
      ) : null}
      <form
        className="prices-card"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!readOnly && hasUnsavedChanges && !updateMutation.isPending) void handleSave();
        }}
      >
        <ModeRow
          id="conn-mode-switch"
          label={copy.modeLabel}
          options={modeOptions}
          value={draft.default.mode}
          onChange={(mode) => updateDefault(mode)}
        />
        <RuleRows
          idPrefix="rule"
          rule={draft.default.rule}
          error={defaultRuleError}
          disabled={readOnly}
          currency={currency}
          onChange={(patch) => updateDefault(undefined, patch)}
        />

        {draft.sources.slice(0, sourcesShown).map((source) => {
          const id = source.sourceConnectionId;
          const hasOwnMode = modeOverrides.has(id);
          const hasOwnRule = ruleOverrides.has(id);
          const isOwn = hasOwnMode || hasOwnRule;
          const label = interpolate(copy.sources.own, { source: source.sourceLabel });
          return (
            <div key={id} data-testid="pricing-source" data-source-id={id}>
              <div className="prices-row prices-row--sep">
                <span id={`source-row-name-${id}`}>
                  {label}
                  <small>{isOwn ? copy.sources.ownOn : copy.sources.ownOff}</small>
                </span>
                <div className="prices-row__c prices-row__c--end">
                  <Switch
                    id={`src-custom-${id}`}
                    data-testid="source-own-toggle"
                    aria-label={label}
                    checked={isOwn}
                    disabled={readOnly}
                    onCheckedChange={(on) => {
                      toggleSourceOverride(id, 'mode', on);
                      toggleSourceOverride(id, 'rule', on);
                    }}
                  />
                </div>
              </div>
              {isOwn ? (
                <div className="prices-enter" id={`source-row-body-${id}`}>
                  <ModeRow
                    label={copy.modeLabel}
                    options={modeOptions}
                    // An axis that is not overridden shows the rules above, and says so.
                    value={hasOwnMode ? source.effective.mode : draft.default.mode}
                    hint={hasOwnMode ? undefined : copy.sources.inherited}
                    onChange={(mode) => {
                      if (!hasOwnMode) toggleSourceOverride(id, 'mode', true);
                      updateSource(id, mode);
                    }}
                  />
                  <RuleRows
                    idPrefix={`source-${id}`}
                    rule={hasOwnRule ? source.effective.rule : draft.default.rule}
                    error={hasOwnRule ? validateRule(copy, source.effective.rule) : null}
                    disabled={readOnly}
                    currency={currency}
                    inherits={!hasOwnRule}
                    onInheritChange={(inherit) => toggleSourceOverride(id, 'rule', !inherit)}
                    onChange={(patch) => updateSource(id, undefined, patch)}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
        {draft.sources.length > sourcesShown ? (
          <div className="prices-row prices-row--sep">
            <Button
              type="button"
              tone="ghost"
              className="button--sm"
              onClick={() => setSourcesShown((n) => n + SOURCES_PAGE)}
            >
              {plural(draft.sources.length - sourcesShown, copy.sources.showMore)}
            </Button>
          </div>
        ) : null}

        {hasUnsavedChanges && !readOnly ? (
          <div className="prices-foot" id="conn-unsaved-bar">
            <Button type="button" tone="ghost" id="conn-discard" onClick={handleDiscard}>
              {copy.discard}
            </Button>
            <Button type="submit" id="conn-save" disabled={updateMutation.isPending || hasInvalidRule}>
              {updateMutation.isPending ? copy.saving : copy.save}
            </Button>
          </div>
        ) : null}
      </form>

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
            ? interpolate(copy.drop.description, {
                items: format.list(
                  dropOverrideConfirm.dropped.map((d) =>
                    interpolate(copy.drop.item, { label: d.label, parts: format.list(d.parts) })
                  )
                ),
              })
            : ''
        }
        isConfirming={updateMutation.isPending}
        onConfirm={() => void confirmDropAndSave()}
      />
    </div>
  );
}

/** "3 zmiany cen czekają na decyzję", linking to the queue of this channel; nothing when none wait. */
export function PendingPriceChangesLink({ connectionId }: { connectionId: string }): ReactElement | null {
  const copy = useMessages('connections').pricingAndSyncSection;
  const plural = usePlural();
  const sources = useConnectionPricingSyncQuery(connectionId).data?.sources ?? [];
  const waiting = sources.reduce((sum, source) => sum + source.openEpisodeCount, 0);
  if (waiting === 0) return null;
  return (
    <Link
      className="prices-link"
      id="conn-pending-link"
      to={`/listings/price-changes?queueConn=${connectionId}`}
    >
      {plural(waiting, copy.pending)}
    </Link>
  );
}

function ModeRow({
  id,
  label,
  options,
  value,
  hint,
  onChange,
}: {
  id?: string;
  label: string;
  options: readonly SegmentedControlOption<PriceSyncMode>[];
  value: PriceSyncMode;
  hint?: string;
  onChange: (mode: PriceSyncMode) => void;
}): ReactElement {
  const labelId = useId();
  return (
    <div className="prices-row">
      <span id={labelId}>{label}</span>
      <div className="prices-row__c">
        <SegmentedControl
          id={id}
          aria-labelledby={labelId}
          options={options}
          value={value}
          onChange={onChange}
        />
        {hint ? <p className="prices-hint">{hint}</p> : null}
      </div>
    </div>
  );
}

const INHERIT = 'inherit';

function RuleRows({
  idPrefix,
  rule: ruleProp,
  error,
  disabled,
  currency,
  inherits = false,
  onInheritChange,
  onChange,
}: {
  idPrefix: string;
  rule: DraftPricingRule | null;
  error: string | null;
  disabled: boolean;
  currency: string | null;
  /** Only a source can follow the rules above; the channel's own rows leave both out. */
  inherits?: boolean;
  onInheritChange?: (inherit: boolean) => void;
  onChange: (patch: RulePatch) => void;
}): ReactElement {
  const copy = useMessages('connections').pricingAndSyncSection.rule;
  const format = useFormat();
  // A channel with no rule shows the neutral starting values; the draft stays
  // `null` until the operator changes a field.
  const rule = ruleProp ?? EMPTY_DRAFT_RULE;
  const price = (amount: number): string =>
    currency
      ? format.money(amount, currency)
      : format.number(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <>
      <div className="prices-row">
        <label htmlFor={`${idPrefix}-type`}>{copy.type}</label>
        <div className="prices-row__c">
          <div className="prices-pair">
            <Select
              id={`${idPrefix}-type`}
              value={inherits ? INHERIT : rule.type}
              disabled={disabled}
              onChange={(event) => {
                const next = event.target.value;
                if (next === INHERIT) {
                  onInheritChange?.(true);
                  return;
                }
                if (inherits) onInheritChange?.(false);
                onChange({ type: next as PricingRuleType });
              }}
            >
              {onInheritChange ? <option value={INHERIT}>{copy.types.inherit}</option> : null}
              <option value="passthrough">{copy.types.passthrough}</option>
              <option value="markup">{copy.types.markup}</option>
              <option value="margin">{copy.types.margin}</option>
            </Select>
            {inherits || rule.type === 'passthrough' ? null : (
              <UnitField unit="%">
                <Input
                  id={`${idPrefix}-pct`}
                  aria-label={copy.percent}
                  inputMode="decimal"
                  value={rule.percent}
                  disabled={disabled}
                  invalid={error !== null}
                  aria-invalid={error !== null}
                  aria-describedby={error ? `${idPrefix}-pct-error` : undefined}
                  onChange={(event) => onChange({ percent: event.target.value })}
                />
              </UnitField>
            )}
          </div>
          {error ? (
            <p className="prices-hint prices-hint--bad" id={`${idPrefix}-pct-error`} role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
      {inherits ? null : (
        <div className="prices-row">
          <label htmlFor={`${idPrefix}-rounding`}>{copy.rounding}</label>
          <div className="prices-row__c">
            <Select
              id={`${idPrefix}-rounding`}
              value={rule.rounding}
              disabled={disabled}
              onChange={(event) => onChange({ rounding: event.target.value as PriceRoundingMode })}
            >
              <option value="none">{copy.roundings.none}</option>
              <option value="nearestWhole">{copy.roundings.nearestWhole}</option>
              <option value="endingIn99">{copy.roundings.endingIn99}</option>
            </Select>
          </div>
        </div>
      )}
      <div className="prices-row prices-row--out">
        <span>{interpolate(copy.example, { price: price(EXAMPLE_PRICE) })}</span>
        <output className="prices-row__c" aria-live="polite" id={`${idPrefix}-example`}>
          {error ? null : (
            <strong>{price(applyPricingRule(EXAMPLE_PRICE, ruleProp && toWireRule(ruleProp)))}</strong>
          )}
        </output>
      </div>
    </>
  );
}

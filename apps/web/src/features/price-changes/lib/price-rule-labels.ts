/**
 * Price Rule Labels (#3147, #3873)
 *
 * Plain-language labels over the API's structured `ruleSummary`
 * ({type, percent, rounding}) - the frontend composes the sentence, since
 * `apps/web` cannot import `@openlinker/core` (#591) and the backend
 * deliberately returns structured data rather than a pre-composed string.
 * Every label reads the `price-changes` namespace at call time, so it
 * follows the active language.
 *
 * @module apps/web/src/features/price-changes/lib
 */
import { getMessages, interpolate } from '../../../shared/i18n';
import type { PriceChangeRuleSummary, PriceSyncMode } from '../api/price-changes.types';
import type { PricingRule } from '../api/pricing-sync.types';

/**
 * `PricingRule.percent`/`.rounding` are optional on the wire (#3148/#3146 -
 * a `passthrough` rule carries neither), but the label helpers need the
 * concrete shape; an `undefined` would otherwise render "undefined%". `0`/
 * `'none'` are the same defaults `pricing-and-sync-section.tsx`'s own
 * `toWireRule` falls back to.
 */
export function toRuleSummary(rule: PricingRule | null): PriceChangeRuleSummary {
  // No rule configured means the master price passes through unchanged, which
  // reads the same as a passthrough rule for display purposes.
  if (rule === null) return { type: 'passthrough', percent: 0, rounding: 'none' };
  return { type: rule.type, percent: rule.percent ?? 0, rounding: rule.rounding ?? 'none' };
}

/** `null` means there is no baseline to compute a delta against (a brand-new mapping's first detection). */
export function formatDeltaLabel(deltaPct: number | null): string {
  const copy = getMessages('price-changes').priceRuleLabels.delta;
  if (deltaPct === null) return copy.new;
  const rounded = Math.round(deltaPct);
  if (rounded === 0) return copy.flat;
  return interpolate(rounded > 0 ? copy.up : copy.down, { n: Math.abs(rounded) });
}

/** "Narzut 10%, końcówka ,99": the rule in the few words a list row has room for. */
export function ruleLabelFor(rule: PriceChangeRuleSummary): string {
  const copy = getMessages('price-changes').priceRuleLabels;
  const base =
    rule.type === 'passthrough'
      ? copy.ruleLabel.passthrough
      : interpolate(rule.type === 'markup' ? copy.ruleLabel.markup : copy.ruleLabel.margin, {
          percent: rule.percent,
        });
  return rule.rounding === 'none' ? base : `${base}, ${copy.rounding[rule.rounding]}`;
}

/** "pyta o zgodę" / "publikuje od razu". */
export function syncModeLabelFor(mode: PriceSyncMode): string {
  const copy = getMessages('price-changes').priceRuleLabels.syncMode;
  return mode === 'automatic' ? copy.automatic : copy.manual;
}

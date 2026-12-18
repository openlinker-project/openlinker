/**
 * Packing rules - public surface (#4387)
 *
 * Settings -> Packing: the company's rules for every bench of one OMS
 * connection. Consumed by `pages/oms/packing-rules-page.tsx` and
 * `pages/settings/settings-page.tsx`.
 *
 * @module features/packing-rules
 */
export { PackingRules } from './components/packing-rules';
export type { PackingRulesContext, PackingRulesProps } from './components/packing-rules';
export { PackingRulesTile } from './components/packing-rules-tile';

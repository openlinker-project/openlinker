// QuickFiltersSeparator renders inside QuickFilters; the preview shows it there.
import { Chip, QuickFilters, QuickFiltersLabel, QuickFiltersSeparator } from '@openlinker/ui';

export const InQuickFilters = () => (
  <QuickFilters aria-label="Quick filters">
    <QuickFiltersLabel>Needs a look</QuickFiltersLabel>
    <Chip tone="warning">Ship-by ≤ 24h</Chip>
    <QuickFiltersSeparator />
    <QuickFiltersLabel>Phase</QuickFiltersLabel>
    <Chip active>Ready <span className="chip__count">183</span></Chip>
  </QuickFilters>
);

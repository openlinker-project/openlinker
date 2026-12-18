// Ported from libs/ui/src/components/filter-toggle-button/filter-toggle-button.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { FilterToggleButton } from '@openlinker/ui';


function Interactive() {
  const [expanded, setExpanded] = useState(false);
  return <FilterToggleButton expanded={expanded} count={2} controls="orders-filters" onClick={() => setExpanded((v) => !v)} />;
}

export const NoActiveFilters = () => <FilterToggleButton expanded={false} count={0} />;
export const WithActiveFilters = () => <FilterToggleButton expanded={false} count={3} />;
export const Expanded = () => <FilterToggleButton expanded count={3} />;
export const WithShortcut = () => <FilterToggleButton expanded={false} count={0} shortcut="F" />;
export const Toggle = () => <Interactive />;

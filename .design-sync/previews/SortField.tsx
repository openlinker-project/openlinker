// Ported from libs/ui/src/components/sort-field/sort-field.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { SortField, SortStack, StaticSortLabel } from '@openlinker/ui';


const InteractiveRender = () => {
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  return (
    <SortStack>
      <SortField label="Placed" active dir={dir} onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')} ariaLabel="Sort by placed date" />
    </SortStack>
  );
};

const noop = () => {};
export const Interactive = () => <InteractiveRender />;
export const Inactive = () => <SortField label="Total" active={false} dir="asc" onClick={noop} ariaLabel="Sort by total" />;
export const EndAligned = () => (
    <SortStack end>
      <SortField label="Total" active dir="asc" onClick={noop} ariaLabel="Sort by total" />
    </SortStack>
  );
export const Static = () => <StaticSortLabel label="Channel" />;

// Ported from libs/ui/src/components/segmented-switch/segmented-switch.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { SegmentedSwitch } from '@openlinker/ui';


type View = 'list' | 'grid';
const icon = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d={d} />
  </svg>
);
const options = [
  { value: 'list' as const, label: 'List', icon: icon('M4 6h16M4 12h16M4 18h16') },
  { value: 'grid' as const, label: 'Grid', icon: icon('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z') },
];

const Render = ({ labels, size }: { labels?: 'always' | 'hover' | 'none'; size?: 'md' | 'sm' }) => {
  const [value, setValue] = useState<View>('list');
  return <SegmentedSwitch aria-label="Offers view" options={options} value={value} onChange={setValue} labels={labels} size={size} />;
};

export const LabelsAlways = () => <Render labels="always" />;
export const LabelsOnHover = () => <Render labels="hover" />;
export const IconsOnly = () => <Render labels="none" />;
export const Small = () => <Render labels="always" size="sm" />;

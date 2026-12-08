// Ported from libs/ui/src/components/described-select/described-select.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { DescribedSelect } from '@openlinker/ui';
import type { DescribedSelectOption } from '@openlinker/ui';


type Trigger = 'auto' | 'manual' | 'batched';
const options: DescribedSelectOption<Trigger>[] = [
  { value: 'auto', title: 'Automatic', description: 'Issue the document when the order is paid.' },
  { value: 'manual', title: 'Manual', description: 'An operator issues each document by hand.' },
  {
    value: 'batched',
    title: 'Batched',
    description: 'Issue once a day for all paid orders.',
    disabled: true,
    disabledReason: 'Not supported by this provider',
  },
];

const Stateful = ({ disabled }: { disabled?: boolean }) => {
  const [value, setValue] = useState<Trigger>('auto');
  return <DescribedSelect options={options} value={value} onChange={setValue} disabled={disabled} width={320} aria-label="Invoice trigger" />;
};

export const Default = () => <Stateful />;
export const Disabled = () => <Stateful disabled />;

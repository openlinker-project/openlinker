/**
 * DescribedSelect stories: options with descriptions, a disabled option, and a disabled control.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { DescribedSelect } from '../../index';
import type { DescribedSelectOption } from '../../index';

const meta: Meta = { title: 'Components/DescribedSelect', component: DescribedSelect, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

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

export const Default: Story = { render: () => <Stateful /> };
export const Disabled: Story = { render: () => <Stateful disabled /> };

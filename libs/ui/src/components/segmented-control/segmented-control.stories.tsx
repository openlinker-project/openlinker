/**
 * SegmentedControl stories: a single-choice selector, with hints, with a disabled option, unselected, and quiet.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SegmentedControl } from '../../index';

const meta: Meta = { title: 'Components/SegmentedControl', component: SegmentedControl, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

type Sla = 'any' | 'overdue' | 'at_risk' | 'on_track';

const DefaultRender = () => {
  const [value, setValue] = useState<Sla>('any');
  return (
    <SegmentedControl
      aria-label="Dispatch SLA"
      value={value}
      onChange={setValue}
      options={[
        { value: 'any', label: 'Any' },
        { value: 'overdue', label: 'Overdue' },
        { value: 'at_risk', label: 'At risk' },
        { value: 'on_track', label: 'On track' },
      ]}
    />
  );
};

const HintsRender = () => {
  const [value, setValue] = useState<'restock' | 'scrap'>('restock');
  return (
    <SegmentedControl
      aria-label="Disposition"
      value={value}
      onChange={setValue}
      options={[
        { value: 'restock', label: 'Restock', hint: 'Back into PrestaShop stock' },
        { value: 'scrap', label: 'Scrap', hint: 'Written off' },
      ]}
    />
  );
};

const DisabledRender = () => {
  const [value, setValue] = useState<'restock' | 'scrap'>('scrap');
  return (
    <SegmentedControl
      aria-label="Disposition"
      value={value}
      onChange={setValue}
      options={[
        { value: 'restock', label: 'Restock', disabled: true, hint: 'No inventory master connected' },
        { value: 'scrap', label: 'Scrap' },
      ]}
    />
  );
};

const UnselectedRender = () => {
  const [value, setValue] = useState<'pln' | 'eur' | null>(null);
  return (
    <SegmentedControl
      aria-label="Reporting currency"
      value={value}
      onChange={setValue}
      options={[
        { value: 'pln', label: 'PLN' },
        { value: 'eur', label: 'EUR' },
      ]}
    />
  );
};

const QuietRender = () => {
  const [value, setValue] = useState<'map' | 'list'>('map');
  return (
    <SegmentedControl
      aria-label="View"
      tone="quiet"
      value={value}
      onChange={setValue}
      options={[
        { value: 'map', label: 'Map' },
        { value: 'list', label: 'List' },
      ]}
    />
  );
};

export const Default: Story = { render: () => <DefaultRender /> };
export const WithHints: Story = { render: () => <HintsRender /> };
export const DisabledOption: Story = { render: () => <DisabledRender /> };
export const Unselected: Story = { render: () => <UnselectedRender /> };
export const Quiet: Story = { render: () => <QuietRender /> };

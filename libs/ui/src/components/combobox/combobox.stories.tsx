/**
 * Combobox stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Combobox } from '../../index';

/**
 * Combobox is a controlled Radix-Popover trigger + virtualized listbox. The
 * popover panel only mounts on interaction, so these cards show the closed
 * trigger — the state that actually renders statically. `value`/`onChange` are
 * required props; a no-op onChange keeps each card at a fixed state.
 *
 * Content mirrors the real consumer: Allegro category parameters, where the
 * `Marka` dictionary is ~5000 entries and free text is allowed for some fields.
 */

const brands = [
  { id: '11323_1', label: 'Reserved', hint: '11323_1' },
  { id: '11323_2', label: 'Zara', hint: '11323_2' },
  { id: '11323_3', label: 'H&M', hint: '11323_3' },
  { id: '11323_4', label: 'Mohito', hint: '11323_4' },
];

const colours = [
  { id: 'c_black', label: 'Czarny', hint: 'c_black' },
  { id: 'c_navy', label: 'Granatowy', hint: 'c_navy' },
  { id: 'c_beige', label: 'Beżowy', hint: 'c_beige' },
];

const noop = () => {};

const stack: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--space-3)',
  maxWidth: 420,
};

const SingleSelectedRender = () => (
  <div style={stack}>
    <Combobox
      ariaLabel="Marka"
      options={brands}
      value={{ kind: 'dictionary', ids: ['11323_1'] }}
      onChange={noop}
    />
  </div>
);

const EmptyPlaceholderRender = () => (
  <div style={stack}>
    <Combobox
      ariaLabel="Marka"
      options={brands}
      value={null}
      onChange={noop}
      placeholder="Search 5,214 brands…"
    />
  </div>
);

const MultiSelectedRender = () => (
  <div style={stack}>
    <Combobox
      ariaLabel="Kolor dominujący"
      mode="multi"
      options={colours}
      value={{ kind: 'dictionary', ids: ['c_black', 'c_navy'] }}
      onChange={noop}
    />
  </div>
);

const CustomValueRender = () => (
  <div style={stack}>
    <Combobox
      ariaLabel="Materiał"
      options={brands}
      allowCustomValues
      value={{ kind: 'custom', text: 'Bawełna organiczna 95% / elastan 5%' }}
      onChange={noop}
    />
  </div>
);

const InvalidRender = () => (
  <div style={stack}>
    <Combobox
      ariaLabel="Marka"
      options={brands}
      value={null}
      onChange={noop}
      invalid
      placeholder="Required by category 257"
    />
  </div>
);

const DisabledRender = () => (
  <div style={stack}>
    <Combobox
      ariaLabel="Marka"
      options={brands}
      value={{ kind: 'dictionary', ids: ['11323_2'] }}
      onChange={noop}
      disabled
    />
  </div>
);

const meta: Meta = {
  title: 'Components/Combobox',
  component: Combobox,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const SingleSelected: Story = { render: () => <SingleSelectedRender /> };
export const EmptyPlaceholder: Story = { render: () => <EmptyPlaceholderRender /> };
export const MultiSelected: Story = { render: () => <MultiSelectedRender /> };
export const CustomValue: Story = { render: () => <CustomValueRender /> };
export const Invalid: Story = { render: () => <InvalidRender /> };
export const Disabled: Story = { render: () => <DisabledRender /> };

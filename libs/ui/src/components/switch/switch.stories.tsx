/**
 * Switch stories: on/off with a label, without a label, and disabled.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Switch } from '../../index';

const meta: Meta = { title: 'Components/Switch', component: Switch, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const Render = ({ initial, label }: { initial: boolean; label?: string }) => {
  const [checked, setChecked] = useState(initial);
  return <Switch checked={checked} onCheckedChange={setChecked} label={label} aria-label={label ? undefined : 'Stock write-back'} />;
};

const noop = () => {};
export const On: Story = { render: () => <Render initial label="Write stock back to WooCommerce" /> };
export const Off: Story = { render: () => <Render initial={false} label="Write stock back to WooCommerce" /> };
export const NoLabel: Story = { render: () => <Render initial /> };
export const Disabled: Story = { render: () => <Switch checked onCheckedChange={noop} disabled label="Deletion audit (always on)" /> };

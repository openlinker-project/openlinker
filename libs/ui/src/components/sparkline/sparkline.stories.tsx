/**
 * Sparkline stories: the four tones and a filled area.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Sparkline } from '../../index';

const meta: Meta = { title: 'Components/Sparkline', component: Sparkline, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const values = [12, 18, 15, 22, 30, 27, 34, 41, 38, 45];
const row: CSSProperties = { display: 'flex', gap: 24, alignItems: 'center' };

export const Tones: Story = {
  render: () => (
    <div style={row}>
      <Sparkline values={values} tone="neutral" ariaLabel="Orders, last 10 days" />
      <Sparkline values={values} tone="success" ariaLabel="Revenue, last 10 days" />
      <Sparkline values={[5, 8, 6, 9, 12, 10]} tone="warning" ariaLabel="Queue depth" />
      <Sparkline values={[0, 1, 0, 3, 7, 9]} tone="error" ariaLabel="Failed jobs" />
    </div>
  ),
};
export const Filled: Story = { render: () => <Sparkline values={values} filled width={160} height={40} tone="success" ariaLabel="Revenue in PLN" /> };

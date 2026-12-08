/**
 * TimeDisplay stories: one timestamp in each supported format.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { TimeDisplay } from '../../index';

const meta: Meta = { title: 'Components/TimeDisplay', component: TimeDisplay, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const iso = '2026-11-28T14:02:11Z';
const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 };

export const Formats: Story = {
  render: () => (
    <div style={stack}>
      <span>date: <TimeDisplay iso={iso} format="date" /></span>
      <span>datetime: <TimeDisplay iso={iso} format="datetime" /></span>
      <span>time: <TimeDisplay iso={iso} format="time" /></span>
      <span>relative: <TimeDisplay iso={iso} format="relative" /></span>
    </div>
  ),
};
export const Default: Story = { render: () => <TimeDisplay iso={iso} /> };

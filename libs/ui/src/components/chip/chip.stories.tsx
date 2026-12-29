/**
 * Chip stories: tones and the active (pressed) state.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Chip } from '../../index';

const meta: Meta = { title: 'Components/Chip', component: Chip, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const row: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap' };

export const Tones: Story = {
  render: () => (
    <div style={row}>
      <Chip tone="neutral">All orders</Chip>
      <Chip tone="info">New</Chip>
      <Chip tone="review">In review</Chip>
      <Chip tone="success">Shipped</Chip>
      <Chip tone="warning">Awaiting payment</Chip>
      <Chip tone="error">Sync failed</Chip>
    </div>
  ),
};
export const Active: Story = {
  render: () => (
    <div style={row}>
      <Chip active>Allegro</Chip>
      <Chip>PrestaShop</Chip>
      <Chip>Erli</Chip>
    </div>
  ),
};

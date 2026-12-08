/**
 * BareIconButton stories: the glyph-only remove button at both sizes.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { BareIconButton } from '../../index';

const meta: Meta = { title: 'Components/BareIconButton', component: BareIconButton, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const row: CSSProperties = { display: 'flex', gap: 12, alignItems: 'center' };
const noop = () => {};

export const Sizes: Story = {
  render: () => (
    <div style={row}>
      <BareIconButton label="Remove tag Allegro" size="xs" onClick={noop} />
      <BareIconButton label="Remove filter Status" size="sm" onClick={noop} />
    </div>
  ),
};
export const Disabled: Story = { render: () => <BareIconButton label="Remove tag" disabled /> };

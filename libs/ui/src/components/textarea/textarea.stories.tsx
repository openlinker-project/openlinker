/**
 * Textarea stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Textarea } from '../../index';

/**
 * Ported from the "Form controls" group at /dev/ui
 * (apps/web/src/pages/dev-ui/sections/primitives-section.tsx).
 * Textarea shares the `.control` surface with Input — same border, radius and
 * focus ring; `invalid` mirrors the danger tone.
 */

const stack: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--space-3)',
  maxWidth: 460,
};

const DefaultRender = () => (
  <div style={stack}>
    <Textarea
      rows={3}
      defaultValue="Seller froze stock on 2026-05-19; do not re-enable quantity write-back until finance confirms."
    />
  </div>
);

const PlaceholderRender = () => (
  <div style={stack}>
    <Textarea rows={3} placeholder="Operational notes for the team…" />
  </div>
);

const InvalidRender = () => (
  <div style={stack}>
    <Textarea
      rows={3}
      invalid
      defaultValue="<script>alert(1)</script> Ships in 24h from our Warsaw warehouse."
    />
  </div>
);

const DisabledRender = () => (
  <div style={stack}>
    <Textarea
      rows={3}
      disabled
      defaultValue="Description is published from the master catalogue and cannot be edited on this channel."
    />
  </div>
);

const ReadOnlyRender = () => (
  <div style={stack}>
    <Textarea
      rows={3}
      readOnly
      defaultValue={
        'Rejected by Allegro: ProductConstraintViolationException.DataIntegrity\n' +
        'Offer 12894410231 — category 257 requires parameter “Marka”.'
      }
    />
  </div>
);

const meta: Meta = {
  title: 'Components/Textarea',
  component: Textarea,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <DefaultRender /> };
export const Placeholder: Story = { render: () => <PlaceholderRender /> };
export const Invalid: Story = { render: () => <InvalidRender /> };
export const Disabled: Story = { render: () => <DisabledRender /> };
export const ReadOnly: Story = { render: () => <ReadOnlyRender /> };

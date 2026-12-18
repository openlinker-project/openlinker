/**
 * Input stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Input } from '../../index';

/**
 * Ported from the repo's own design system at /dev/ui
 * (apps/web/src/pages/dev-ui/sections/primitives-section.tsx, "Form controls"):
 * 32 px control height, shared focus ring, invalid state mirrors the danger tone.
 */

const stack: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--space-3)',
  maxWidth: 420,
};

const DefaultRender = () => (
  <div style={stack}>
    <Input defaultValue="Main Allegro store" />
    <Input placeholder="https://api.openlinker.com/webhooks/allegro/c_4f8a" />
  </div>
);

const InvalidRender = () => (
  <div style={stack}>
    <Input defaultValue="not-an-email" invalid aria-invalid />
    <Input defaultValue="*/5 * * * * *" invalid aria-invalid />
  </div>
);

const DisabledRender = () => (
  <div style={stack}>
    <Input defaultValue="https://api.openlinker.com/webhooks/allegro/c_4f8a" disabled />
    <Input defaultValue="allegro.publicapi.v1" disabled />
  </div>
);

const TypesRender = () => (
  <div style={stack}>
    <Input type="number" defaultValue={3} />
    <Input type="password" defaultValue="cred_ref_9f2ac41" />
    <Input type="date" defaultValue="2026-05-23" />
  </div>
);

const ReadOnlyRender = () => (
  <div style={stack}>
    <Input defaultValue="ol_product_fce2df4d853f4499b955a6bb1a212bd1" readOnly />
  </div>
);

const meta: Meta = {
  title: 'Components/Input',
  component: Input,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <DefaultRender /> };
export const Invalid: Story = { render: () => <InvalidRender /> };
export const Disabled: Story = { render: () => <DisabledRender /> };
export const Types: Story = { render: () => <TypesRender /> };
export const ReadOnly: Story = { render: () => <ReadOnlyRender /> };

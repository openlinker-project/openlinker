/**
 * Button stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../../index';

/**
 * Ported from the repo's own design system at /dev/ui
 * (apps/web/src/pages/dev-ui/sections/primitives-section.tsx) — same tones,
 * same sizes, same copy, so the cards match what the team already reviews.
 */

const TonesRender = () => (
  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
    <Button tone="primary">Save changes</Button>
    <Button tone="secondary">Cancel</Button>
    <Button tone="ghost">View history</Button>
    <Button tone="danger">Delete connection</Button>
  </div>
);

const SizesRender = () => (
  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
    <Button tone="primary" className="button--xs">Approve</Button>
    <Button tone="primary" className="button--sm">Approve</Button>
    <Button tone="primary" className="button--md">Approve</Button>
    <Button tone="primary" className="button--lg">Approve</Button>
  </div>
);

const WithLeadingGlyphRender = () => (
  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
    <Button tone="secondary"><span aria-hidden="true">＋</span> Add connection</Button>
    <Button tone="ghost"><span aria-hidden="true">⟳</span> Sync now</Button>
  </div>
);

const DisabledRender = () => (
  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
    <Button tone="primary" disabled>Save changes</Button>
    <Button tone="secondary" disabled>Cancel</Button>
    <Button tone="danger" disabled>Delete connection</Button>
  </div>
);

const TextRender = () => (
  <p style={{ margin: 0 }}>
    <Button tone="text">
      <span style={{ textDecoration: 'underline dotted', textUnderlineOffset: 4 }}>Order source</span>
    </Button>{' '}
    fetches new and changed orders.
  </p>
);

const meta: Meta = {
  title: 'Components/Button',
  component: Button,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Tones: Story = { render: () => <TonesRender /> };
export const Sizes: Story = { render: () => <SizesRender /> };
export const WithLeadingGlyph: Story = { render: () => <WithLeadingGlyphRender /> };
export const Disabled: Story = { render: () => <DisabledRender /> };
export const Text: Story = { render: () => <TextRender /> };

/**
 * Callout stories: every tone, plus the in-progress spinner.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Callout } from '../../index';

const meta: Meta = { title: 'Components/Callout', component: Callout, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 };

export const Tones: Story = {
  render: () => (
    <div style={stack}>
      <Callout tone="ok" title="Invoice issued">FV/2026/12/0042 cleared by KSeF.</Callout>
      <Callout tone="wait" title="Waiting for KSeF">Submitted 2 minutes ago.</Callout>
      <Callout tone="warn" title="Tax rate missing">One line has no VAT rate from PrestaShop.</Callout>
      <Callout tone="err" title="Rejected by KSeF">Buyer NIP is invalid.</Callout>
      <Callout tone="off" title="Auto-issue disabled">Issue documents by hand on this connection.</Callout>
    </div>
  ),
};
export const WithSpinner: Story = {
  render: () => <Callout tone="wait" spinner title="Registering receipt">The fiscal printer is responding.</Callout>,
};
export const BodyOnly: Story = { render: () => <Callout tone="warn">Stock sync is paused for this connection.</Callout> };

/**
 * DocumentHeadline stories: the sales-document headline across its tones.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { DocumentHeadline } from '../../index';

const meta: Meta = { title: 'Components/DocumentHeadline', component: DocumentHeadline, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 16 };

export const Tones: Story = {
  render: () => (
    <div style={stack}>
      <DocumentHeadline kind="invoice" tone="done" state="Cleared by KSeF" identity="FV/2026/12/0042" />
      <DocumentHeadline kind="invoice" tone="progress" state="Waiting for KSeF" />
      <DocumentHeadline kind="fiscal-receipt" tone="warning" state="Status unknown" />
      <DocumentHeadline kind="invoice" tone="error" state="Rejected: invalid buyer NIP" />
    </div>
  ),
};
export const NoDocument: Story = { render: () => <DocumentHeadline kind={null} tone="idle" state="No document yet" /> };

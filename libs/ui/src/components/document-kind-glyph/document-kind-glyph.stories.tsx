/**
 * DocumentKindGlyph stories: invoice, fiscal receipt and no document.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { DocumentKindGlyph } from '../../index';

const meta: Meta = { title: 'Components/DocumentKindGlyph', component: DocumentKindGlyph, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const row: CSSProperties = { display: 'flex', gap: 16, alignItems: 'center' };

export const Kinds: Story = {
  render: () => (
    <div style={row}>
      <DocumentKindGlyph kind="invoice" />
      <DocumentKindGlyph kind="fiscal-receipt" />
      <DocumentKindGlyph kind={null} />
    </div>
  ),
};
export const CustomLabel: Story = { render: () => <DocumentKindGlyph kind="invoice" label="VAT invoice" /> };

/**
 * ProductThumbnail stories: image, missing image fallback, and both sizes.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { ProductThumbnail } from '../../index';

const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12 };
const img =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="%23cbd5e1"/><circle cx="20" cy="17" r="8" fill="%2364748b"/></svg>';

const meta: Meta = { title: 'Components/ProductThumbnail', component: ProductThumbnail, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const WithImage: Story = { render: () => <ProductThumbnail src={img} name="Ceramic mug 350 ml" /> };
export const NoImage: Story = { render: () => <ProductThumbnail src={null} name="Ceramic mug 350 ml" /> };
export const Sizes: Story = {
  render: () => (
    <div style={row}>
      <ProductThumbnail src={img} name="Ceramic mug 350 ml" size="md" />
      <ProductThumbnail src={img} name="Ceramic mug 350 ml" size="sm" />
      <ProductThumbnail src={null} name="Linen tote bag" size="sm" />
    </div>
  ),
};

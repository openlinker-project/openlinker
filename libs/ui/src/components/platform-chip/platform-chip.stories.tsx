/**
 * PlatformChip stories: connection chips tinted per platform, plus an unknown platform.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { PlatformChip } from '../../index';

const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8 };

const meta: Meta = { title: 'Components/PlatformChip', component: PlatformChip, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Platforms: Story = {
  render: () => (
    <div style={row}>
      <PlatformChip platform="allegro" name="Allegro - main store" platformLabel="Allegro" />
      <PlatformChip platform="prestashop" name="Sklep PL" platformLabel="PrestaShop" />
      <PlatformChip platform="erli" name="Erli" platformLabel="Erli" />
      <PlatformChip platform="woocommerce" name="Outlet EU" platformLabel="WooCommerce" />
      <PlatformChip platform="amazon" name="Amazon DE" platformLabel="Amazon" />
      <PlatformChip platform="shopify" name="Brand store" platformLabel="Shopify" />
      <PlatformChip platform="inpost" name="InPost" platformLabel="InPost" />
      <PlatformChip platform="inpost-vonhalsky" name="InPost Buy" platformLabel="InPost Buy" />
      <PlatformChip platform="dpd" name="DPD Polska" platformLabel="DPD" />
    </div>
  ),
};

export const UnknownPlatform: Story = { render: () => <PlatformChip platform={null} name="Legacy import" /> };

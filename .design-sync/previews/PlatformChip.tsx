// Ported from libs/ui/src/components/platform-chip/platform-chip.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { PlatformChip } from '@openlinker/ui';

const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8 };


export const Platforms = () => (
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
  );

export const UnknownPlatform = () => <PlatformChip platform={null} name="Legacy import" />;

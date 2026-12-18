// Ported from libs/ui/src/components/product-thumbnail/product-thumbnail.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { ProductThumbnail } from '@openlinker/ui';

const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12 };
const img =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="%23cbd5e1"/><circle cx="20" cy="17" r="8" fill="%2364748b"/></svg>';


export const WithImage = () => <ProductThumbnail src={img} name="Ceramic mug 350 ml" />;
export const NoImage = () => <ProductThumbnail src={null} name="Ceramic mug 350 ml" />;
export const Sizes = () => (
    <div style={row}>
      <ProductThumbnail src={img} name="Ceramic mug 350 ml" size="md" />
      <ProductThumbnail src={img} name="Ceramic mug 350 ml" size="sm" />
      <ProductThumbnail src={null} name="Linen tote bag" size="sm" />
    </div>
  );

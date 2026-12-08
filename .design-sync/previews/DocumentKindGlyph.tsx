// Ported from libs/ui/src/components/document-kind-glyph/document-kind-glyph.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { DocumentKindGlyph } from '@openlinker/ui';


const row: CSSProperties = { display: 'flex', gap: 16, alignItems: 'center' };

export const Kinds = () => (
    <div style={row}>
      <DocumentKindGlyph kind="invoice" />
      <DocumentKindGlyph kind="fiscal-receipt" />
      <DocumentKindGlyph kind={null} />
    </div>
  );
export const CustomLabel = () => <DocumentKindGlyph kind="invoice" label="VAT invoice" />;

// Ported from libs/ui/src/components/document-headline/document-headline.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { DocumentHeadline } from '@openlinker/ui';


const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 16 };

export const Tones = () => (
    <div style={stack}>
      <DocumentHeadline kind="invoice" tone="done" state="Cleared by KSeF" identity="FV/2026/12/0042" />
      <DocumentHeadline kind="invoice" tone="progress" state="Waiting for KSeF" />
      <DocumentHeadline kind="fiscal-receipt" tone="warning" state="Status unknown" />
      <DocumentHeadline kind="invoice" tone="error" state="Rejected: invalid buyer NIP" />
    </div>
  );
export const NoDocument = () => <DocumentHeadline kind={null} tone="idle" state="No document yet" />;

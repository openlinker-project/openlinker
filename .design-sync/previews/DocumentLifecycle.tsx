// Ported from libs/ui/src/components/document-lifecycle/document-lifecycle.stories.tsx (the design book) for design-sync.
import { DocumentLifecycle } from '@openlinker/ui';


export const InProgress = () => (
    <DocumentLifecycle
      kind="invoice"
      steps={[
        { id: 'issued', label: 'Issued', state: 'done', at: '2026-12-03 10:14' },
        { id: 'ksef', label: 'Sent to KSeF', state: 'active' },
        { id: 'cleared', label: 'Cleared', state: 'todo' },
      ]}
    />
  );
export const Done = () => (
    <DocumentLifecycle
      kind="invoice"
      steps={[
        { id: 'issued', label: 'Issued', state: 'done', at: '2026-12-03 10:14' },
        { id: 'ksef', label: 'Sent to KSeF', state: 'done', at: '2026-12-03 10:15' },
        { id: 'cleared', label: 'Cleared', state: 'done', at: '2026-12-03 10:21' },
      ]}
    />
  );
export const Failed = () => (
    <DocumentLifecycle
      kind="invoice"
      steps={[
        { id: 'issued', label: 'Issued', state: 'done', at: '2026-12-03 10:14' },
        { id: 'ksef', label: 'Rejected by KSeF', state: 'error', at: '2026-12-03 10:16' },
      ]}
    />
  );

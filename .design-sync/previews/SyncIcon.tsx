// One of the package's icons. Icons draw in currentColor; size is in px (default 16).
import { SyncIcon } from '@openlinker/ui';

export const Sizes = () => (
  <span style={{ display: 'inline-flex', gap: 16, alignItems: 'center', color: 'var(--text-primary)' }}>
    <SyncIcon />
    <SyncIcon size={20} />
    <span style={{ color: 'var(--text-secondary)' }}><SyncIcon size={24} /></span>
  </span>
);

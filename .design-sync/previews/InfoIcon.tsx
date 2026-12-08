// One of the package's icons. Icons draw in currentColor; size is in px (default 16).
import { InfoIcon } from '@openlinker/ui';

export const Sizes = () => (
  <span style={{ display: 'inline-flex', gap: 16, alignItems: 'center', color: 'var(--text-primary)' }}>
    <InfoIcon />
    <InfoIcon size={20} />
    <span style={{ color: 'var(--text-secondary)' }}><InfoIcon size={24} /></span>
  </span>
);

// One of the package's icons. Icons draw in currentColor; size is in px (default 16).
import { ChevronRightIcon } from '@openlinker/ui';

export const Sizes = () => (
  <span style={{ display: 'inline-flex', gap: 16, alignItems: 'center', color: 'var(--text-primary)' }}>
    <ChevronRightIcon />
    <ChevronRightIcon size={20} />
    <span style={{ color: 'var(--text-secondary)' }}><ChevronRightIcon size={24} /></span>
  </span>
);

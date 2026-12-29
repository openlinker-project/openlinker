/**
 * Small pieces the buyer contact card and its three reply forms share (#3609).
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import type { ReactElement } from 'react';

import { useWriteAccess } from '../../../shared/auth/use-permission';
import { useMessages } from '../../../shared/i18n';
import { useDemoMode } from '../../system';

export type ContactCopy = ReturnType<typeof useMessages<'buyer-messages'>>['contact'];

export function useContactCopy(): ContactCopy {
  return useMessages('buyer-messages').contact;
}

/** Replying, marking read and saving notes are order writes. */
export function useCanWriteBuyerMessages(): { canWrite: boolean; visible: boolean } {
  const demoMode = useDemoMode();
  return useWriteAccess('orders:write', demoMode);
}

export function FileGlyph(): ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 1h4l2 2v8H3z" fill="none" stroke="currentColor" />
    </svg>
  );
}

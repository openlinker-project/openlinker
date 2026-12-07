/**
 * SalesDocumentsLoadError (#4437)
 *
 * The per-channel screens' "could not be loaded" state with a retry. Each screen composes its
 * failure from several reads, so the retry refetches whichever queries failed rather than naming
 * them per screen.
 *
 * @module features/sales-documents/components
 */
import { useQueryClient } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { ErrorState } from '../../../shared/ui/feedback-state';

export function SalesDocumentsLoadError(): ReactElement {
  const state = useMessages('sales-documents').perChannel.market.state;
  const queryClient = useQueryClient();
  return (
    <ErrorState
      title={state.errorTitle}
      message={state.errorBody}
      action={
        <Button
          onClick={() =>
            void queryClient.refetchQueries({ predicate: (q) => q.state.status === 'error' })
          }
        >
          {state.retry}
        </Button>
      }
    />
  );
}

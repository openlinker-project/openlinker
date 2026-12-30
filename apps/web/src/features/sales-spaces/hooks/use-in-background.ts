/** Work nobody waits for: a failure is still said. @module features/sales-spaces/hooks */
import { useCallback } from 'react';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';

export function useInBackground(): (work: Promise<unknown>) => void {
  const { showToast } = useToast();
  const { notSaved } = useMessages('sales-spaces').page;
  return useCallback(
    (work) =>
      void work.catch((cause: unknown) =>
        showToast({
          tone: 'error',
          title: notSaved,
          description: describeApiError(cause, 'connections'),
        })
      ),
    [notSaved, showToast]
  );
}

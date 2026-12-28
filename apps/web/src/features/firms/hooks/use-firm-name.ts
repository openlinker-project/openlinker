/**
 * useFirmName
 *
 * The name under the menu: the firm's own when there is one, "All companies"
 * when there are more. `undefined` until it is known, for a role that may not
 * read firms, and before the first firm.
 *
 * @module features/firms/hooks
 */
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useMessages } from '../../../shared/i18n';
import { useIsPackerSession } from '../../../shared/auth/use-permission';
import { firmsQueryKeys } from '../api/firms.query-keys';

export function useFirmName(): string | undefined {
  const api = useApiClient();
  const { page } = useMessages('firms');
  const isPacker = useIsPackerSession();
  const { data: firms } = useQuery({
    queryKey: firmsQueryKeys.list,
    queryFn: () => api.firms.list(),
    enabled: !isPacker,
    staleTime: Infinity,
  });
  if (firms === undefined) return undefined;
  if (firms.length === 0) return page.yourFirm;
  return firms.length > 1 ? page.allFirms : firms[0].name ?? page.myFirm;
}

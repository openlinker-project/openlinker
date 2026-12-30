/**
 * useFirmName
 *
 * The name under the menu: the firm's own when there is one, "All companies"
 * when there are more. `undefined` until it is known, for a role that may not
 * read firms, and before the first firm.
 *
 * @module features/firms/hooks
 */
import { useMessages } from '../../../shared/i18n';
import { useFirmsQuery } from './use-firms-query';

export function useFirmName(): string | undefined {
  const { page } = useMessages('firms');
  const { data: firms } = useFirmsQuery();
  if (firms === undefined) return undefined;
  if (firms.length === 0) return page.yourFirm;
  return firms.length > 1 ? page.allFirms : firms[0].name ?? page.myFirm;
}

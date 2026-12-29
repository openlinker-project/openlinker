/**
 * useFirmNames
 *
 * @module features/firms/hooks
 */
import { useMemo } from 'react';
import { useMessages } from '../../../shared/i18n';
import { useFirmsQuery } from './use-firms-query';

/** The firms as a list to pick from; empty until they are known. */
export function useFirmNames(): { id: string; name: string }[] {
  const { myFirm } = useMessages('firms').page;
  const firms = useFirmsQuery().data;
  return useMemo(
    () => (firms ?? []).map(({ id, name }) => ({ id, name: name ?? myFirm })),
    [firms, myFirm]
  );
}

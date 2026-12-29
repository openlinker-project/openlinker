/**
 * Firm Tags Provider
 *
 * Tells every connection chip whose connection it shows. With one firm there is
 * nothing to tell apart, and a packer may not read firms: in both cases the chips
 * stay as they are.
 *
 * @module features/firms/components
 */
import { useMemo, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import {
  firmColorVars,
  FirmTagsContext,
  useConnectionsQuery,
  type FirmTag,
} from '../../connections';
import { useFirmsQuery } from '../hooks/use-firms-query';

export function FirmTagsProvider({ children }: { children: ReactNode }): ReactElement {
  const { myFirm } = useMessages('firms').page;
  const known = useFirmsQuery().data;
  const firms = known !== undefined && known.length > 1 ? known : undefined;
  const connections = useConnectionsQuery(undefined, { enabled: firms !== undefined }).data;
  const tags = useMemo(() => {
    const byFirm = new Map(
      firms?.map((firm): [string, FirmTag] => [
        firm.id,
        { name: firm.name ?? myFirm, style: firmColorVars(firm.color) as CSSProperties },
      ])
    );
    return new Map(
      connections?.flatMap(({ id, firmId }): [string, FirmTag][] => {
        const tag = firmId ? byFirm.get(firmId) : undefined;
        return tag ? [[id, tag]] : [];
      })
    );
  }, [firms, connections, myFirm]);
  return <FirmTagsContext.Provider value={tags}>{children}</FirmTagsContext.Provider>;
}

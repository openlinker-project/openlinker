/**
 * Faults
 *
 * What does not work, one line each, with its repair.
 *
 * @module features/sales-spaces/components
 */
import { useId, type ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { cx, PlatformMark } from './bits';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { SalesSpaceView, Trouble } from '../lib/sales-space-view';
import type { Repair } from './use-repair';

interface FaultsProps {
  troubles: readonly Trouble[];
  salesSpaces: readonly SalesSpaceView[];
  repair: Pick<Repair, 'repairing' | 'failed' | 'start'>;
  canWrite: boolean;
  /** Said inside the sales space, so its name is left out. */
  own?: boolean;
}

export function Faults({
  troubles,
  salesSpaces,
  repair,
  canWrite,
  own = false,
}: FaultsProps): ReactElement {
  const { copy, fault } = useSalesSpaceCopy();
  const headingId = useId();
  return (
    <section className="f-block" aria-labelledby={headingId}>
      <h3 id={headingId} className={own ? 'c-sr' : 'f-heading'}>
        {copy.faults.title}
      </h3>
      <ul className="c-bad">
        {troubles.map((trouble) => {
          const { account } = trouble;
          const said = fault(trouble, salesSpaces, own);
          const busy = repair.repairing === account.id;
          const failed = repair.failed?.accountId === account.id ? repair.failed.reason : undefined;
          return (
            <li key={account.id}>
              <PlatformMark platformType={account.platformType} big />
              <p className="c-bad__who">
                <b>{account.name}</b>
                {said.where && <span>{said.where}</span>}
              </p>
              <p className="c-bad__why">
                {said.reason && <b>{said.reason}</b>}
                <span className={cx(failed && 'is-new')}>{failed ?? said.text}</span>
              </p>
              {canWrite && (
                <Button tone="secondary" disabled={busy} onClick={() => repair.start(trouble)}>
                  {busy ? copy.faults.waiting : said.fix}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

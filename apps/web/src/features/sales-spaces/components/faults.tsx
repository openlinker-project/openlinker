/**
 * Faults
 *
 * What does not work, one line each, with its repair.
 *
 * @module features/sales-spaces/components
 */
import type { ReactElement } from 'react';
import { Button, WarningIcon } from '@openlinker/ui';
import { cx } from './bits';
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
  return (
    <section className="c-bad" aria-labelledby="sales-spaces-faults">
      <h3 id="sales-spaces-faults" className="c-sr">
        {copy.faults.title}
      </h3>
      {troubles.map((trouble) => {
        const said = fault(trouble, salesSpaces, own);
        const busy = repair.repairing === trouble.account.id;
        return (
          <div key={trouble.account.id} className="c-bad__row">
            <WarningIcon />
            <p>
              <b>{said.title}</b>
              <span className={cx(repair.failed?.accountId === trouble.account.id && 'is-new')}>
                {repair.failed?.accountId === trouble.account.id ? repair.failed.reason : said.text}
              </span>
            </p>
            {canWrite && (
              <Button tone="secondary" disabled={busy} onClick={() => repair.start(trouble)}>
                {busy ? copy.faults.waiting : said.fix}
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
}

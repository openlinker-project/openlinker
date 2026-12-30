/**
 * Faults
 *
 * What does not work outside the open sales space, each with its repair.
 *
 * @module features/sales-spaces/components
 */
import type { ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { SalesSpaceView, Trouble } from '../lib/sales-space-view';
import type { Repair } from './use-repair';

interface FaultsProps {
  troubles: readonly Trouble[];
  salesSpaces: readonly SalesSpaceView[];
  repair: Repair;
  canWrite: boolean;
}

export function Faults({ troubles, salesSpaces, repair, canWrite }: FaultsProps): ReactElement {
  const { copy, fault } = useSalesSpaceCopy();
  return (
    <section className="c-bad" aria-labelledby="sales-spaces-faults">
      <h3 id="sales-spaces-faults">{copy.faults.title}</h3>
      {troubles.map((trouble) => {
        const said = fault(trouble, salesSpaces, false);
        const busy = repair.repairing === trouble.account.id;
        return (
          <div key={trouble.account.id} className="c-bad__row">
            <p>
              <b>{said.title}</b>
              <span>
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

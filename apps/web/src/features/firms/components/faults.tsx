/**
 * Faults
 *
 * What does not work outside the open firm, each with its repair.
 *
 * @module features/firms/components
 */
import type { ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { useFirmCopy } from '../hooks/use-firm-copy';
import type { FirmView, Trouble } from '../lib/firm-view';
import type { Repair } from './use-repair';

interface FaultsProps {
  troubles: readonly Trouble[];
  firms: readonly FirmView[];
  repair: Repair;
  canWrite: boolean;
}

export function Faults({ troubles, firms, repair, canWrite }: FaultsProps): ReactElement {
  const { copy, fault } = useFirmCopy();
  return (
    <section className="c-bad" aria-labelledby="firms-faults">
      <h3 id="firms-faults">{copy.faults.title}</h3>
      {troubles.map((trouble) => {
        const said = fault(trouble, firms, false);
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

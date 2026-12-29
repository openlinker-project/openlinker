/**
 * Account Panel
 *
 * One account in facts, and turning it off or on. Each stop says first what
 * will stop working.
 *
 * @module features/firms/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, ConfirmDialog, SidePanel } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { OmsAttentionBadges, useOmsAttentionQuery } from '../../fulfillment-authority';
import { ArchiveConnectionButton, canArchive, useConnectionQuery } from '../../connections';
import { useFirmCopy } from '../hooks/use-firm-copy';
import {
  CELLS,
  helpersOf,
  isSharedWith,
  servedBy,
  troublesOf,
  type Account,
} from '../lib/firm-view';
import { useFirmsPage } from './firms-page-context';

export function AccountPanel({ account }: { account: Account | undefined }): ReactElement {
  const page = useFirmsPage();
  const texts = useFirmCopy();
  const { copy, plural, platformName, when, names, answerLine, fault, firmName } = texts;
  const { showToast } = useToast();
  const attention = useOmsAttentionQuery();
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const { firm, list } = page;
  const name = account?.name ?? '';
  const shared = account !== undefined && isSharedWith(account, firm.id);
  const trouble = account && troublesOf([account])[0];
  const from = account ? servedBy(list, account.id) : [];
  const parcels = account
    ? from.filter((a) => helpersOf(a).includes(`shipping:${account.id}`)).length
    : 0;
  const left = parcels > 0 ? plural(parcels, copy.panel.detachLeft) : '';

  const close = (): void => {
    setAsking(false);
    page.showDetails(undefined);
  };
  const run = async (work: () => Promise<void>, said: string): Promise<void> => {
    setSaving(true);
    try {
      await work();
      showToast({
        tone: 'success',
        title: copy.page.saved,
        description: interpolate(said, { name }),
      });
      close();
    } catch (error) {
      setAsking(false);
      showToast({
        tone: 'error',
        title: name,
        description: describeApiError(error, 'connections'),
      });
    } finally {
      setSaving(false);
    }
  };

  const facts: [string, string][] = [];
  if (account) {
    facts.push([copy.panel.platform, platformName(account.platformType)]);
    if (account.way) {
      const orders = account.lastOrderAt
        ? account.ordersToday > 0
          ? interpolate(copy.map.todayLast, {
              n: account.ordersToday,
              at: when(account.lastOrderAt),
            })
          : interpolate(copy.page.lastAt, { at: when(account.lastOrderAt) })
        : copy.panel.noOrders;
      facts.push([copy.panel.orders, orders]);
      for (const cell of CELLS)
        facts.push([copy.places[cell].title, answerLine(list, account, cell)]);
    }
    if (!account.way || from.length > 0) {
      facts.push([copy.panel.worksFor, from.length > 0 ? names(from) : copy.panel.nobody]);
    }
  }
  const badges = account ? attention.byConnectionId.get(account.id) ?? [] : [];

  return (
    <>
      <SidePanel
        className="c-panel"
        open={account !== undefined && !asking}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={name}
        description={account ? platformName(account.platformType) : ''}
        width={440}
        footer={
          account && (
            <div className="c-row">
              {page.canWrite && trouble && trouble.kind !== 'no-firm' && (
                <Button
                  tone="primary"
                  disabled={page.repairing !== null}
                  onClick={() => {
                    close();
                    page.repair(trouble);
                  }}
                >
                  {fault(trouble, page.firms, true).fix}
                </Button>
              )}
              {page.canWrite &&
                (account.live === 'off' ? (
                  <>
                    <Button
                      tone="secondary"
                      disabled={saving}
                      onClick={() =>
                        void run(() => page.actions.turnOn(account.id), copy.panel.turnedOn)
                      }
                    >
                      {copy.panel.turnOn}
                    </Button>
                    <ArchiveTurnedOff accountId={account.id} />
                  </>
                ) : (
                  <Button tone="secondary" onClick={() => setAsking(true)}>
                    {shared ? copy.panel.detach : copy.panel.turnOff}
                  </Button>
                ))}
              <Link className="c-link" to={`/connections/${account.id}`}>
                {copy.panel.fullPage}
              </Link>
            </div>
          )
        }
      >
        {account && (
          <div className="c-form">
            {account.live === 'off' && <p className="c-lead">{copy.map.off}</p>}
            {trouble && <p className="c-warn">{fault(trouble, page.firms, true).text}</p>}
            {badges.length > 0 && <OmsAttentionBadges entries={badges} />}
            <dl className="c-facts">
              {facts.map(([term, value]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </SidePanel>
      <ConfirmDialog
        open={account !== undefined && asking}
        onOpenChange={(open) => {
          if (!open) setAsking(false);
        }}
        title={interpolate(shared ? copy.panel.detachTitle : copy.panel.turnOffTitle, { name })}
        description={
          shared
            ? left
              ? interpolate(copy.panel.detachTextLeft, { firm: firmName(firm), left })
              : interpolate(copy.panel.detachText, { firm: firmName(firm) })
            : left
              ? interpolate(copy.panel.turnOffTextLeft, { left })
              : copy.panel.turnOffText
        }
        confirmLabel={shared ? copy.panel.detachShort : copy.panel.turnOff}
        cancelLabel={copy.faults.cancel}
        onConfirm={() => {
          if (!account || saving) return;
          void (shared
            ? run(() => page.actions.detach(account.id, firm.id), copy.panel.detached)
            : run(() => page.actions.turnOff(account.id), copy.panel.turnedOff));
        }}
      />
    </>
  );
}

/** A connection that is turned off can also be put away for good. */
function ArchiveTurnedOff({ accountId }: { accountId: string }): ReactElement | null {
  const connection = useConnectionQuery(accountId).data;
  return connection && canArchive(connection) ? (
    <ArchiveConnectionButton connection={connection} />
  ) : null;
}

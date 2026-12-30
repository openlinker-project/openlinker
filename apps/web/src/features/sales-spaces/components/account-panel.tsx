/**
 * Account Panel
 *
 * The card a click on an account slides out: the way to its own page, the
 * account in facts, who serves it and may be changed here, and turning it off or on.
 * Each stop says first what will stop working. Closed, it lets go of the account's way
 * on the map.
 *
 * @module features/sales-spaces/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, ConfirmDialog } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import { PeekPanel } from '../../../shared/ui/peek-panel';
import { useToast } from '../../../shared/ui/toast-provider';
import { OmsAttentionBadges, useOmsAttentionQuery } from '../../fulfillment-authority';
import { ArchiveConnectionButton, canArchive, useConnectionQuery } from '../../connections';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import {
  channelsOf,
  helpersOf,
  isSharedWith,
  mapKeyOf,
  servedBy,
  troublesOf,
  type Account,
} from '../lib/sales-space-view';
import { AccountActions } from './account-actions';
import { cx, PlatformMark } from './bits';
import { AnswerField, storyOf } from './choose';
import { useSalesSpacesPage } from './sales-spaces-page-context';

export function AccountPanel({ account }: { account: Account | undefined }): ReactElement {
  const page = useSalesSpacesPage();
  const texts = useSalesSpaceCopy();
  const { copy, plural, platformName, when, names, fault, salesSpaceName } = texts;
  const { showToast } = useToast();
  const attention = useOmsAttentionQuery();
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const { salesSpace, list } = page;
  const name = account?.name ?? '';
  const shared = account !== undefined && isSharedWith(account, salesSpace.id);
  const trouble = account && troublesOf([account])[0];
  const repairable = page.canWrite && trouble?.kind !== 'no-sales-space' ? trouble : undefined;
  // Who sells first, then who serves them; a search narrows the walk as it does the page.
  const channels = channelsOf(list);
  const walk = [...channels, ...list.filter((a) => !channels.includes(a))].filter(
    (a) => a.id === account?.id || page.matches === null || page.matches.has(a.id)
  );
  const position = walk.findIndex((a) => a.id === account?.id);
  const from = account ? servedBy(list, account.id) : [];
  const parcels = account
    ? from.filter((a) => helpersOf(a).includes(`shipping:${account.id}`)).length
    : 0;
  const left = parcels > 0 ? plural(parcels, copy.panel.detachLeft) : '';

  const close = (): void => {
    setAsking(false);
    page.showDetails(undefined);
    page.select(undefined);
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

  const lastOrder = !account?.way
    ? undefined
    : account.lastOrderAt === null
      ? copy.story.noOrders
      : interpolate(copy.page.lastOrder, { at: when(account.lastOrderAt) });
  const badges = account ? attention.byConnectionId.get(account.id) ?? [] : [];

  return (
    <>
      <PeekPanel
        className="c-panel"
        open={account !== undefined && !asking}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        position={position + 1}
        count={walk.length}
        onNavigate={(step) => {
          const next = walk[position + step];
          if (!next) return;
          // The map under the card keeps up, so closing it leaves the account it showed.
          if (page.selected !== undefined) page.select(mapKeyOf(next));
          page.showDetails(next.id);
        }}
        bodyKey={account?.id}
        description={account ? platformName(account.platformType) : ''}
        title={
          account ? (
            <span className="peek-panel__ref">
              <PlatformMark platformType={account.platformType} big />
              <Link className="peek-panel__title-link" to={`/connections/${account.id}`}>
                {name}
                <span className="peek-panel__title-arrow" aria-hidden="true">
                  ↗
                </span>
              </Link>
            </span>
          ) : (
            ''
          )
        }
      >
        {account && (
          <>
            <div className="peek-panel__actions">
              {repairable && (
                <Button
                  tone="primary"
                  className="button--sm"
                  disabled={page.repairing !== null}
                  onClick={() => {
                    close();
                    page.repair(repairable);
                  }}
                >
                  {fault(repairable, page.salesSpaces, true).fix}
                </Button>
              )}
              <Link
                className={cx(
                  'button button--sm',
                  repairable ? 'button--secondary' : 'button--primary'
                )}
                to={`/connections/${account.id}`}
              >
                {copy.panel.fullPage}
              </Link>
              <AccountActions account={account} canCheck={page.canWrite} />
              {page.canWrite &&
                (account.live === 'off' ? (
                  <>
                    <Button
                      tone="secondary"
                      className="button--sm"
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
                  <Button tone="secondary" className="button--sm" onClick={() => setAsking(true)}>
                    {shared ? copy.panel.detach : copy.panel.turnOff}
                  </Button>
                ))}
            </div>
            {account.live === 'off' && <p className="c-lead">{copy.map.off}</p>}
            {trouble && <p className="c-warn">{fault(trouble, page.salesSpaces, true).text}</p>}
            {badges.length > 0 && <OmsAttentionBadges entries={badges} />}
            {lastOrder && <p className="c-lead">{lastOrder}</p>}
            {account.way && (
              <section aria-labelledby="c-story">
                <h3 id="c-story">{copy.story.title}</h3>
                <dl className="c-facts">
                  {storyOf(texts, list, account, salesSpace.id).map(({ cell, choice, title }) => (
                    <div key={choice}>
                      <dt>{title}</dt>
                      <dd>
                        <AnswerField key={account.id} account={account} cell={cell} choice={choice} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            {(!account.way || from.length > 0) && (
              <section aria-labelledby="c-serves">
                <h3 id="c-serves">{copy.panel.worksFor}</h3>
                <p>{from.length > 0 ? names(from) : copy.panel.nobody}</p>
              </section>
            )}
          </>
        )}
      </PeekPanel>
      <ConfirmDialog
        open={account !== undefined && asking}
        onOpenChange={(open) => {
          if (!open) setAsking(false);
        }}
        title={interpolate(shared ? copy.panel.detachTitle : copy.panel.turnOffTitle, { name })}
        description={
          shared
            ? left
              ? interpolate(copy.panel.detachTextLeft, {
                  salesSpace: salesSpaceName(salesSpace),
                  left,
                })
              : interpolate(copy.panel.detachText, { salesSpace: salesSpaceName(salesSpace) })
            : left
              ? interpolate(copy.panel.turnOffTextLeft, { left })
              : copy.panel.turnOffText
        }
        confirmLabel={shared ? copy.panel.detachShort : copy.panel.turnOff}
        cancelLabel={copy.faults.cancel}
        onConfirm={() => {
          if (!account || saving) return;
          void (shared
            ? run(() => page.actions.detach(account.id, salesSpace.id), copy.panel.detached)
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

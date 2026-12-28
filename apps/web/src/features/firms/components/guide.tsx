/**
 * Guide
 *
 * One slot above the map that says one thing at a time: a fault, a choice that
 * is still open, or that everything works. A chosen account takes the slot; on
 * a phone it slides in from the bottom, so the map never moves.
 *
 * @module features/firms/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Button, useMediaQuery } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import type { ServiceChoices } from '../api/firms.types';
import { useFirmCopy } from '../hooks/use-firm-copy';
import {
  CELLS,
  activityOf,
  channelsOf,
  isBroken,
  isDecided,
  servedBy,
  troublesOf,
  unusedOf,
  type Account,
  type Cell,
} from '../lib/firm-view';
import { cx, reducedMotion } from './bits';
import { choiceGroups, Choose } from './choose';
import { useFirmsPage } from './firms-page-context';

export const PHONE = '(max-width: 900px)';
const MOST_ANSWERS = 4;

export function Guide({ onReplay }: { onReplay: () => void }): ReactElement {
  const page = useFirmsPage();
  const phone = useMediaQuery(PHONE);
  const key = page.view === 'map' ? page.selected : undefined;
  const account = key ? page.list.find((a) => a.id === key.split(':').at(-1)) : undefined;

  // The chosen account must stay in sight above the sheet.
  useEffect(() => {
    if (!phone || !key) return;
    const node = document.querySelector('.m-node.is-on')?.getBoundingClientRect();
    const map = document.querySelector('.m-map')?.getBoundingClientRect();
    const sheet = document.querySelector('.g-chosen')?.getBoundingClientRect();
    if (!node || !map || !sheet) return;
    const over = Math.min(map.bottom - sheet.top + 8, node.top - 76);
    if (over > 4 || node.top < 72) {
      window.scrollBy({ top: over, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }, [phone, key]);

  if (!account || !key) return <Say />;
  const chosen = <Chosen account={account} helper={key.includes(':')} onReplay={onReplay} />;
  if (!phone) return chosen;
  return (
    <>
      <Say />
      {createPortal(<div className="c-page g-sheet">{chosen}</div>, document.body)}
    </>
  );
}

/** What the firm needs now. */
function Say(): ReactElement {
  const page = useFirmsPage();
  const texts = useFirmCopy();
  const { copy, names, when, fault } = texts;
  const { list, firm } = page;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const trouble = troublesOf(list)[0];
  const channels = channelsOf(list).filter((a) => a.live !== 'off');
  const open = (cell: Cell): Account[] => channels.filter((a) => !isDecided(firm, a, cell));
  const answers = (cell: Cell): { id: string; label: string }[] =>
    (choiceGroups(texts, list, open(cell), cell, firm.id)[0]?.options ?? [])
      .filter((o) => o.id !== 'none' && o.id !== 'self' && !o.disabled)
      .slice(0, MOST_ANSWERS);
  const cell = page.canWrite
    ? CELLS.find((c) => open(c).length > 0 && answers(c).length > 0)
    : undefined;

  let tone: string | undefined;
  let head: string;
  let text: string;
  let act: ReactElement | null = null;
  if (trouble) {
    const said = fault(trouble, page.firms, true);
    const busy = page.repairing === trouble.account.id;
    tone = 'is-bad';
    head = said.title;
    text = said.text;
    act = page.canWrite ? (
      <Button tone="primary" disabled={busy} onClick={() => page.repair(trouble)}>
        {busy ? copy.faults.waiting : said.fix}
      </Button>
    ) : null;
  } else if (cell) {
    const accounts = open(cell);
    const words = {
      products: [copy.guide.askProducts, copy.guide.askProductsHint],
      shipping: [copy.guide.askShipping, copy.guide.askShippingHint],
      invoices: [copy.guide.askInvoices, copy.guide.askInvoicesHint],
    }[cell];
    const choicesFor = (id: string): ServiceChoices =>
      cell === 'products'
        ? { shop: id }
        : cell === 'shipping'
          ? { locker: id, courier: id }
          : { invoice: id };
    const choose = async (id: string): Promise<void> => {
      setSaving(true);
      setError('');
      try {
        await page.actions.choose(
          accounts.map((a) => a.id),
          choicesFor(id)
        );
      } catch (cause) {
        setError(describeApiError(cause, 'connections'));
      } finally {
        setSaving(false);
      }
    };
    tone = 'is-ask';
    head = words[0];
    text = `${interpolate(copy.guide.for, { names: names(accounts, 3) })} ${words[1]}`;
    act = (
      <div className="g-opts">
        {answers(cell).map((o) => (
          <Button key={o.id} tone="secondary" disabled={saving} onClick={() => void choose(o.id)}>
            {o.label}
          </Button>
        ))}
      </div>
    );
  } else {
    const { today, lastAt } = activityOf(list);
    const spare = channels.length > 0 ? unusedOf(list).filter((a) => a.live === 'ok') : [];
    const last = lastAt
      ? interpolate(today > 0 ? copy.guide.lastOrder : copy.page.lastOrder, { at: when(lastAt) })
      : copy.page.waiting;
    head = list.length > 0 ? copy.guide.allWorks : copy.guide.nothing;
    text =
      page.view === 'list'
        ? last
        : spare.length > 0
          ? interpolate(copy.guide.spare, { names: spare.map((a) => a.name).join(', ') })
          : copy.guide.clickMap;
  }
  return (
    <section className="g-box" aria-label={copy.guide.label}>
      <div className={cx('g-bar', tone)}>
        <div className="g-say" aria-live="polite" key={head}>
          <b>{head}</b>
          <span>{text}</span>
          {error && (
            <span role="alert" className="is-bad">
              {error}
            </span>
          )}
        </div>
        <div className="g-act">{act}</div>
      </div>
    </section>
  );
}

interface ChosenProps {
  account: Account;
  /** Clicked as something that serves accounts, not as a sales account. */
  helper: boolean;
  onReplay: () => void;
}

function Chosen({ account, helper, onReplay }: ChosenProps): ReactElement {
  const page = useFirmsPage();
  const { copy, names, answerLine, answer, still } = useFirmCopy();
  const { list } = page;
  const close = (
    <>
      <Button tone="ghost" onClick={() => page.showDetails(account.id)}>
        {copy.map.details}
      </Button>
      <Button
        tone="ghost"
        className="g-x"
        aria-label={copy.map.close}
        onClick={() => page.select(undefined)}
      >
        <span aria-hidden="true">×</span>
      </Button>
    </>
  );
  if (helper) {
    const from = servedBy(list, account.id);
    return (
      <section className="g-bar g-chosen" aria-live="polite">
        <div className="g-say">
          <b>{account.name}</b>
          <span>
            {from.length > 0
              ? interpolate(copy.map.worksFor, { names: names(from) })
              : copy.map.worksForNobody}
          </span>
        </div>
        <div className="g-act">{close}</div>
      </section>
    );
  }
  return (
    <section className="g-bar g-bar--way g-chosen" aria-live="polite">
      <div className="g-say">
        <b>{account.name}</b>
        <span>
          {isBroken(account)
            ? copy.map.noOrders
            : account.live === 'off'
              ? copy.map.off
              : copy.map.way}
        </span>
      </div>
      <ol className="g-way">
        {CELLS.map((cell) => {
          const { by, none } = answer(list, account, cell);
          const label = by.length > 0 || none ? answerLine(list, account, cell) : copy.choose.pick;
          const fixed = still(account, cell);
          return (
            <li key={cell} data-step={cell}>
              <small>{copy.places[cell].title}</small>
              {fixed !== null || !page.canWrite ? (
                <span>{fixed ?? answerLine(list, account, cell)}</span>
              ) : (
                <Choose accounts={[account]} cell={cell}>
                  <button type="button" className="g-swap">
                    {label}
                    <i className="c-chev" aria-hidden="true" />
                  </button>
                </Choose>
              )}
            </li>
          );
        })}
      </ol>
      <div className="g-act">
        {account.live === 'ok' && (
          <Button tone="ghost" className="g-again" onClick={onReplay}>
            {copy.map.again}
          </Button>
        )}
        {close}
      </div>
    </section>
  );
}
